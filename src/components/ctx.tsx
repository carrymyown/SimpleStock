"use client";
import { createContext, use, useRef } from "react";
import { toRule, type Rule } from "@/lib/rules";
import type { Index } from "@/lib/stock";
import type { Item, State } from "@/lib/types";
import type { supabase } from "@/lib/supabase/client";

export type Ctx = {
  s: State; x: Index; db: ReturnType<typeof supabase>; owner: boolean; rule: Rule | null;
  /** 每次重新讀取資料就加一 */
  version: number;
  reload: () => Promise<void>;
  toast: (text: string, undo?: () => void) => void;
  /** 執行一個寫入：失敗會顯示原因並回傳 null，成功會重新讀取資料 */
  run: <T>(p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>) => Promise<{ data: T } | null>;
  photo: (path: string | null) => string | undefined;
  edit: (kind: "item" | "site", id: string) => void;
  siteName: (id: string | null) => string;
  itemName: (id: string) => string;
};
export const AppContext = createContext<Ctx | null>(null);
export const useApp = () => use(AppContext)!;
export const ruleOf = (s: State) => (s.settings ? toRule(s.settings) : null);

export function errorText(e: { message: string; code?: string }) {
  if (e.code === "P0001") return e.message;
  if (e.code === "42501") return /[\u4e00-\u9fff]/.test(e.message) ? e.message : "你沒有權限做這件事";
  if (e.code === "23505") {
    if (/sku/.test(e.message)) return "這個 SKU 已經有人用了";
    if (/listings/.test(e.message)) return "這個商品在這個賣場已經配過了";
    return "已經有同名的了";
  }
  return "沒有存成功，請檢查網路再試一次";
}

/** 同樣內容重送時沿用同一個編號，資料庫就不會記兩次 */
export function useRequestId() {
  const last = useRef({ sig: "", id: "" });
  return {
    get(content: unknown) {
      const sig = JSON.stringify(content);
      if (last.current.sig !== sig) last.current = { sig, id: crypto.randomUUID() };
      return last.current.id;
    },
    done() {
      last.current = { sig: "", id: "" };
    },
  };
}

export function Photo({ item }: { item: Item }) {
  const { photo } = useApp();
  const url = photo(item.photo_path);
  // 照片是有時效的私人網址，不走 Next 的圖片快取
  // eslint-disable-next-line @next/next/no-img-element
  return <span className="ph">{url ? <img src={url} alt="" loading="lazy" /> : "沒照片"}</span>;
}

export function download(name: string, data: BlobPart, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
