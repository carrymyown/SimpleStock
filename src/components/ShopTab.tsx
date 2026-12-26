import { useState } from "react";
import { parseCsv, toCsv } from "@/lib/csv";
import { COLUMNS, findHeader, matchRows, readFileRows, type ColumnMap } from "@/lib/shopee";
import { shopPrice } from "@/lib/stock";
import { md, yen } from "@/lib/text";
import type { Item, Listing } from "@/lib/types";
import { readXlsx } from "@/lib/xlsx";
import { download, Photo, useApp } from "./ctx";

export function ShopTab() {
  const { s, x, owner, toast } = useApp();
  const [show, setShow] = useState("diff");
  const on = s.shops.filter((v) => v.last_import_at);
  const listing = new Map(s.listings.flatMap((l) => (l.item_id ? [[l.shop_id + l.item_id, l] as const] : [])));
  const inWarehouse = (i: Item) => x.warehouses.reduce((a, w) => a + x.qty(w.id, i.id), 0);

  function status(i: Item, shop: number) {
    const l = listing.get(shop + i.id);
    const want = x.shopQty(i.id);
    if (!l) return { l, kind: inWarehouse(i) > 0 ? "none" : "ok" } as const;
    const price = shopPrice(i);
    const dq = want != null && l.stock !== want;
    const dp = price != null && l.price != null && l.price !== price;
    return { l, dq, dp, kind: want == null || dq || dp ? "diff" : "ok" } as const;
  }
  const list = x.items.filter((i) => !show || on.some((n) => (show === "none" ? status(i, n.id).kind === "none" : status(i, n.id).kind !== "ok")));
  const unmatched = s.listings.filter((l) => !l.item_id && !l.ignored);

  function updateTable() {
    const rows = x.items.filter((i) => x.shopQty(i.id) != null);
    download(`shopee-update-${s.today}.csv`, toCsv([["SKU", "商品", "倉庫數量", "賣價"], ...rows.map((i) => [i.sku ?? "", i.name, x.shopQty(i.id), shopPrice(i) ?? ""])]), "text/csv");
    const left = x.items.length - rows.length;
    toast(left ? `已下載。${left} 種還沒盤點，沒有放進去。` : "已下載");
  }
  return (
    <section>
      <h2>蝦皮對庫存</h2>
      <p className="dim">兩個賣場共用倉庫的貨。從蝦皮賣家中心匯出商品的 Excel，在這裡匯入，就會列出跟倉庫不一樣的。寄售點和已過期的貨不算在內。</p>
      {owner && <Import />}
      {unmatched.length > 0 && (
        <>
          <h2>要你自己配對（{unmatched.length}）</h2>
          <div className="list">
            {unmatched.map((l) => <Match key={l.id} l={l} taken={(i) => listing.has(l.shop_id + i.id)} />)}
          </div>
          <h2>數量和價格</h2>
        </>
      )}
      <label>顯示
        <select value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="diff">數量不一樣或沒上架</option><option value="none">沒上架的</option><option value="">全部</option>
        </select>
      </label>
      <p className="dim">{s.shops.map((n) => n.name + (n.last_import_at ? ` ${md(n.last_import_at)} 匯入過` : " 還沒匯入")).join("，")}</p>
      <div className="list">
        {on.length > 0 && list.map((i) => {
          const want = x.shopQty(i.id);
          const old = x.expiredInWarehouse(i.id);
          const missing = want == null ? [] : x.uncountedWarehouses(i.id);
          return (
            <div key={i.id} className="r"><Photo item={i} />
              <div>
                <strong>{i.name}</strong>
                {want == null ? <p className="hot">還沒盤點</p> : <p>倉庫 <b>{want}</b></p>}
                {old > 0 && <p className="hot">另有 {old} 件已過期，不能賣</p>}
                {missing.length > 0 && <p className="dim">{missing.map((w) => w.name).join("、")}還沒盤點這項</p>}
                {on.map((n) => {
                  const t = status(i, n.id);
                  if (!t.l) return <p key={n.id} className={t.kind === "none" ? "hot" : "dim"}>{n.name}：沒上架</p>;
                  const say = [t.dq ? `${t.l.stock} 件，要改成 ${want}` : `${t.l.stock} 件`, t.dp && `賣 ${yen(t.l.price!)}，要改成 ${yen(shopPrice(i)!)}`].filter(Boolean).join("；");
                  return <p key={n.id} className={t.dq || t.dp ? "hot" : "dim"}>{n.name}：{say}{t.kind === "ok" && "，一致"}</p>;
                })}
              </div>
            </div>
          );
        })}
        {!on.length ? <div>{owner ? "先匯入一個賣場的檔案。" : "老闆還沒匯入賣場檔案。"}</div> : !list.length && <div>都一致，沒有要改的。</div>}
      </div>
      {on.length > 0 && <button onClick={updateTable}>下載蝦皮更新表（CSV）</button>}
    </section>
  );
}

