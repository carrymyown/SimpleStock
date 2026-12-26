// 對著本機 Supabase 的真實 API 測。先執行 npm run db:start
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID as uid } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { suggestedPrice } from "@/lib/rules";
import type { State } from "@/lib/types";
import localKeys from "./local-keys.cjs";

const { API_URL: URL, PUBLISHABLE_KEY: ANON, SECRET_KEY: SECRET, DB_URL } = localKeys();
const opt = { auth: { persistSession: false, autoRefreshToken: false } };
const sql = new pg.Pool({ connectionString: DB_URL });
const admin = createClient(URL, SECRET, opt);
const anon = createClient(URL, ANON, opt);
let owner: SupabaseClient, helper: SupabaseClient, helper2: SupabaseClient, stranger: SupabaseClient;
let A: string, B: string, C: string, helperId: string;

async function user(role: string | null) {
  const email = `${uid()}@test.local`, password = "test-password-1";
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  await sql.query("delete from profiles where user_id=$1", [data.user.id]);
  if (role) await sql.query("insert into profiles(user_id,name,role) values($1,$2,$2)", [data.user.id, role]);
  const c = createClient(URL, ANON, opt);
  const r = await c.auth.signInWithPassword({ email, password });
  if (r.error) throw r.error;
  return { c, id: data.user.id };
}
const ok = async <T,>(p: PromiseLike<{ data: T; error: { message: string } | null }>) => {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
};
const day = (n: number) => new Date(Date.now() + 8 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const newItem = async (o: object = {}) => (await ok(owner.from("items").insert({ name: "品" + uid(), ...o }).select().single())).id as string;
const qty = async (item: string, site?: string) =>
  (await ok(owner.from("stock").select("*").eq("item_id", item))).filter((r) => !site || r.site_id === site).reduce((a, r) => a + r.qty, 0);
const move = (c: SupabaseClient, type: string, item: string, from: string | null, to: string | null, n: number, o: object = {}) =>
  c.rpc("record_move", { p_request: uid(), p_type: type, p_item: item, p_from: from, p_to: to, p_qty: n, ...o });
const count = (c: SupabaseClient, site: string, lines: object[], req = uid()) =>
  c.rpc("record_count", { p_request: req, p_site: site, p_lines: lines });

beforeAll(async () => {
  const [o, h, h2, s] = await Promise.all([user("owner"), user("helper"), user("helper"), user(null)]);
  [owner, helper, helper2, stranger] = [o.c, h.c, h2.c, s.c];
  helperId = h.id;
  const site = async (kind: string) => (await ok(owner.from("sites").insert({ name: "點" + uid(), kind }).select().single())).id;
  A = await site("warehouse"); B = await site("warehouse"); C = await site("consignment");
  await sql.query("update settings set helper_sees_cost=false, fee_pct=20, ship_per_kg=160, target_pct=20");
});
afterAll(() => sql.end());

const TABLES = ["profiles", "settings", "sites", "items", "item_costs", "batches", "shops", "moves", "shopee_orders", "listings", "stock"];

describe("誰能看", () => {
  it("沒登入：每張表、每個函式都拿不到", async () => {
    for (const t of TABLES) expect((await anon.from(t).select("*")).error, t).not.toBeNull();
    expect((await anon.rpc("app_state")).error).not.toBeNull();
    expect((await move(anon, "in", uid(), null, A, 1)).error).not.toBeNull();
  });
  it("不能自行註冊", async () => {
    expect((await anon.auth.signUp({ email: `${uid()}@test.local`, password: "test-password-1" })).error?.message).toMatch(/not allowed|disabled/i);
  });
  it("登入了但沒被邀請：什麼都看不到也不能登記", async () => {
    const i = await newItem();
    for (const t of TABLES) expect((await stranger.from(t).select("*")).data ?? [], t).toEqual([]);
    expect((await stranger.rpc("app_state")).data).toBeNull();
    expect((await move(stranger, "in", i, null, A, 1)).error).not.toBeNull();
  });
  it("小幫手被停用後立刻失效", async () => {
    const x = await user("helper");
    expect((await ok(x.c.from("sites").select("*"))).length).toBeGreaterThan(0);
    await ok(owner.from("profiles").update({ active: false }).eq("user_id", x.id));
    expect(await ok(x.c.from("sites").select("*"))).toEqual([]);
    expect((await x.c.rpc("app_state")).data).toBeNull();
  });
});

describe("小幫手和成本", () => {
  let i: string;
  beforeAll(async () => {
    i = await newItem();
    await ok(owner.rpc("save_item", { p_id: i, p_item: { name: "成本測試" + uid(), sku: "", grams: 500, price: 700, low_stock: 3, clearance: false, cost: 300 } }));
  });
  it("直接呼叫 API 讀不到成本和規則，建議售價拿得到", async () => {
    expect(await ok(helper.from("item_costs").select("*"))).toEqual([]);
    expect(await ok(helper.from("settings").select("*"))).toEqual([]);
    expect((await ok(helper.from("items").select("*, item_costs(*)").eq("id", i)))[0].item_costs).toBeNull();
    expect((await helper.from("items").select("id").eq("item_costs.cost", 300)).data ?? []).not.toContainEqual({ id: i, item_costs: { cost: 300 } });
    const s = (await ok(helper.rpc("app_state"))) as State;
    expect(s.items.find((x) => x.id === i)).toMatchObject({ cost: null, suggested: 634, price: 700 });
    expect(s.items.every((x) => x.cost === null)).toBe(true);
    expect(s).toMatchObject({ sees_cost: false, settings: null, discounts: { disc_30: 5 } });
    expect(JSON.stringify(await ok(helper.from("profiles").select("*")))).toContain(helperId);
    expect((await ok(helper.from("profiles").select("*"))).length).toBe(1);
  });
  it("老闆打開之後看得到，關掉又看不到", async () => {
    await ok(owner.from("settings").update({ helper_sees_cost: true }).eq("id", true));
    expect((await ok(helper.from("item_costs").select("*").eq("item_id", i)))[0].cost).toBe(300);
    await ok(owner.from("settings").update({ helper_sees_cost: false }).eq("id", true));
    expect(await ok(helper.from("item_costs").select("*"))).toEqual([]);
  });
  it("小幫手不能改商品、設定、成本，不能升自己為老闆，不能匯入", async () => {
    await helper.from("settings").update({ helper_sees_cost: true }).eq("id", true);
    await helper.from("items").update({ price: 1 }).eq("id", i);
    await helper.from("profiles").update({ role: "owner" }).eq("user_id", helperId);
    await helper.from("item_costs").update({ cost: 1 }).eq("item_id", i);
    const s = (await ok(owner.rpc("app_state"))) as State;
    expect(s.settings!.helper_sees_cost).toBe(false);
    expect(s.items.find((x) => x.id === i)).toMatchObject({ price: 700, cost: 300 });
    expect((await sql.query("select role from profiles where user_id=$1", [helperId])).rows[0].role).toBe("helper");
    for (const r of [helper.from("items").insert({ name: "x" + uid() }), helper.rpc("assign_skus"), helper.rpc("import_listings", { p_shop: 1, p_rows: [] }),
      helper.rpc("save_item", { p_id: i, p_item: { name: "x", low_stock: 1, clearance: false } }),
      helper.rpc("apply_shopee_order", { p_shop: 1, p_order: "x", p_ordered_at: day(0), p_site: A, p_lines: [] })])
      expect((await r).error).not.toBeNull();
  });
  it("老闆也不能直接改、刪登記紀錄，只能作廢", async () => {
    await ok(move(owner, "in", i, null, A, 5));
    expect((await owner.from("moves").update({ qty: 99 }).eq("item_id", i)).error).not.toBeNull();
    expect((await owner.from("moves").delete().eq("item_id", i)).error).not.toBeNull();
    expect((await owner.from("moves").insert({ type: "in" })).error).not.toBeNull();
  });
  it("照片：沒登入和沒被邀請的拿不到，小幫手能看不能傳", async () => {
    const f = new Blob([new Uint8Array([255, 216, 255])], { type: "image/jpeg" }), p = uid() + ".jpg";
    expect((await owner.storage.from("photos").upload(p, f)).error).toBeNull();
    expect((await helper.storage.from("photos").createSignedUrl(p, 60)).error).toBeNull();
    expect((await helper.storage.from("photos").upload(uid() + ".jpg", f)).error).not.toBeNull();
    for (const c of [anon, stranger]) expect((await c.storage.from("photos").createSignedUrl(p, 60)).error).not.toBeNull();
  });
});

it("建議售價：資料庫和網頁算的一樣", async () => {
  const cases = Array.from({ length: 300 }, () => [Math.floor(Math.random() * 5000), Math.floor(Math.random() * 3000), Math.floor(Math.random() * 40), Math.floor(Math.random() * 40)]);
  const { rows } = await sql.query("select private.price_for((c->>0)::numeric,(c->>1)::numeric,(c->>2)::numeric,160,(c->>3)::numeric) p from jsonb_array_elements($1::jsonb) c", [JSON.stringify(cases)]);
  expect(rows.map((r) => r.p)).toEqual(cases.map(([c, g, f, t]) => suggestedPrice(c, g, { fee: f / 100, ship: 160, target: t / 100 })));
});

describe("進貨、賣出、調貨", () => {
  it("加總、調貨、作廢、還原", async () => {
    const i = await newItem();
    await ok(move(helper, "in", i, null, A, 10));
    const [out] = (await ok(move(helper, "out", i, A, null, 3))) as string[];
    await ok(move(helper, "move", i, A, C, 2));
    expect([await qty(i, A), await qty(i, C)]).toEqual([5, 2]);
    await ok(helper.rpc("set_voided", { p_ids: [out], p_voided: true }));
    expect(await qty(i, A)).toBe(8);
    await ok(helper.rpc("set_voided", { p_ids: [out], p_voided: false }));
    expect(await qty(i, A)).toBe(5);
    expect((await helper2.rpc("set_voided", { p_ids: [out], p_voided: true })).error?.message).toMatch(/自己登記/);
    await ok(owner.rpc("set_voided", { p_ids: [out], p_voided: true }));
  });
  it("先扣最早到期的，過期的不自動扣也不能賣", async () => {
    const i = await newItem();
    for (const [n, e] of [[4, 100], [3, 10], [5, -1]]) await ok(move(helper, "in", i, null, A, n, { p_expiry: day(e) }));
    await ok(move(helper, "in", i, null, A, 6));
    await ok(move(helper, "out", i, A, null, 5));
    const by = async () => Object.fromEntries((await sql.query("select b.expiry::text e, b.id, s.qty from stock s join batches b on b.id=s.batch_id where s.item_id=$1", [i])).rows.map((r) => [r.e, r]));
    let r = await by();
    expect([r[day(10)].qty, r[day(100)].qty, r[day(-1)].qty, r["null"].qty]).toEqual([0, 2, 5, 6]);
    expect((await move(helper, "out", i, A, null, 1, { p_batch: r[day(-1)].id })).error?.message).toMatch(/過期/);
    await ok(move(helper, "out", i, A, null, 10)); // 能賣 8，不夠的記成負數
    r = await by();
    expect([r[day(100)].qty, r[day(-1)].qty, r["null"].qty]).toEqual([0, 5, -2]);
  });
  it("不合理的輸入會被擋", async () => {
    const i = await newItem();
    expect((await move(helper, "move", i, A, A, 1)).error).not.toBeNull();
    expect((await move(helper, "in", i, null, A, 0)).error).not.toBeNull();
    expect((await move(helper, "count", i, null, A, 1)).error).not.toBeNull();
    expect((await move(helper, "out", i, null, null, 1)).error).not.toBeNull();
    await ok(move(helper, "in", i, null, A, 1));
    expect((await owner.from("items").update({ archived: true }).eq("id", i)).error?.message).toMatch(/還有數量/);
    expect((await owner.from("sites").update({ archived: true }).eq("id", A)).error?.message).toMatch(/還有數量/);
  });
  it("SKU 不可重複（大小寫、全形視為一樣）", async () => {
    const s = "DUP" + uid();
    await newItem({ sku: s });
    expect((await owner.from("items").insert({ name: "x" + uid(), sku: s.toLowerCase() })).error?.code).toBe("23505");
  });
});

describe("盤點差額", () => {
  it("存的是實際減帳上", async () => {
    const i = await newItem();
    await ok(move(helper, "in", i, null, A, 10));
    const [id] = (await ok(count(helper, A, [{ item_id: i, expiry: null, counted: 7 }]))) as string[];
    expect((await ok(owner.from("moves").select("*").eq("id", id).single()))).toMatchObject({ type: "count", qty: -3, counted: 7 });
    expect(await qty(i, A)).toBe(7);
    await ok(count(helper, A, [{ item_id: i, expiry: null, counted: 7 }]));
    expect(await qty(i, A)).toBe(7);
  });
  it("每個效期分開盤，只影響那個點", async () => {
    const i = await newItem();
    await ok(move(helper, "in", i, null, B, 9));
    await ok(count(helper, A, [{ item_id: i, expiry: day(30), counted: 2 }, { item_id: i, expiry: day(60), counted: 4 }]));
    expect([await qty(i, A), await qty(i, B)]).toEqual([6, 9]);
  });
  it("作廢盤點前的紀錄，會提醒要再盤一次", async () => {
    const i = await newItem();
    const ids = await ok(move(helper, "in", i, null, A, 5));
    await ok(count(helper, A, [{ item_id: i, expiry: null, counted: 5 }]));
    expect((await helper.rpc("set_voided", { p_ids: ids, p_voided: true })).data).toBe(1);
  });
  it("空白或亂填會被擋，整張單都不存", async () => {
    const i = await newItem(), j = await newItem();
    expect((await count(helper, A, [{ item_id: i, expiry: null, counted: 5 }, { item_id: j, expiry: null, counted: "" }])).error).not.toBeNull();
    expect((await count(helper, A, [{ item_id: i, expiry: null, counted: 5 }, { item_id: i, expiry: null, counted: 6 }])).error).not.toBeNull();
    expect(await qty(i)).toBe(0);
  });
});

describe("兩個人同時登記", () => {
  it("同時賣出 40 筆，一筆都不少", async () => {
    const i = await newItem();
    await ok(move(owner, "in", i, null, A, 100));
    await Promise.all(Array.from({ length: 40 }, (_, k) => ok(move(k % 2 ? helper : helper2, "out", i, A, null, 1))));
    expect(await qty(i, A)).toBe(60);
  });
  it("同時賣出和盤點，差額照先後順序算", async () => {
    const i = await newItem();
    await ok(move(owner, "in", i, null, A, 100));
    await Promise.all([...Array.from({ length: 10 }, () => ok(move(helper, "out", i, A, null, 1))), ok(count(helper2, A, [{ item_id: i, expiry: null, counted: 50 }]))]);
    // 依實際寫入順序重算：每次盤點完，帳上一定等於當時數到的數
    const l = await ok(owner.from("moves").select("*").eq("item_id", i).order("created_at"));
    let n = 0;
    for (const m of l) {
      n += m.type === "out" ? -m.qty : m.qty;
      if (m.type === "count") expect(n).toBe(m.counted);
    }
    expect(await qty(i, A)).toBe(n);
  });
  it("連按兩次、網路重送，只記一次", async () => {
    const i = await newItem(), req = uid();
    const r = await Promise.all(Array.from({ length: 5 }, () =>
      ok(helper.rpc("record_move", { p_request: req, p_type: "in", p_item: i, p_from: null, p_to: A, p_qty: 4 }))));
    expect(new Set(r.map(String)).size).toBe(1);
    expect(await qty(i, A)).toBe(4);
  });
  it("同時盤點重疊的商品不會卡死", async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => newItem()));
    const lines = ids.map((item_id, k) => ({ item_id, expiry: null, counted: k }));
    await Promise.all(Array.from({ length: 8 }, (_, k) => ok(count(k % 2 ? helper : helper2, A, k % 2 ? lines : [...lines].reverse()))));
    expect(await qty(ids[5], A)).toBe(5);
  });
});

