import { useEffect, useState } from "react";
import { mdhm, ymd } from "@/lib/text";
import type { Move } from "@/lib/types";
import { useApp } from "./ctx";

const T = { in: "進貨", out: "賣出", move: "調貨", count: "盤點" };

export function LogTab() {
  const { s, x, db, owner, version, run, toast, siteName, itemName } = useApp();
  const [item, setItem] = useState("");
  const [site, setSite] = useState("");
  const [shown, setShown] = useState(50);
  const [rows, setRows] = useState<Move[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let alive = true;
    let q = db.from("moves").select("*").order("created_at", { ascending: false }).order("id").limit(shown + 1);
    if (item) q = q.eq("item_id", item);
    if (site) q = q.or(`from_site.eq.${site},to_site.eq.${site}`);
    q.then(({ data, error }) => {
      if (!alive) return;
      setFailed(!!error);
      if (data) setRows(data as Move[]);
    });
    return () => { alive = false; };
  }, [db, item, site, shown, version]);

  async function toggle(m: Move) {
    setBusy(m.id);
    const r = await run(db.rpc("set_voided", { p_ids: [m.id], p_voided: !m.voided }));
    setBusy("");
    if (r) toast((m.voided ? "已還原" : "已作廢，數量已調回") + (r.data ? "。這筆之後盤點過，請再盤點一次確認數量。" : ""));
  }
  return (
    <section>
      <h2>紀錄</h2>
      <div className="row">
        <label>商品<select value={item} onChange={(e) => { setItem(e.target.value); setShown(50); }}><option value="">全部商品</option>{s.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label>據點<select value={site} onChange={(e) => { setSite(e.target.value); setShown(50); }}><option value="">全部據點</option>{s.sites.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
      </div>
      {failed && <p className="hot">紀錄讀不到，請檢查網路。</p>}
      <div className="list">
        {rows?.slice(0, shown).map((m) => {
          const expiry = x.expiryOf(m.batch_id);
          const n = m.type === "count" ? `數到 ${m.counted}（${m.qty > 0 ? "+" : ""}${m.qty}）` : `${m.type === "out" ? "−" : m.type === "in" ? "+" : ""}${m.qty}`;
          return (
            <div key={m.id} className="e">
              <div className={m.voided ? "void" : ""}>
                <strong>{T[m.type]} {itemName(m.item_id)}</strong> <span className="num">{n}</span><br />
                <span className="dim">
                  {[m.type === "move" ? `${siteName(m.from_site)} → ${siteName(m.to_site)}` : siteName(m.from_site ?? m.to_site),
                    expiry && `效期 ${ymd(expiry)}`, mdhm(m.created_at), m.actor_name, m.shopee_order_sn && `訂單 ${m.shopee_order_sn}`, m.note].filter(Boolean).join("，")}
                </span>
              </div>
              {(owner || m.actor === s.me.user_id) && <button disabled={busy === m.id} onClick={() => toggle(m)}>{m.voided ? "還原" : "作廢"}</button>}
            </div>
          );
        })}
        {rows?.length === 0 && <div>還沒有紀錄</div>}
      </div>
      {rows && rows.length > shown && shown < 950 && <button onClick={() => setShown(shown + 50)}>看更早的</button>}
    </section>
  );
}