function Match({ l, taken }: { l: Listing; taken: (i: Item) => boolean }) {
  const { s, x, owner, db, run, toast } = useApp();
  const save = (item: string | null, ignored = false) =>
    run(db.rpc("match_listing", { p_listing: l.id, p_item: item, p_ignored: ignored })).then((r) => r && toast(ignored ? "已略過" : "已配對"));
  return (
    <div>
      <strong>{l.name}</strong>
      <p className="dim">{s.shops.find((n) => n.id === l.shop_id)?.name}，{l.sku ? `貨號 ${l.sku}` : "沒有貨號"}，{l.stock} 件</p>
      <p className="hot">{l.issue}</p>
      {owner && (
        <div className="row">
          <label><span className="dim">是哪個商品</span>
            <select value="" onChange={(e) => e.target.value && void save(e.target.value)}>
              <option value="">選商品</option>
              {x.items.filter((i) => !taken(i)).map((i) => <option key={i.id} value={i.id}>{i.name}{i.sku ? `（${i.sku}）` : ""}</option>)}
            </select>
          </label>
          <button onClick={() => void save(null, true)}>略過</button>
        </div>
      )}
    </div>
  );
}

type Sheet = { rows: string[][]; header: number; map: ColumnMap };

async function readFile(file: File): Promise<Sheet> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sheets = /\.csv$/i.test(file.name) ? [parseCsv(new TextDecoder().decode(bytes))] : readXlsx(bytes).map((v) => v.rows);
  let best: Sheet | null = null;
  for (const rows of sheets) {
    const h = findHeader(rows);
    if (!best || (h.row >= 0 && (best.header < 0 || rows.length > best.rows.length))) best = { rows, header: h.row, map: h.map };
  }
  if (!best) throw new Error("沒有工作表");
  return { ...best, header: Math.max(0, best.header) };
}

function Import() {
  const { s, db, run, toast } = useApp();
  const [shop, setShop] = useState(s.shops[0].id);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState(0);

  const file = sheet ? readFileRows(sheet.rows, sheet.header, sheet.map) : null;
  const matched = file ? matchRows(file.rows, s.items, s.listings.filter((l) => l.shop_id === shop), create) : [];
  const count = (f: (m: (typeof matched)[number]) => boolean) => matched.filter(f).length;

  async function pick(f?: File) {
    setSheet(null);
    if (!f) return;
    try {
      setSheet(await readFile(f));
      setCreate(!s.items.length);
    } catch {
      toast("這個檔案讀不出來，請重新從蝦皮匯出 .xlsx");
    }
  }
  async function save() {
    setBusy(true);
    const r = await run(db.rpc("import_listings", { p_shop: shop, p_rows: matched }));
    setBusy(false);
    if (!r) return;
    setSheet(null);
    setInput((n) => n + 1);
    toast(`匯入完成，新增 ${(r.data as { added: number }).added} 種`);
  }
  return (
    <>
      <div className="row">
        <label>哪個賣場<select value={shop} onChange={(e) => { setShop(+e.target.value); setSheet(null); setInput((n) => n + 1); }}>{s.shops.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
        <label>匯出的檔案<input key={input} type="file" accept=".xlsx,.csv" onChange={(e) => void pick(e.target.files?.[0])} /></label>
      </div>
      {sheet && file && (
        <div className="box">
          <p>
            {file.rows.length
              ? `讀到 ${file.rows.length} 個規格：對到 ${count((m) => !!m.item_id)} 個，新增 ${count((m) => m.create)} 個，要你自己配 ${count((m) => !m.item_id && !m.create)} 個。${file.skipped ? `有 ${file.skipped} 列沒有名稱或庫存，已略過。` : ""}`
              : "找不到商品資料，請選對「商品名稱」和「庫存」這兩欄。"}
          </p>
          <p className="dim">請匯入整個賣場的檔案，檔案裡沒有的商品會算成沒上架。</p>
          <div className="row">
            {COLUMNS.map((c) => (
              <label key={c.key}>{c.label}
                <select value={sheet.map[c.key] ?? ""} onChange={(e) => setSheet({ ...sheet, map: { ...sheet.map, [c.key]: e.target.value === "" ? undefined : +e.target.value } })}>
                  <option value="">沒有這欄</option>
                  {(sheet.rows[sheet.header] ?? []).map((v, i) => <option key={i} value={i}>{v || `第 ${i + 1} 欄`}</option>)}
                </select>
              </label>
            ))}
          </div>
          <label className="ck"><input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} />對不到的當成新商品加進來</label>
          <button className="go" disabled={busy || !file.rows.length} onClick={save}>匯入</button>
        </div>
      )}
    </>
  );
}
