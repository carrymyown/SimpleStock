"use server";
import { adminClient, userClient } from "@/lib/supabase/server";

type Result = { path: string; error?: undefined } | { path?: undefined; error: string };

async function isOwner() {
  const db = await userClient();
  const { data: u } = await db.auth.getUser();
  if (!u.user) return false;
  const { data } = await db.from("profiles").select("role, active").eq("user_id", u.user.id).maybeSingle();
  return data?.role === "owner" && data.active === true;
}
const joinPath = (hash: string, type: "invite" | "recovery") => `/join?type=${type}&token_hash=${encodeURIComponent(hash)}`;

/** 邀請小幫手：建立帳號，回傳一次性連結讓老闆用 LINE 傳 */
export async function inviteHelper(name: string, email: string): Promise<Result> {
  if (!(await isOwner())) return { error: "沒有權限" };
  const n = String(name).trim().slice(0, 20);
  const e = String(email).trim().toLowerCase();
  if (!n) return { error: "先填小幫手的名字" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { error: "Email 的格式不對" };
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "invite", email: e });
  if (error) return { error: error.code === "email_exists" ? "這個 Email 已經有帳號了" : "邀請沒有成功，請再試一次" };
  const { error: e2 } = await admin.from("profiles").insert({ user_id: data.user.id, name: n, role: "helper" });
  // 重複邀請還沒設密碼的人：帳號已存在，直接給新連結
  if (e2 && e2.code !== "23505") return { error: "邀請沒有成功，請再試一次" };
  return { path: joinPath(data.properties.hashed_token, "invite") };
}

/** 連結過期或忘記密碼：重新給一條 */
export async function renewLink(userId: string): Promise<Result> {
  if (!(await isOwner())) return { error: "沒有權限" };
  const admin = adminClient();
  const { data: p } = await admin.from("profiles").select("role").eq("user_id", String(userId)).maybeSingle();
  if (p?.role !== "helper") return { error: "找不到這位小幫手" };
  const { data: u } = await admin.auth.admin.getUserById(String(userId));
  if (!u.user?.email) return { error: "找不到這位小幫手" };
  const type = u.user.email_confirmed_at ? "recovery" : "invite";
  const { data, error } = await admin.auth.admin.generateLink({ type, email: u.user.email });
  return error ? { error: "沒有成功，請再試一次" } : { path: joinPath(data.properties.hashed_token, type) };
}