describe("蝦皮訂單只扣一次", () => {
  const start = new Date(Date.now() - 36e5);
  const apply = (sn: string, lines: object[], at = new Date(), shop = 1) =>
    ok(admin.rpc("apply_shopee_order", { p_shop: shop, p_order: sn, p_ordered_at: at.toISOString(), p_site: A, p_lines: lines }));
  const cancel = (sn: string) => ok(admin.rpc("cancel_shopee_order", { p_shop: 1, p_order: sn }));
  beforeAll(() => sql.query("update shops set sync_started_at=$1", [start]));
  afterAll(() => sql.query("update shops set sync_started_at=null"));
  const stocked = async () => { const i = await newItem(); await ok(move(owner, "in", i, null, A, 20)); return i; };

  it("同一張訂單同時送來 10 次，只扣一次；別的賣場同號碼另外算", async () => {
    const i = await stocked(), sn = uid();
    const r = await Promise.all(Array.from({ length: 10 }, () => apply(sn, [{ item_id: i, qty: 2 }, { item_id: i, qty: 1 }])));
    expect(r.filter((x) => x === "applied")).toHaveLength(1);
    expect(await qty(i, A)).toBe(17);
    await apply(sn, [{ item_id: i, qty: 1 }], new Date(), 2);
    expect(await qty(i, A)).toBe(16);
  });
  it("取消加回來，重複取消不多加，取消後不會再扣", async () => {
    const i = await stocked(), sn = uid();
    await apply(sn, [{ item_id: i, qty: 5 }]);
    await Promise.all([cancel(sn), cancel(sn)]);
    expect(await qty(i, A)).toBe(20);
    expect(await apply(sn, [{ item_id: i, qty: 5 }])).toBe("duplicate");
    expect(await qty(i, A)).toBe(20);
  });
  it("取消通知先到，成立通知後到，也不扣", async () => {
    const i = await stocked(), sn = uid();
    await cancel(sn);
    await apply(sn, [{ item_id: i, qty: 5 }]);
    expect(await qty(i, A)).toBe(20);
  });
  it("開始同步前成立的舊訂單不扣，取消也不加", async () => {
    const i = await stocked(), sn = uid();
    expect(await apply(sn, [{ item_id: i, qty: 5 }], new Date(start.getTime() - 1000))).toBe("skipped");
    await cancel(sn);
    expect(await qty(i, A)).toBe(20);
  });
});

