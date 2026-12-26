import { useState } from "react";
import { isExpired, profitOf } from "@/lib/rules";
import { shopPrice } from "@/lib/stock";
import { norm, pct, yen, ymd } from "@/lib/text";
import type { Item } from "@/lib/types";
import { Photo, useApp } from "./ctx";

export function StockTab({ site, goSet }: { site: string; goSet: () => void }) {
  const { s, x, owner, rule, edit } = useApp();
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("");

  if (!x.sites.length || !x.items.length)
    return (
      <section>
        {owner ? (
          <div className="start">
            <h2>三步就能開始看庫存</h2>
            <ol><li>加入據點：倉庫、每個寄售點</li><li>加入商品，可以一次貼很多行</li><li>每個點盤點一次，數字就會出現</li></ol>
            <button className="go" onClick={goSet}>去加據點和商品</button>
          </div>
        ) : <p>還沒有商品，請老闆先加入。</p>}
      </section>
    );

  const one = x.sites.some((v) => v.id === site);
  const sel = one ? x.sites.filter((v) => v.id === site) : site === "@wh" ? x.warehouses : x.sites;
  const margin = (i: Item) => profitOf(i, shopPrice(i), rule)?.margin ?? null;
  const missing = (i: Item) => !i.sku || i.grams == null || i.price == null || i.suggested == null;
  const t = norm(q);
  const list = x.items.filter(
    (i) =>
      (norm(i.name).includes(t) || norm(i.sku).includes(t)) &&
      (only === "low" ? sel.some((v) => x.isLow(v.id, i))
        : only === "miss" ? missing(i)
        : only === "bad" ? rule && margin(i) != null && margin(i)! < rule.target
        : true),
  );
  return (
    <section>
      <div className="row">
        <label>找商品或 SKU<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="輸入品名或 SKU" /></label>
        <label>顯示
          <select value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="">全部商品</option><option value="low">快沒貨的</option><option value="miss">資料沒填完的</option>
            {rule && <option value="bad">淨利率低於目標的</option>}
          </select>
        </label>
      </div>
      <div className="items">
        {list.map((i) => {
          const n = sel.reduce((a, v) => a + x.qty(v.id, i.id), 0);
          const at = sel.filter((v) => x.has(v.id, i.id));
          const m = margin(i);
          const per = new Map<string, number>();
          for (const v of sel) for (const r of x.at(v.id, i.id)) {
            const e = x.expiryOf(r.batch_id);
            if (e && r.qty) per.set(e, (per.get(e) ?? 0) + r.qty);
          }
          const body = (
            <>
              <Photo item={i} />
              <span>
                <strong>{i.name}</strong>
                <small>
                  {i.sku ?? "還沒有 SKU"}
                  {i.price != null && `，賣 ${yen(shopPrice(i)!)}`}
                  {rule && m != null && <>，淨利率 <span className={m < rule.target ? "hot" : ""}>{pct(m)}</span></>}
                </small>
                <small>{i.suggested != null ? `建議售價 ${yen(i.suggested)}` : "資料沒填完"}</small>
              </span>
              <span className={`num ${n < 0 ? "hot" : ""}`}>{n}</span>
              <span className="at">
                {!at.length && <span>{one ? "這個點還沒有紀錄" : "還沒有數量"}</span>}
                {one ? (
                  at.length > 0 && (n < 0 ? <span className="low">帳不對，請盤點</span> : x.isLow(site, i) && <span className="low">快沒貨</span>)
                ) : at.map((v) => <span key={v.id} className={x.isLow(v.id, i) ? "low" : ""}>{v.name} {x.qty(v.id, i.id)}</span>)}
                {[...per].sort().map(([e, k]) => (
                  <span key={e} className={isExpired(e, s.today) ? "low" : ""}>{isExpired(e, s.today) ? "已過期" : "效期"} {ymd(e)}：{k}</span>
                ))}
              </span>
            </>
          );
          return owner ? <button key={i.id} className="it" onClick={() => edit("item", i.id)}>{body}</button> : <div key={i.id} className="it">{body}</div>;
        })}
        {!list.length && <p>沒有符合的商品</p>}
      </div>
    </section>
  );
}
