"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { indexStock } from "@/lib/stock";
import { supabase } from "@/lib/supabase/client";
import { md } from "@/lib/text";
import type { State } from "@/lib/types";
import { AddTab } from "./AddTab";
import { ClearTab } from "./ClearTab";
import { CountTab } from "./CountTab";
import { AppContext, errorText, ruleOf, type Ctx } from "./ctx";
import { ItemDialog, SiteDialog } from "./EditDialog";
import { LogTab } from "./LogTab";
import { SetTab } from "./SetTab";
import { ShopTab } from "./ShopTab";
import { StockTab } from "./StockTab";

const TABS = [["stock", "庫存"], ["add", "登記"], ["count", "盤點"], ["shop", "蝦皮"], ["clear", "出清"], ["log", "紀錄"], ["set", "設定"]] as const;
export type Tab = (typeof TABS)[number][0];
const PHOTO_SECONDS = 6 * 3600;

export function App() {
  const [db] = useState(supabase);
  const [s, setS] = useState<State | null>(null);
  const [version, setVersion] = useState(0);
  const [problem, setProblem] = useState("");
  const [denied, setDenied] = useState(false);
  const [tab, setTab] = useState<Tab>("stock");
  const [site, setSite] = useState(""); // "" 全部，"@wh" 倉庫合計，其他是據點 id
  const [editing, setEditing] = useState<{ kind: "item" | "site"; id: string } | null>(null);
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  const [photos, setPhotos] = useState<Record<string, { url: string; until: number }>>({});
  const nav = useRef<HTMLElement>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    const { data, error } = await db.rpc("app_state");
    if (n !== seq.current) return; // 有更新的讀取在進行，舊的結果不要蓋上去
    if (error) return setProblem("資料連不上，畫面可能不是最新的。請檢查網路。");
    setProblem("");
    if (!data) return setDenied(true);
    setDenied(false);
    setS(data as State);
    setVersion((v) => v + 1);
  }, [db]);

  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && void reload();
    const first = setTimeout(tick);
    const t = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload]);

  useEffect(() => {
    const now = Date.now();
    const need = [...new Set(s?.items.map((i) => i.photo_path).filter((p) => p !== null))].filter((p) => !(photos[p]?.until > now));
    if (!need.length) return;
    let alive = true;
    db.storage.from("photos").createSignedUrls(need.slice(0, 500), PHOTO_SECONDS).then(({ data }) => {
      if (!alive || !data) return;
      const until = Date.now() + (PHOTO_SECONDS / 2) * 1000;
      const got = Object.fromEntries(data.flatMap((d) => (d.path ? [[d.path, { url: d.signedUrl ?? "", until }]] : [])));
      if (Object.keys(got).length) setPhotos((p) => ({ ...p, ...got }));
    });
    return () => { alive = false; };
  }, [db, s, photos]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.undo ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [note]);

  const x = useMemo(() => (s ? indexStock(s) : null), [s]);
  const toast = useCallback((text: string, undo?: () => void) => setNote({ text, undo }), []);

  if (denied)
    return (
      <main className="w gate">
        <h1>代購庫存</h1>
        <p>這個帳號沒有使用權限，請找老闆。</p>
        <button onClick={() => db.auth.signOut().then(() => location.assign("/login"))}>登出</button>
      </main>
    );
  if (!s || !x)
    return (
      <>
        <header><div className="w"><h1>代購庫存</h1><p className="sum">{problem || "載入中…"}</p></div></header>
        {problem && <main className="w"><section><button onClick={() => void reload()}>再試一次</button></section></main>}
      </>
    );

  const ctx: Ctx = {
    s, x, db, version, reload, toast, owner: s.me.role === "owner", rule: ruleOf(s),
    run: async (p) => {
      try {
        const { data, error } = await p;
        if (error) {
          toast(errorText(error));
          return null;
        }
        await reload();
        return { data };
      } catch {
        toast("沒有存成功，請檢查網路再試一次");
        return null;
      }
    },
    photo: (p) => (p ? photos[p]?.url || undefined : undefined),
    edit: (kind, id) => setEditing({ kind, id }),
    siteName: (id) => s.sites.find((v) => v.id === id)?.name ?? "",
    itemName: (id) => s.items.find((v) => v.id === id)?.name ?? "",
  };

  const go = (t: Tab) => {
    setTab(t);
    const top = nav.current?.offsetTop ?? 0;
    if (scrollY > top) scrollTo(0, top);
  };
  const total = (id: string) => x.items.reduce((a, i) => a + x.qty(id, i.id), 0);
  const low = x.sites.reduce((a, v) => a + x.items.filter((i) => x.isLow(v.id, i)).length, 0);
  const lastCount = (id: string) => s.stock.reduce((a, r) => (r.site_id === id && r.counted_at && r.counted_at > a ? r.counted_at : a), "");
  const card = (id: string, name: string, n: number, sub: string) => (
    <button key={id} aria-pressed={site === id} onClick={() => { setSite(id); setTab("stock"); }}>
      <span>{name}</span><b className="num">{n}</b><small>{sub}</small>
    </button>
  );
  const editItem = editing?.kind === "item" && s.items.find((i) => i.id === editing.id);
  const editSite = editing?.kind === "site" && s.sites.find((i) => i.id === editing.id);

  return (
    <AppContext value={ctx}>
      <header>
        <div className="w">
          <h1>代購庫存</h1>
          <p className="sum">
            {x.sites.length ? `${x.sites.length} 個據點，${x.items.length} 種商品${low ? `，${low} 處快沒貨` : ""}` : "還沒有據點"}
          </p>
          {x.sites.length > 0 && (
            <div className="shelf">
              {card("", "全部", x.sites.reduce((a, v) => a + total(v.id), 0), "所有據點")}
              {x.warehouses.length > 1 && card("@wh", "倉庫合計", x.warehouses.reduce((a, v) => a + total(v.id), 0), `${x.warehouses.length} 個倉庫`)}
              {x.sites.map((v) => card(v.id, v.name, total(v.id), lastCount(v.id) ? md(lastCount(v.id)) + " 盤點過" : "還沒盤點"))}
            </div>
          )}
        </div>
      </header>
      <nav ref={nav}>
        <div className="w" role="tablist">
          {TABS.map(([k, t]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}>{t}</button>
          ))}
        </div>
      </nav>
      {problem && <div className="msg" role="status"><p className="w">{problem}</p></div>}
      <main className="w">
        {tab === "stock" && <StockTab site={site} goSet={() => go("set")} />}
        {/* 填到一半切換分頁，內容要留著 */}
        <div hidden={tab !== "add"}><AddTab /></div>
        <div hidden={tab !== "count"}><CountTab /></div>
        {tab === "shop" && <ShopTab />}
        {tab === "clear" && <ClearTab />}
        {tab === "log" && <LogTab />}
        {tab === "set" && <SetTab />}
      </main>
      {editItem && <ItemDialog key={editItem.id} item={editItem} close={() => setEditing(null)} />}
      {editSite && <SiteDialog key={editSite.id} site={editSite} close={() => setEditing(null)} />}
      {note && (
        <div className="toast" role="status">
          <span>{note.text}</span>
          {note.undo && <button onClick={() => { setNote(null); note.undo!(); }}>復原</button>}
        </div>
      )}
    </AppContext>
  );
}
