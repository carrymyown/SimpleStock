// 蝦皮匯出檔：找欄位、對商品。對不準的一律列出來讓老闆自己配，不猜。
import { norm, parseDec, parseInt0 } from "./text";
import type { Item, Listing } from "./types";

export const COLUMNS = [
  { key: "name", label: "商品名稱", re: /商品名稱|product name/ },
  { key: "spec", label: "規格名稱", re: /規格名稱|選項名稱|variation name/ },
  { key: "sku", label: "選項貨號", re: /選項貨號|規格貨號|^sku|variation sku/ },
  { key: "parentSku", label: "主商品貨號", re: /主商品貨號|parent sku/ },
  { key: "stock", label: "庫存", re: /庫存|stock/ },
  { key: "price", label: "價格", re: /價格|售價|price/ },
  { key: "itemId", label: "商品 ID", re: /商品\s*id|product id/ },
  { key: "modelId", label: "規格 ID", re: /(規格|選項)\s*(id|編號)|variation id/ },
] as const;
export type ColumnKey = (typeof COLUMNS)[number]["key"];
export type ColumnMap = Partial<Record<ColumnKey, number>>;

/** 標題列不一定在第一列，前 12 列裡挑認得最多欄的那一列 */
export function findHeader(rows: string[][]): { row: number; map: ColumnMap } {
  let best: { row: number; map: ColumnMap } = { row: -1, map: {} };
  rows.slice(0, 12).forEach((r, i) => {
    const map: ColumnMap = {};
    for (const c of COLUMNS) {
      const at = r.findIndex((v) => c.re.test(norm(v)));
      if (at >= 0) map[c.key] = at;
    }
    if (map.name != null && map.stock != null && Object.keys(map).length > Object.keys(best.map).length) best = { row: i, map };
  });
  return best;
}

export type FileRow = {
  row_key: string; shopee_item_id: string; shopee_model_id: string; name: string; sku: string; stock: number; price: number | null;
};

export function readFileRows(rows: string[][], header: number, map: ColumnMap): { rows: FileRow[]; skipped: number } {
  const out: FileRow[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  if (map.name == null || map.stock == null) return { rows: out, skipped };
  for (const r of rows.slice(header + 1)) {
    const g = (k: ColumnKey) => (map[k] == null ? "" : String(r[map[k]!] ?? "").trim());
    const base = g("name");
    const stock = parseInt0(g("stock"));
    if (!base || stock == null) {
      if (r.some((v) => String(v ?? "").trim())) skipped++;
      continue;
    }
    const spec = g("spec");
    const name = (spec ? base + " " + spec : base).slice(0, 200);
    const sku = g("sku") || (spec ? "" : g("parentSku"));
    const id = g("itemId");
    const model = g("modelId");
    // 有蝦皮 ID 就用 ID 認；沒有才用名稱。同名的加上序號，兩列都保留。
    let key = id ? `id:${id}:${model}` : `name:${norm(name)}:${norm(sku)}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 1) key += `#${n}`;
    out.push({ row_key: key, shopee_item_id: id, shopee_model_id: model, name, sku, stock, price: parseDec(g("price")) || null });
  }
  return { rows: out, skipped };
}

export type Matched = FileRow & { item_id: string | null; create: boolean; issue: string };

/** 先看 SKU，再看名稱加規格。重複、對不到、或兩個條件打架的都不配。 */
export function matchRows(rows: FileRow[], items: Item[], previous: Listing[], createNew: boolean): Matched[] {
  const count = (l: string[]) => l.reduce((m, k) => (k ? m.set(k, (m.get(k) ?? 0) + 1) : m), new Map<string, number>());
  const skuCount = count(rows.map((r) => norm(r.sku)));
  const nameCount = count(rows.map((r) => norm(r.name)));
  const bySku = new Map(items.filter((i) => i.sku).map((i) => [norm(i.sku), i]));
  const byName = new Map(items.map((i) => [norm(i.name), i]));
  const old = new Map(previous.map((l) => [l.row_key, l]));

  const first = rows.map((r): Matched => {
    const no = (issue: string): Matched => ({ ...r, item_id: null, create: false, issue });
    const yes = (i: Item): Matched => (i.archived ? no(`對到的商品「${i.name}」已停用`) : { ...r, item_id: i.id, create: false, issue: "" });
    // 上次配好的（包含老闆自己配的）沿用，但貨號改過就重新比對
    const o = old.get(r.row_key);
    if (o?.item_id && r.shopee_item_id && norm(o.sku) === norm(r.sku)) {
      const i = items.find((x) => x.id === o.item_id);
      if (i) return yes(i);
    }
    const sku = norm(r.sku);
    if (sku && skuCount.get(sku)! > 1) return no("貨號重複");
    const s = sku ? bySku.get(sku) : undefined;
    if (s) return yes(s);
    if (nameCount.get(norm(r.name))! > 1) return no("名稱和規格重複");
    const n = byName.get(norm(r.name));
    if (n) return n.sku && sku ? no(`名稱對到「${n.name}」，但貨號不同`) : yes(n);
    return createNew ? { ...r, item_id: null, create: true, issue: "" } : no("對不到商品");
  });

  // 兩列對到同一個商品：都不配
  const used = count(first.map((r) => r.item_id ?? ""));
  return first.map((r) => (r.item_id && used.get(r.item_id)! > 1 ? { ...r, item_id: null, issue: "兩個規格對到同一個商品" } : r));
}
