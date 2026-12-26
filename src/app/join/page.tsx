"use client";
import { useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";

// 按下按鈕才會用掉連結，LINE 自動預覽網址不會讓它失效
export default function Join() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const verified = useRef(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get("password"));
    if (password !== f.get("again")) return setError("兩次密碼不一樣");
    setBusy(true);
    setError("");
    const db = supabase();
    if (!verified.current) {
      const q = new URLSearchParams(location.search);
      const { error } = await db.auth.verifyOtp({
        token_hash: q.get("token_hash") ?? "", type: q.get("type") === "recovery" ? "recovery" : "invite",
      });
      if (error) {
        setBusy(false);
        return setError("這個連結已經用過或過期了，請老闆重新給一條。");
      }
      verified.current = true;
    }
    const { error } = await db.auth.updateUser({ password });
    if (!error || error.code === "same_password") return location.assign("/");
    setBusy(false);
    setError(error.code === "weak_password" ? "密碼太簡單，請換長一點的" : "沒有設定成功，請再試一次");
  }
  return (
    <main className="w gate">
      <h1>設定你的密碼</h1>
      <form method="post" onSubmit={submit}>
        <label>密碼（至少 8 個字）<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <label>再輸入一次<input name="again" type="password" autoComplete="new-password" minLength={8} required /></label>
        <p className="hot" role="alert">{error}</p>
        <button className="go" disabled={busy}>設定密碼並登入</button>
      </form>
    </main>
  );
}
