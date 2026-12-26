import { profitOf, suggestedOf } from "@/lib/rules";
import { pct, yen, ymd } from "@/lib/text";
import type { Item } from "@/lib/types";
import { Photo, useApp } from "./ctx";

export function ClearTab() {
  const { x, db, rule, owner, run, toast } = useApp();
  const list = x.clearance();
  const listed = new Set(list.map((c) => c.item.id));
  const leftover = x.items.filter((i) => i.clearance_price != null && !listed.has(i.id));
  const net = (i: Item, price: number | null) => profitOf(i, price, rule);
  const money = (i: Item, price: number) => {
    const k = net(i, price);
    if (!k) return "補上成本和重量才能算賺賠";
    return k.net < 0 ? `每件賠 ${yen(-k.net)}，不賠最低賣 ${yen(suggestedOf(i, rule, 0)!)}` : `每件賺 ${yen(k.net)}，淨利率 ${pct(k.margin)}`;
  };
  async function setPrice(i: Item, price: number | null) {
    const q = price == null
      ? `把「${i.name}」改回原價 ${i.price == null ? "" : yen(i.price)}？`
      : `把「${i.name}」的賣場價格改成 ${yen(price)}？\n${money(i, price)}\n\n同一個規格只有一個價格，沒有快到期的貨也會一起變價。確認後會放進蝦皮更新表，不會直接改蝦皮。`;
    if (!confirm(q)) return;
    if (await run(db.from("items").update({ clearance_price: price }).eq("id", i.id).select("id").single())) toast(price == null ? "已改回原價" : "已設定出清價");
  }
  return (
    <section>
      <h2>出清</h2>
      <p className="dim">有效期的，快到期就自動列入。沒有效期的，在商品裡勾「要出清」才會列入。{owner && "折數在設定改。價格要你按確認才會改。"}</p>
      <div className="list">
        {leftover.map((i) => (
          <div key={i.id} className="r"><Photo item={i} />
            <div><strong>{i.name}</strong>
              <p className="hot">出清品已經沒有了，但還在賣出清價 {yen(i.clearance_price!)}</p>
              {owner && <button onClick={() => setPrice(i, null)}>改回原價{i.price != null && ` ${yen(i.price)}`}</button>}
            </div>
          </div>
        ))}
        {list.map((c) => {
          const i = c.item;
          const k = net(i, c.price);
          return (
            <div key={i.id + c.batchId} className="r"><Photo item={i} />
              <div>
                <strong>{i.name}</strong>
                <p className={c.days != null && c.days <= 30 ? "hot" : "dim"}>{c.why}{c.expiry && `（${ymd(c.expiry)}）`}，還有 {c.qty} 件</p>
                {c.discount === 0 ? <p className="hot">不要再賣，請下架並報廢，再盤點成 0</p>
                  : c.price == null ? <p className="dim">還沒填賣價</p> : (
                  <>
                    <p>{c.discount} 折，賣 <b>{yen(c.price)}</b>（原價 {yen(i.price!)}）</p>
                    {rule && <p className={k && k.net < 0 ? "hot" : "dim"}>{money(i, c.price)}</p>}
                    {i.clearance_price != null && <p>現在賣場用出清價 <b>{yen(i.clearance_price)}</b></p>}
                    {owner && (
                      <div className="row">
                        {i.clearance_price !== c.price && <button className="go" onClick={() => setPrice(i, c.price)}>賣場改賣 {yen(c.price)}</button>}
                        {i.clearance_price != null && <button onClick={() => setPrice(i, null)}>改回原價</button>}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
        {!list.length && !leftover.length && <div>目前沒有要出清的商品。</div>}
      </div>
    </section>
  );
}
