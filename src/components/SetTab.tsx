import { strToU8, zipSync } from "fflate";
import { useEffect, useState } from "react";
import { inviteHelper, renewLink } from "@/app/actions";
import { toCsv, type Cell } from "@/lib/csv";
import { profitOf } from "@/lib/rules";
import { shopPrice } from "@/lib/stock";
import { norm, parseDec, parseInt0, pct } from "@/lib/text";
import { download, useApp } from "./ctx";

export function SetTab() {
  const { s, x, db, owner, rule, run, toast, edit } = useApp();
  const [busy, setBusy] = useState(false);

  async function addSite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get("name")).trim();
    if (!name) return toast("先填據點名稱");
    if (await run(db.from("sites").insert({ name, kind: f.get("kind") }))) {
      form.reset();
      toast("已加入 " + name);
    }
  }
  async function addItems(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const low_stock = parseInt0(f.get("low"));
    if (low_stock == null) return toast("提醒數量要填數字");
    const seen = new Set(s.items.map((i) => norm(i.name)));
    const names: string[] = [];
    for (const l of String(f.get("names")).split("\n")) {
      const n = l.trim().slice(0, 120);
      if (n && !seen.has(norm(n))) {
        seen.add(norm(n));
        names.push(n);
      }
    }
    if (!names.length) return toast("沒有新的商品可以加");
    if (await run(db.from("items").insert(names.map((name) => ({ name, low_stock }))))) {
      form.reset();
      toast(`已加入 ${names.length} 種商品`);
    }
  }
  async function numberAll() {
    const r = await run(db.rpc("assign_skus"));
    if (r) toast(r.data ? `已編好 ${r.data} 個 SKU` : "每個商品都有 SKU 了");
  }
  function stockCsv() {
    const cost = s.sees_cost;
    const head = ["SKU", "商品", ...x.sites.map((v) => v.name), "合計", ...(cost ? ["預估成本"] : []), "重量(g)", "賣價", "建議售價", ...(cost ? ["淨利率"] : [])];
    const rows = x.items.map((i) => {
      const k = profitOf(i, shopPrice(i), rule);
      return [i.sku ?? "", i.name, ...x.sites.map((v) => x.qty(v.id, i.id)), x.sites.reduce((a, v) => a + x.qty(v.id, i.id), 0),
        ...(cost ? [i.cost] : []), i.grams, shopPrice(i), i.suggested, ...(cost ? [k ? pct(k.margin) : ""] : [])];
    });
    download(`stock-${s.today}.csv`, toCsv([head, ...rows]), "text/csv");
  }
  async function exportAll() {
    setBusy(true);
    try {
      const item = new Map(s.items.map((i) => [i.id, i.name]));
      const site = new Map(s.sites.map((i) => [i.id, i.name]));
      const files: Record<string, Uint8Array> = {};
      const tables = [["sites", "id"], ["items", "id"], ["item_costs", "item_id"], ["batches", "id"], ["moves", "created_at,id"], ["stock", "site_id,batch_id"],
        ["listings", "id"], ["shops", "id"], ["settings", "id"], ["shopee_orders", "shop_id,order_sn"], ["profiles", "user_id"]] as const;
      for (const [table, keys] of tables) {
        const all: Record<string, Cell>[] = [];
        for (;;) {
          let q = db.from(table).select("*");
          for (const k of keys.split(",")) q = q.order(k);
          const { data, error } = await q.range(all.length, all.length + 999);
          if (error) throw error;
          all.push(...data);
          if (data.length < 1000) break;
        }
        // 加上看得懂的名稱，原本的編號也保留
        const rows = all.map((r) => ({
          ...("item_id" in r && { 商品: item.get(String(r.item_id)) }),
          ...("site_id" in r && { 據點: site.get(String(r.site_id)) }),
          ...("from_site" in r && { 從哪裡: site.get(String(r.from_site)), 到哪裡: site.get(String(r.to_site)) }),
          ...("batch_id" in r && { 效期: x.expiryOf(String(r.batch_id)) }),
          ...r,
        })) as Record<string, Cell>[];
        const head = Object.keys(rows[0] ?? {});
        files[`${table}.csv`] = strToU8(toCsv([head, ...rows.map((r) => head.map((h) => r[h]))]));
      }
      download(`daigou-${s.today}.zip`, zipSync(files) as Uint8Array<ArrayBuffer>, "application/zip");
      toast("已下載全部資料，不含照片");
    } catch {
      toast("沒有下載成功，請再試一次");
    }
    setBusy(false);
  }

  const account = (
    <>
      <h2>下載</h2>
      <div className="row">
        <button onClick={stockCsv}>下載庫存表（CSV）</button>
        {owner && <button disabled={busy} onClick={exportAll}>下載全部資料（CSV）</button>}
      </div>
      <h2>帳號</h2>
      <div className="row"><span>{s.me.name}</span><button onClick={() => db.auth.signOut().then(() => location.assign("/login"))}>登出</button></div>
    </>
  );
  if (!owner) return <section>{account}</section>;

  const sorted = <T extends { archived: boolean }>(l: T[]) => [...l].sort((a, b) => +a.archived - +b.archived);
  return (
    <section>
      <h2>據點</h2>
      <div className="list">
        {sorted(s.sites).map((v) => (
          <div key={v.id} className="e">
            <div><strong>{v.name}</strong> <span className="dim">{v.archived ? "已停用" : v.kind === "consignment" ? "寄售點" : "倉庫"}</span></div>
            <button onClick={() => edit("site", v.id)}>編輯</button>
          </div>
        ))}
      </div>
      <form onSubmit={addSite}>
        <div className="row">
          <label>新據點名稱<input name="name" maxLength={30} placeholder="例如：主倉庫 A" /></label>
          <label>類型<select name="kind"><option value="warehouse">倉庫</option><option value="consignment">寄售點</option></select></label>
        </div>
        <button className="go">加入據點</button>
      </form>
      <h2>商品</h2>
      <div className="list">
        {sorted(s.items).map((i) => (
          <div key={i.id} className="e">
            <div><strong>{i.name}</strong> <span className="dim">{i.archived ? "已停用" : (i.sku ?? "還沒有 SKU")}</span></div>
            <button onClick={() => edit("item", i.id)}>編輯</button>
          </div>
        ))}
      </div>
      <form onSubmit={addItems}>
        <label>新商品，一行一個<textarea name="names" rows={4} placeholder="直接貼上品名清單" /></label>
        <label>每個點剩幾件以下要提醒<input name="low" inputMode="numeric" defaultValue="3" /></label>
        <button className="go">加入商品</button>
      </form>
      <div><button onClick={numberAll}>幫沒有 SKU 的商品全部編號</button></div>
      <Rules />
      <Helpers />
      {account}
    </section>
  );
}

