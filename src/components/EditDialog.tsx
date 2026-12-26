import { useEffect, useRef, useState } from "react";
import { profitOf, suggestedOf } from "@/lib/rules";
import { norm, parseDec, parseInt0, pct, yen } from "@/lib/text";
import type { Item, Site } from "@/lib/types";
import { errorText, Photo, useApp } from "./ctx";

function Modal({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }}><h2 style={{ marginBottom: 14 }}>{title}</h2>{children}</dialog>;
}

export function SiteDialog({ site, close }: { site: Site; close: () => void }) {
  const { db, reload, toast } = useApp();
  const [name, setName] = useState(site.name);
  const [kind, setKind] = useState(site.kind);
  const [error, setError] = useState("");
  async function save(o: Partial<Site>) {
    const { error } = await db.from("sites").update(o).eq("id", site.id).select("id").single();
    if (error) return setError(errorText(error));
    await reload();
    close();
    toast("已更新");
  }
  return (
    <Modal title="編輯據點" close={close}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save({ name: name.trim(), kind }); else setError("名稱不能空白"); }}>
        <label>名稱<input maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>類型<select value={kind} onChange={(e) => setKind(e.target.value as Site["kind"])}><option value="warehouse">倉庫</option><option value="consignment">寄售點</option></select></label>
        <p className="hot" role="alert">{error}</p>
        <button className="go">儲存</button>
        <div className="row"><button type="button" onClick={() => save({ archived: !site.archived })}>{site.archived ? "重新啟用" : "停用"}</button><button type="button" onClick={close}>取消</button></div>
      </form>
    </Modal>
  );
}

/** 縮到最長邊 900 像素再上傳 */
async function shrink(file: File) {
  const b = await createImageBitmap(file);
  const z = Math.min(1, 900 / Math.max(b.width, b.height));
  const c = document.createElement("canvas");
  c.width = Math.round(b.width * z);
  c.height = Math.round(b.height * z);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(b, 0, 0, c.width, c.height);
  return new Promise<Blob>((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error())), "image/jpeg", 0.82));
}

export function ItemDialog({ item, close }: { item: Item; close: () => void }) {
  const { s, db, rule, reload, toast } = useApp();
  const str = (v: unknown) => (v == null ? "" : String(v));
  const [f, setF] = useState({ name: item.name, sku: str(item.sku), cost: str(item.cost), grams: str(item.grams), price: str(item.price), low: str(item.low_stock), clearance: item.clearance });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (o: Partial<typeof f>) => setF((p) => ({ ...p, ...o }));
  const v = { cost: parseDec(f.cost), grams: parseDec(f.grams), price: parseDec(f.price) };
  const k = profitOf(v, v.price, rule);
  const suggested = suggestedOf(v, rule);
  const floor = suggestedOf(v, rule, 0);
  const line = (a: string, b: string) => <div><span>{a}</span><span>{b}</span></div>;

  function nextSku() {
    const pre = s.settings!.sku_prefix;
    const max = s.items.reduce((m, i) => {
      const t = norm(i.sku);
      const n = t.startsWith(norm(pre) + "-") ? t.slice(norm(pre).length + 1) : "";
      return /^\d{1,8}$/.test(n) ? Math.max(m, +n) : m;
    }, 0);
    return `${pre}-${String(max + 1).padStart(4, "0")}`;
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError("名稱不能空白");
    const low = parseInt0(f.low);
    if (low == null) return setError("提醒數量要填數字");
    for (const [key, t] of [["cost", "成本"], ["grams", "重量"], ["price", "賣價"]] as const)
      if (f[key].trim() && v[key] == null) return setError(t + "要填數字");
    if (v.price === 0) return setError("賣價不能是 0，還沒決定就留白");
    setBusy(true);
    const { error } = await db.rpc("save_item", {
      p_id: item.id, p_item: { name: f.name, sku: f.sku, cost: v.cost, grams: v.grams, price: v.price, low_stock: low, clearance: f.clearance },
    });
    setBusy(false);
    if (error) return setError(errorText(error));
    await reload();
    close();
    toast("已更新");
  }
  async function archive() {
    const { error } = await db.from("items").update({ archived: !item.archived }).eq("id", item.id).select("id").single();
    if (error) return setError(errorText(error));
    await reload();
    close();
    toast("已更新");
  }
  async function upload(file?: File) {
    if (!file) return;
    setError("照片上傳中…");
    try {
      const path = `${item.id}/${crypto.randomUUID()}.jpg`;
      const up = await db.storage.from("photos").upload(path, await shrink(file), { contentType: "image/jpeg" });
      if (up.error) throw up.error;
      const { error } = await db.from("items").update({ photo_path: path }).eq("id", item.id).select("id").single();
      if (error) throw error;
      if (item.photo_path) void db.storage.from("photos").remove([item.photo_path]);
      await reload();
      setError("");
      toast("照片已更新");
    } catch {
      setError("這張照片傳不上去，換一張 JPG 或 PNG 試試");
    }
  }
  return (
    <Modal title="編輯商品" close={close}>
      <form onSubmit={save}>
        <label>名稱<input maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <div className="row"><Photo item={item} /><label style={{ flex: 1 }}>換照片<input type="file" accept="image/*" onChange={(e) => void upload(e.target.files?.[0])} /></label></div>
        <div className="row" style={{ alignItems: "end", flexWrap: "nowrap" }}>
          <label>SKU<input maxLength={60} autoComplete="off" value={f.sku} onChange={(e) => set({ sku: e.target.value })} /></label>
          <button type="button" style={{ flex: "none" }} onClick={() => set({ sku: nextSku() })}>自動編</button>
        </div>
        <div className="g">
          <label>預估成本（元）<input inputMode="decimal" value={f.cost} onChange={(e) => set({ cost: e.target.value })} /></label>
          <label>重量（公克）<input inputMode="decimal" value={f.grams} onChange={(e) => set({ grams: e.target.value })} /></label>
          <label>賣價（元）<input inputMode="decimal" value={f.price} onChange={(e) => set({ price: e.target.value })} /></label>
          <label>剩幾件以下提醒<input inputMode="numeric" value={f.low} onChange={(e) => set({ low: e.target.value })} /></label>
        </div>
        {rule && (
          <div className="calc" aria-live="polite">
            {k ? (
              <>
                <b className={k.margin < rule.target ? "hot" : ""}>淨利率 {pct(k.margin)}</b>
                {line("每件淨利", yen(k.net))}{line(`蝦皮抽成 ${s.settings!.fee_pct}%`, yen(k.fee))}{line(`運費（每公斤 ${rule.ship} 元）`, yen(k.ship))}
              </>
            ) : <span>資料沒填完。填好成本、重量和賣價，就會算出淨利率。</span>}
            {suggested != null && (
              <>
                {line(`要賺到 ${s.settings!.target_pct}% 至少賣`, yen(suggested))}{line("不賠最低賣", yen(floor!))}
                <button type="button" className="go" onClick={() => set({ price: String(suggested) })}>用建議售價</button>
              </>
            )}
          </div>
        )}
        <label className="ck"><input type="checkbox" checked={f.clearance} onChange={(e) => set({ clearance: e.target.checked })} />要出清</label>
        <p className="dim">效期在「登記 → 進貨」或「盤點」時填，每批可以不同。</p>
        <p className="hot" role="alert">{error}</p>
        <button className="go" disabled={busy}>儲存</button>
        <div className="row"><button type="button" onClick={archive}>{item.archived ? "重新啟用" : "停用"}</button><button type="button" onClick={close}>取消</button></div>
      </form>
    </Modal>
  );
}
