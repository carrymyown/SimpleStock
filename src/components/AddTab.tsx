import { useState } from "react";
import { isExpired } from "@/lib/rules";
import { parseInt0, ymd } from "@/lib/text";
import { useApp, useRequestId } from "./ctx";

const KINDS = [["in", "進貨"], ["out", "賣出"], ["move", "調貨"]] as const;

export function AddTab() {
  const { s, x, db, run, toast, siteName, itemName } = useApp();
  const [kind, setKind] = useState<"in" | "out" | "move">("out");
  const [f, setF] = useState({ item: "", from: "", to: "", qty: "", expiry: "", batch: "", note: "" });
  const [busy, setBusy] = useState(false);
  const req = useRequestId();
  const set = (o: Partial<typeof f>) => setF((p) => ({ ...p, ...o }));
  const item = x.items.some((i) => i.id === f.item) ? f.item : "";
  const from = kind !== "in" && x.sites.some((v) => v.id === f.from) ? f.from : "";
  const to = kind !== "out" && x.sites.some((v) => v.id === f.to) ? f.to : "";
  const n = parseInt0(f.qty) ?? 0;

  const here = item && from ? x.at(from, item).filter((r) => r.qty > 0) : [];
  const expired = here.filter((r) => isExpired(x.expiryOf(r.batch_id), s.today));
  const choices = kind === "out" ? here.filter((r) => !expired.includes(r)) : here;
  const showBatches = kind !== "in" && (choices.length > 1 || (kind === "move" && expired.length > 0));
  const picked = showBatches ? choices.find((r) => r.batch_id === f.batch) : undefined;
  const have = picked ? picked.qty : item && from ? x.sellable(from, item) : 0;
  const over = n > have;
  const old = expired.reduce((a, r) => a + r.qty, 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return toast("先選商品");
    if ((kind !== "in" && !from) || (kind !== "out" && !to)) return toast("先選據點");
    if (kind === "move" && from === to) return toast("兩個據點不能一樣");
    if (!n) return toast("數量要填 1 以上的數字");
    const body = {
      p_type: kind, p_item: item, p_from: from || null, p_to: to || null, p_qty: n,
      p_expiry: kind === "in" && f.expiry ? f.expiry : null, p_batch: picked?.batch_id ?? null, p_note: f.note,
    };
    setBusy(true);
    const r = await run(db.rpc("record_move", { ...body, p_request: req.get(body) }));
    setBusy(false);
    if (!r) return;
    req.done();
    set({ qty: "", note: "", batch: "", expiry: "" });
    toast(`已登記${KINDS.find((k) => k[0] === kind)![1]} ${itemName(item)} ${n} 件`, async () => {
      if (await run(db.rpc("set_voided", { p_ids: r.data, p_voided: true }))) toast("已復原");
    });
  }
  const sites = <><option value="">選據點</option>{x.sites.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</>;
  return (
    <section>
      <h2>登記一筆</h2>
      <form onSubmit={submit}>
        <div className="kinds">
          {KINDS.map(([k, t]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{t}</button>)}
        </div>
        <label>商品
          <select value={item} onChange={(e) => set({ item: e.target.value, batch: "" })}>
            <option value="">選商品</option>{x.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        {kind !== "in" && <label>{kind === "out" ? "在哪裡賣出" : "從哪裡"}<select value={from} onChange={(e) => set({ from: e.target.value, batch: "" })}>{sites}</select></label>}
        {kind !== "out" && <label>{kind === "in" ? "進到哪裡" : "到哪裡"}<select value={to} onChange={(e) => set({ to: e.target.value })}>{sites}</select></label>}
        {kind === "in" && <label>效期（沒有就留白）<input type="date" value={f.expiry} onChange={(e) => set({ expiry: e.target.value })} /></label>}
        {showBatches && (
          <label>哪一批
            <select value={picked?.batch_id ?? ""} onChange={(e) => set({ batch: e.target.value })}>
              <option value="">自動，先扣最早到期的</option>
              {choices.map((r) => <option key={r.batch_id} value={r.batch_id}>{ymd(x.expiryOf(r.batch_id))}（{r.qty} 件{expired.includes(r) ? "，已過期" : ""}）</option>)}
            </select>
          </label>
        )}
        <div>
          <label htmlFor="fq" style={{ marginBottom: 5 }}>數量</label>
          <div className="qty">
            <button type="button" aria-label="減一" onClick={() => set({ qty: String(Math.max(1, (n || 1) - 1)) })}>−</button>
            <input id="fq" inputMode="numeric" autoComplete="off" value={f.qty} onChange={(e) => set({ qty: e.target.value })} />
            <button type="button" aria-label="加一" onClick={() => set({ qty: String(n + 1) })}>＋</button>
          </div>
        </div>
        {item && from && (
          <p className={over ? "hot" : "dim"} aria-live="polite">
            {siteName(from)}{picked ? "這一批" : "帳上"}有 {have} 件{over ? "，不夠這個數量。仍可儲存，之後記得盤點。" : n ? `，登記後剩 ${have - n} 件` : ""}
            {!picked && old > 0 && `（另有 ${old} 件已過期，不算在內）`}
          </p>
        )}
        <label>備註（可不填）<input maxLength={80} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="例如：客人預訂、破損" /></label>
        <p className="dim">登記人：{s.me.name}</p>
        <button className="go" disabled={busy}>儲存</button>
      </form>
    </section>
  );
}