function Rules() {
  const { s, db, run, toast } = useApp();
  const c = s.settings!;
  const F = [["fee_pct", "蝦皮抽成（%）", 99.999], ["ship_per_kg", "運費（每公斤，元）", 1e6], ["target_pct", "目標淨利率（%）", 99.999]] as const;
  const D = [["disc_30", "30 天內到期", 10], ["disc_90", "90 天內到期", 10], ["disc_180", "180 天內到期", 10], ["disc_none", "沒有效期", 10]] as const;
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const o: Record<string, unknown> = { sku_prefix: String(f.get("sku_prefix")).trim() || c.sku_prefix };
    for (const [k, , max] of [...F, ...D]) {
      const v = parseDec(f.get(k));
      if (v == null || v > max) {
        (form.elements.namedItem(k) as HTMLInputElement).focus();
        return toast("這一格的數字不對");
      }
      o[k] = v;
    }
    for (const n of s.shops) {
      const name = String(f.get("shop" + n.id)).trim();
      if (name && name !== n.name && !(await run(db.from("shops").update({ name }).eq("id", n.id).select("id").single()))) return;
    }
    if (await run(db.from("settings").update(o).eq("id", true).select("id").single())) toast("規則已儲存");
  }
  const num = ([k, t]: readonly [keyof typeof c, string, number]) => <label key={k}>{t}<input name={k} inputMode="decimal" defaultValue={String(c[k])} /></label>;
  return (
    <>
      <h2>計算規則</h2>
      <form onSubmit={save}>
        <div className="g">
          {F.map(num)}
          <label>SKU 開頭<input name="sku_prefix" maxLength={8} defaultValue={c.sku_prefix} /></label>
          {s.shops.map((n) => <label key={n.id}>賣場 {n.id} 名稱<input name={"shop" + n.id} maxLength={20} defaultValue={n.name} /></label>)}
        </div>
        <p className="dim">出清打幾折（例如 7 就是 7 折）</p>
        <div className="g">{D.map(num)}</div>
        <button className="go">儲存規則</button>
      </form>
    </>
  );
}