describe("匯入賣場檔案", () => {
  const row = (o: object) => ({ row_key: uid(), name: "列" + uid(), sku: "", stock: 1, price: 50, item_id: null, create: false, issue: "對不到商品", ...o });
  it("新增、補空白、沒再出現的算沒上架、自己配對", async () => {
    const i = await newItem();
    const a = row({ item_id: i, sku: "K" + uid() }), b = row({ create: true, issue: "" }), c = row({});
    expect(await ok(owner.rpc("import_listings", { p_shop: 2, p_rows: [a, b, c] }))).toEqual({ added: 1 });
    let s = (await ok(owner.rpc("app_state"))) as State;
    expect(s.items.find((x) => x.id === i)).toMatchObject({ price: 50, sku: a.sku });
    const lc = s.listings.find((l) => l.row_key === c.row_key)!;
    expect(lc.item_id).toBeNull();
    const j = await newItem();
    await ok(owner.rpc("match_listing", { p_listing: lc.id, p_item: j }));
    expect((await owner.rpc("match_listing", { p_listing: lc.id, p_item: i })).error?.code).toBe("23505");
    await ok(owner.rpc("import_listings", { p_shop: 2, p_rows: [{ ...c, item_id: j }] }));
    s = (await ok(owner.rpc("app_state"))) as State;
    expect(s.listings.filter((l) => l.shop_id === 2).map((l) => l.row_key)).toEqual([c.row_key]);
  });
  it("自動編 SKU 不撞號", async () => {
    const ids = await Promise.all([newItem(), newItem(), newItem()]);
    await Promise.all(ids.map((p_item) => ok(owner.rpc("assign_skus", { p_item }))));
    const l = await ok(owner.from("items").select("sku").in("id", ids));
    expect(new Set(l.map((x) => x.sku)).size).toBe(3);
    expect(l[0].sku).toMatch(/^SS-\d{4}/);
  });
});
