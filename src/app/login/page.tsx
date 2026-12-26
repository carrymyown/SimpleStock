"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase/client";

export default function Login() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.signInWithPassword({
      email: String(f.get("email")).trim(), password: String(f.get("password")),
    });
    if (!error) return location.assign("/");
    setBusy(false);
    setError(error.code === "invalid_credentials" ? "Email 或密碼不對" : "登入沒有成功，請再試一次");
  }
  return (
    <main className="w gate">
      <h1>代購庫存</h1>
      <form method="post" onSubmit={submit}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>密碼<input name="password" type="password" autoComplete="current-password" required /></label>
        <p className="hot" role="alert">{error}</p>
        <button className="go" disabled={busy}>登入</button>
      </form>
      <p className="dim">帳號只能由老闆邀請。忘記密碼請找老闆重新給連結。</p>
    </main>
  );
}