type Helper = { user_id: string; name: string; active: boolean };

function Helpers() {
  const { s, db, version, run, toast } = useApp();
  const [list, setList] = useState<Helper[]>([]);
  const [pending, setPending] = useState<boolean | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    db.from("profiles").select("user_id, name, active").eq("role", "helper").order("created_at").then(({ data }) => { if (alive && data) setList(data); });
    return () => { alive = false; };
  }, [db, version, link]);

  async function make(name: string, p: ReturnType<typeof inviteHelper>) {
    setBusy(true);
    const r = await p.catch(() => ({ error: "沒有成功，請檢查網路再試一次", path: undefined }));
    setBusy(false);
    if (r.path === undefined) {
      toast(r.error);
      return false;
    }
    setLink({ name, url: location.origin + r.path });
    return true;
  }
  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get("name")).trim();
    if (await make(name, inviteHelper(name, String(f.get("email"))))) form.reset();
  }
  return (
    <>
      <h2>小幫手</h2>
      <label className="ck">
        <input type="checkbox" checked={pending ?? s.settings!.helper_sees_cost} disabled={pending !== null}
          onChange={async (e) => {
            const on = e.target.checked;
            setPending(on); // 存好之前先顯示新的狀態，沒存成功會自己跳回來
            if (await run(db.from("settings").update({ helper_sees_cost: on }).eq("id", true).select("id").single())) toast(on ? "小幫手現在看得到成本" : "小幫手現在看不到成本");
            setPending(null);
          }} />
        讓小幫手看到成本和淨利
      </label>
      {list.length > 0 && (
        <div className="list">
          {list.map((h) => (
            <div key={h.user_id} className="e">
              <div><strong>{h.name}</strong> <span className="dim">{h.active ? "" : "已停用"}</span></div>
              <div className="row" style={{ justifyContent: "end" }}>
                {h.active && <button disabled={busy} onClick={() => void make(h.name, renewLink(h.user_id))}>重給連結</button>}
                <button onClick={() => void run(db.from("profiles").update({ active: !h.active }).eq("user_id", h.user_id).select("user_id").single())}>{h.active ? "停用" : "啟用"}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {link && (
        <div className="box" role="status">
          <p>把這個連結用 LINE 傳給 {link.name}。只能用一次，24 小時內有效，不要貼到群組。</p>
          <input readOnly aria-label="邀請連結" value={link.url} onFocus={(e) => e.target.select()} />
          <button className="go" onClick={() => navigator.clipboard.writeText(link.url).then(() => toast("已複製，可以貼到 LINE"), () => toast("無法自動複製，請長按連結複製"))}>複製連結</button>
        </div>
      )}
      <form onSubmit={invite}>
        <div className="row">
          <label>小幫手名字<input name="name" maxLength={20} /></label>
          <label>小幫手 Email<input name="email" type="email" autoComplete="off" /></label>
        </div>
        <button className="go" disabled={busy}>產生邀請連結</button>
      </form>
    </>
  );
}
