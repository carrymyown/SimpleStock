// 從資料庫加總好的 stock 列，算出畫面要的數字
import { clearanceOf, discounted, isExpired } from "./rules";
import type { Batch, Item, Site, State } from "./types";

export function indexStock(s: State) {
  const batch = new Map<string, Batch>(s.batches.map((b) => [b.id, b]));
  const sites = s.sites.filter((x) => !x.archived);
  const items = s.items.filter((x) => !x.archived);
  const warehouses = sites.filter((x) => x.kind === "warehouse");
  const wh = new Set(warehouses.map((x) => x.id));
  const active = new Set(sites.map((x) => x.id));
  const byItem = new Map<string, State["stock"]>();
  for (const r of s.stock) {
    const l = byItem.get(r.item_id);
    if (l) l.push(r);
    else byItem.set(r.item_id, [r]);
  }
  const rows = (item: string) => byItem.get(item) ?? [];
  const sum = (l: State["stock"]) => l.reduce((a, r) => a + r.qty, 0);
  const at = (site: string, item: string) => rows(item).filter((r) => r.site_id === site);
  const has = (site: string, item: string) => at(site, item).length > 0;
  const qty = (site: string, item: string) => sum(at(site, item));
  const expiryOf = (batchId: string) => batch.get(batchId)?.expiry ?? null;
  const live = (r: State["stock"][number]) => !isExpired(expiryOf(r.batch_id), s.today);
  const sellable = (site: string, item: string) => sum(at(site, item).filter(live));
  const isLow = (site: string, i: Item) => has(site, i.id) && qty(site, i.id) <= i.low_stock;

  /** 賣場該顯示的數量：倉庫合計，不含寄售點和過期的貨。還沒盤點過回傳 null（不可以當成 0）。 */
  const shopQty = (item: string) => {
    const l = rows(item).filter((r) => wh.has(r.site_id));
    return l.some((r) => r.counted) ? Math.max(0, sum(l.filter(live))) : null;
  };
  const expiredInWarehouse = (item: string) => sum(rows(item).filter((r) => wh.has(r.site_id) && !live(r) && r.qty > 0));
  const uncountedWarehouses = (item: string): Site[] =>
    warehouses.filter((w) => !at(w.id, item).some((r) => r.counted));

  /** 要出清的批次，快到期的在前面 */
  const clearance = () =>
    items
      .flatMap((item) => {
        const per = new Map<string, number>();
        for (const r of rows(item.id)) if (active.has(r.site_id)) per.set(r.batch_id, (per.get(r.batch_id) ?? 0) + r.qty);
        return [...per].flatMap(([batchId, n]) => {
          const c = clearanceOf(expiryOf(batchId), item.clearance, s.today, s.discounts);
          if (!c || n <= 0) return [];
          const price = item.price && c.discount > 0 ? discounted(item.price, c.discount) : null;
          return [{ item, batchId, expiry: expiryOf(batchId), qty: n, ...c, price }];
        });
      })
      .sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9));

  return { sites, items, warehouses, rows, at, has, qty, sellable, isLow, shopQty, expiredInWarehouse, uncountedWarehouses, expiryOf, clearance };
}
export type Index = ReturnType<typeof indexStock>;

/** 賣場該賣的價格：確認過出清價就用出清價 */
export const shopPrice = (i: Item) => i.clearance_price ?? i.price;

/** LINE 盤點單：把對方回覆的文字變成數量。lines 是盤點單上每一行的品名 */
export function parseCountReply(text: string, lines: { key: string; label: string }[], normalize: (s: string) => string) {
  const by = [...lines].sort((a, b) => normalize(b.label).length - normalize(a.label).length);
  const out: Record<string, string> = {};
  const miss: string[] = [];
  for (const raw of text.split("\n")) {
    const l = normalize(raw);
    if (!l || l.startsWith("【")) continue;
    const hit = by.find((x) => l.includes(normalize(x.label)));
    const label = hit && normalize(hit.label);
    const m = label && l.slice(l.indexOf(label) + label.length).match(/^[^\d(（]*(\d{1,6})(?!\d)/);
    if (hit && m) out[hit.key] = m[1];
    else miss.push(raw.trim());
  }
  return { out, miss };
}
