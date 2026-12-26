import { useEffect, useState } from "react";
import { parseCountReply } from "@/lib/stock";
import { norm, parseInt0, ymd } from "@/lib/text";
import type { Stock } from "@/lib/types";
import { useApp, useRequestId } from "./ctx";

type Draft = { site: string; counts: Record<string, string>; extra: Record<string, string[]> };
const EMPTY: Draft = { site: "", counts: {}, extra: {} };
const KEY = "count-draft";
const load = (): Draft => {
  try {
    return { ...EMPTY, ...JSON.parse(sessionStorage.getItem(KEY) ?? "{}") };
  } catch {
    return EMPTY;
  }
};

export function CountTab() {
  const { x, db, run, toast, siteName } = useApp();
  // 切去 LINE 再回來，手機可能會重開這一頁，所以草稿要留著
  const [d, setD] = useState<Draft>(load);
  const [reply, setReply] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const req = useRequestId();
  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch {}
  }, [d]);
  const site = x.sites.some((v) => v.id === d.site) ? d.site : "";

  // 每個商品要盤哪幾個效期：這個點有貨的；沒有就列別處有貨的；都沒有就一行「沒有效期」
  const groups = site ? x.items.map((item) => {
    const uniq = (l: Stock[]) => [...new Set(l.filter((r) => r.qty !== 0).map((r) => x.expiryOf(r.batch_id) ?? ""))];
    let e = uniq(x.at(site, item.id));
    if (!e.length) e = uniq(x.rows(item.id));
    if (!e.length) e = [""];
    const all = [...new Set([...e, ...(d.extra[item.id] ?? [])])].sort((a, b) => (a || "9").localeCompare(b || "9"));
    const named = all.length > 1 || all[0] !== "";
    return {
      item,
      lines: all.map((expiry) => {
        const rows = x.at(site, item.id).filter((r) => (x.expiryOf(r.batch_id) ?? "") === expiry);
        return {
          key: item.id + "|" + expiry, expiry, known: rows.length > 0, book: rows.reduce((a, r) => a + r.qty, 0),
          label: item.name + (expiry ? `（效期 ${ymd(expiry)}）` : named ? "（沒有效期）" : ""),
        };
      }),
    };
  }) : [];
  const lines = groups.flatMap((g) => g.lines);

  async function copy() {
    if (!site) return toast("先選據點");
    const t = `【${siteName(site)}】盤點，請在冒號後面填目前剩幾件：\n` + lines.map((l) => l.label + "：").join("\n");
    try {
      await navigator.clipboard.writeText(t);
      toast("已複製，可以貼到 LINE");
    } catch {
      setReply(t);
      toast("無法自動複製，請長按下方文字複製");
    }
  }
  function fill() {
    if (!site) return toast("先選據點");
    const r = parseCountReply(reply, lines, norm);
    setD((p) => ({ ...p, counts: { ...p.counts, ...r.out } }));
    setResult(`帶入 ${Object.keys(r.out).length} 種。` + (r.miss.length ? `這 ${r.miss.length} 行看不懂，請自己填：${r.miss.slice(0, 5).join("、")}` : "請看過下方數字再儲存。"));
  }
  async function save() {
    const out = [];
    for (const g of groups) for (const l of g.lines) {
      const v = d.counts[l.key];
      if (!v?.trim()) continue;
      const counted = parseInt0(v);
      if (counted == null) {
        document.getElementById("c-" + l.key)?.focus();
        return toast(`${l.label}的數量要填數字`);
      }
      out.push({ item_id: g.item.id, expiry: l.expiry || null, counted });
    }
    if (!out.length) return toast("還沒有填數量");
    setBusy(true);
    const body = { p_site: site, p_lines: out };
    const r = await run(db.rpc("record_count", { ...body, p_request: req.get(body) }));
    setBusy(false);
    if (!r) return;
    req.done();
    setD({ ...EMPTY, site });
    setReply("");
    setResult("");
    toast(`已儲存 ${siteName(site)} ${new Set(out.map((o) => o.item_id)).size} 種商品`, async () => {
      if (await run(db.rpc("set_voided", { p_ids: r.data, p_voided: true }))) toast("已復原");
    });
  }

  return (
    <section>
      <h2>盤點</h2>
      <label>盤哪一個點
        <select value={site} onChange={(e) => { setD({ ...EMPTY, site: e.target.value }); setResult(""); }}>
          <option value="">選據點</option>{x.sites.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </label>
      <details>
        <summary>請對方用 LINE 回報</summary>
        <div>
          <p className="dim">複製盤點單傳給寄售點，對方填好數字回傳，再整段貼進來，數量會自動帶入。</p>
          <button type="button" onClick={copy}>複製盤點單</button>
          <label>貼上對方的回覆<textarea rows={5} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
          <button type="button" onClick={fill}>帶入數量</button>
          <p className="dim" aria-live="polite">{result}</p>
        </div>
      </details>
      <p className="dim">填實際數到的數量。沒填的不會改，沒貨請填 0。</p>
      <div className="list">
        {groups.map((g) => (
          <div key={g.item.id} className="cg">
            {g.lines.map((l) => {
              const n = parseInt0(d.counts[l.key] ?? "");
              const diff = n != null && l.known && n !== l.book ? n - l.book : 0;
              return (
                <div key={l.key} className="c">
                  <label htmlFor={"c-" + l.key}>{l.label}
                    <span className="dim">{l.known ? `帳上 ${l.book}` : "還沒有紀錄"}{diff ? `，差 ${diff > 0 ? "+" : ""}${diff}` : ""}</span>
                  </label>
                  <input id={"c-" + l.key} inputMode="numeric" autoComplete="off" value={d.counts[l.key] ?? ""}
                    onChange={(e) => setD((p) => ({ ...p, counts: { ...p.counts, [l.key]: e.target.value } }))} />
                </div>
              );
            })}
            <AddExpiry onAdd={(e) => setD((p) => ({ ...p, extra: { ...p.extra, [g.item.id]: [...(p.extra[g.item.id] ?? []), e] } }))} />
          </div>
        ))}
        {site && !groups.length && <div>還沒有商品，先到設定加入</div>}
      </div>
      {groups.length > 0 && <button className="go" disabled={busy} onClick={save}>儲存盤點</button>}
    </section>
  );
}

function AddExpiry({ onAdd }: { onAdd: (expiry: string) => void }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  if (!open) return <button type="button" className="add" onClick={() => setOpen(true)}>＋ 另一個效期</button>;
  return (
    <div className="row">
      <label>效期<input type="date" value={v} onChange={(e) => setV(e.target.value)} /></label>
      <button type="button" disabled={!v} onClick={() => { onAdd(v); setV(""); setOpen(false); }}>加入</button>
      <button type="button" onClick={() => setOpen(false)}>取消</button>
    </div>
  );
}
