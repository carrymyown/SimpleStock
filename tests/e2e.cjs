// 手機尺寸走一遍主要流程。前提：剛執行過 npm run db:reset，而且網站開在 3000 埠
const { chromium } = require("playwright");
const { createClient } = require("@supabase/supabase-js");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const keys = require("./local-keys.cjs")();
const OUT = process.env.SHOTS || "test-results";
const BASE = "http://localhost:3000";
const admin = createClient(keys.API_URL, keys.SECRET_KEY, { auth: { persistSession: false } });
const day = (n) => new Date(Date.now() + 8 * 36e5 + n * 864e5).toISOString().slice(0, 10);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { error } = await admin.auth.admin.createUser({ email: "boss@test.local", password: "boss-pass-1", email_confirm: true });
  if (error) throw error;
  const browser = await chromium.launch();
  const phone = async () => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "zh-TW", timezoneId: "Asia/Taipei", colorScheme: "light", acceptDownloads: true });
    const p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => { console.error("頁面錯誤", e); process.exitCode = 1; });
    p.on("console", (m) => m.type() === "error" && !/400|403|404|422/.test(m.text()) && console.error("console:", m.text()));
    return p;
  };
  const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });
  const tab = (p, t) => p.getByRole("tab", { name: t, exact: true }).click();
  const toast = (p, t) => p.locator(".toast", { hasText: t }).waitFor();
  const step = (t) => console.log("✓", t);

  const p = await phone();
  await p.goto(BASE);
  await p.waitForURL("**/login");
  await p.getByLabel("Email").fill("boss@test.local");
  await p.getByLabel("密碼").fill("wrong-pass");
  await p.getByRole("button", { name: "登入" }).click();
  await p.getByText("Email 或密碼不對").waitFor();
  await p.getByLabel("密碼").fill("boss-pass-1");
  await p.getByRole("button", { name: "登入" }).click();
  await p.getByText("三步就能開始看庫存").waitFor();
  step("沒登入會到登入頁；第一個帳號是老闆");

  await tab(p, "設定");
  await p.getByLabel("新據點名稱").fill("小美選物寄售");
  await p.getByLabel("類型").selectOption("consignment");
  await p.getByRole("button", { name: "加入據點" }).click();
  await toast(p, "已加入 小美選物寄售");
  await p.getByLabel("新商品，一行一個").fill("保濕乳液\n防曬噴霧\nB5 精華\n保濕乳液");
  await p.getByRole("button", { name: "加入商品" }).click();
  await toast(p, "已加入 3 種");
  await p.getByRole("button", { name: "幫沒有 SKU" }).click();
  await toast(p, "已編好 3 個");
  for (const [name, cost, g, price] of [["保濕乳液", 300, 500, 634], ["防曬噴霧", 200, 150, 390]]) {
    await p.locator(".e", { hasText: name }).getByRole("button", { name: "編輯" }).click();
    const d = p.getByRole("dialog");
    await d.getByLabel("預估成本").fill(String(cost));
    await d.getByLabel("重量").fill(String(g));
    if (name === "保濕乳液") {
      await d.getByText("634 元").waitFor();
      await d.getByText("475 元").waitFor();
      await d.getByRole("button", { name: "用建議售價" }).click();
      const jpg = Buffer.from(await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 1200; c.height = 800; const g = c.getContext("2d"); g.fillStyle = "#d8a27a"; g.fillRect(0, 0, 1200, 800); return c.toDataURL("image/png").split(",")[1]; }), "base64");
      await d.getByLabel("換照片").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: jpg });
      await toast(p, "照片已更新");
      await d.locator(".ph img").waitFor();
      await shot(p, "dialog");
    } else await d.getByLabel("賣價").fill(String(price));
    await d.getByRole("button", { name: "儲存" }).click();
    await toast(p, "已更新");
    await d.waitFor({ state: "hidden" });
  }
  step("據點、商品、SKU、照片、建議售價 634／不賠 475");

  await p.getByLabel("小幫手名字").fill("阿玲");
  await p.getByLabel("小幫手 Email").fill("ling@test.local");
  await p.getByRole("button", { name: "產生邀請連結" }).click();
  const url = await p.getByLabel("邀請連結").inputValue();
  const h = await phone();
  await h.goto(url);
  await h.getByLabel("密碼（至少").fill("helper-pass-1");
  await h.getByLabel("再輸入一次").fill("helper-pass-1");
  await h.getByRole("button", { name: "設定密碼並登入" }).click();
  await h.getByText("4 個據點，3 種商品").waitFor();
  const again = await phone();
  await again.goto(url);
  await again.getByLabel("密碼（至少").fill("helper-pass-2");
  await again.getByLabel("再輸入一次").fill("helper-pass-2");
  await again.getByRole("button", { name: "設定密碼並登入" }).click();
  await again.getByText("已經用過或過期").waitFor();
  step("邀請小幫手，連結只能用一次");

  await tab(h, "登記");
  await h.getByRole("button", { name: "進貨" }).click();
  await h.locator("form").getByLabel("商品").selectOption({ label: "保濕乳液" });
  await h.getByLabel("進到哪裡").selectOption({ label: "主倉庫 A" });
  for (const [n, e] of [["10", day(20)], ["5", day(300)], ["2", day(-3)]]) {
    await h.getByLabel("數量").fill(n);
    await h.getByLabel("效期（沒有就留白）").fill(e);
    await h.getByRole("button", { name: "儲存", exact: true }).click();
    await toast(h, `已登記進貨 保濕乳液 ${n} 件`);
  }
  await h.getByRole("button", { name: "賣出" }).click();
  await h.getByLabel("在哪裡賣出").selectOption({ label: "主倉庫 A" });
  await h.getByLabel("數量").fill("4");
  await h.getByText("帳上有 15 件，登記後剩 11 件（另有 2 件已過期，不算在內）").waitFor();
  await shot(h, "add");
  await h.getByRole("button", { name: "儲存", exact: true }).click();
  await toast(h, "已登記賣出");
  step("小幫手登記進貨、賣出（先扣快到期）");

  await tab(h, "盤點");
  await h.getByLabel("盤哪一個點").selectOption({ label: "主倉庫 A" });
  await h.locator(".c", { hasText: day(20).replace(/-0?/g, "/") }).getByRole("textbox").fill("5");
  await h.getByText("差 -1").waitFor();
  await h.locator(".c", { hasText: "防曬噴霧" }).getByRole("textbox").fill("7");
  await shot(h, "count");
  await h.reload();
  await tab(h, "盤點");
  assert.equal(await h.locator(".c", { hasText: "防曬噴霧" }).getByRole("textbox").inputValue(), "7");
  await h.getByRole("button", { name: "儲存盤點" }).click();
  await toast(h, "已儲存 主倉庫 A 2 種商品");
  await h.getByLabel("盤哪一個點").selectOption({ label: "小美選物寄售" });
  await h.getByText("請對方用 LINE 回報").click();
  await h.getByLabel("貼上對方的回覆").fill("【小美選物寄售】盤點\nB5 精華：4\n防曬噴霧：2 瓶\n謝謝");
  await h.getByRole("button", { name: "帶入數量" }).click();
  await h.getByText("帶入 2 種。這 1 行看不懂").waitFor();
  await h.getByRole("button", { name: "儲存盤點" }).click();
  await toast(h, "已儲存 小美選物寄售 2 種商品");
  step("盤點、差額、重開頁面草稿還在、LINE 回覆帶入");

  await tab(h, "庫存");
  const text = await h.locator("main").innerText();
  assert(text.includes("建議售價 634 元") && !text.includes("淨利"));
  await shot(h, "stock-helper");
  await tab(h, "出清");
  assert(!/賠|賺/.test(await h.locator("main").innerText()));
  await tab(h, "設定");
  assert.equal(await h.getByText("計算規則").count(), 0);
  step("小幫手畫面沒有成本和淨利");

  await p.reload();
  await p.locator("small", { hasText: "淨利率" }).first().waitFor();
  await shot(p, "stock-owner");
  await tab(p, "出清");
  await p.getByText("每件賠 126 元，不賠最低賣 475 元").waitFor();
  p.once("dialog", (d) => d.dismiss());
  await p.getByRole("button", { name: "賣場改賣 317 元" }).click();
  assert.equal(await p.getByText("現在賣場用出清價").count(), 0);
  p.once("dialog", (d) => d.accept());
  await p.getByRole("button", { name: "賣場改賣 317 元" }).click();
  await p.getByText("現在賣場用出清價").waitFor();
  await shot(p, "clear");
  step("出清：賠多少、不賠最低價、按確認才改價");

  const skus = (await admin.from("items").select("name, sku")).data;
  const sku = (n) => skus.find((i) => i.name === n).sku;
  const xlsx = execFileSync("python3", ["-c", `import sys,io,json,openpyxl
w=openpyxl.Workbook();s=w.active
for r in json.loads(sys.argv[1]): s.append(r)
b=io.BytesIO();w.save(b);sys.stdout.buffer.write(b.getvalue())`, JSON.stringify([
    ["商品ID", "商品名稱", "規格ID", "規格名稱", "主商品貨號", "商品選項貨號", "價格", "庫存"],
    ["1", "乳液特價", "11", "", "", sku("保濕乳液"), "634", "9"],
    ["2", "B5 精華", "21", "", "", sku("B5 精華"), "500", "3"],
    ["3", "神祕商品", "31", "紅", "", "", "99", "1"]])]);
  await tab(p, "蝦皮");
  await p.getByLabel("匯出的檔案").setInputFiles({ name: "a.xlsx", mimeType: "application/octet-stream", buffer: xlsx });
  await p.getByText("讀到 3 個規格：對到 2 個，新增 0 個，要你自己配 1 個").waitFor();
  await p.getByRole("button", { name: "匯入", exact: true }).click();
  await toast(p, "匯入完成");
  await p.getByText("9 件，要改成 10；賣 634 元，要改成 317 元").waitFor();
  await p.getByText("要你自己配對（1）").waitFor();
  const b5 = await p.locator(".r", { hasText: "B5 精華" }).innerText();
  assert(b5.includes("還沒盤點") && !b5.includes("要改成 0"));
  assert((await p.locator(".r", { hasText: "防曬噴霧" }).innerText()).includes("沒上架"));
  await shot(p, "shop");
  let [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "下載蝦皮更新表" }).click()]);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  assert(csv.includes(`"${sku("保濕乳液")}","保濕乳液","10","317"`) && !csv.includes("B5"));
  step("匯入比對、還沒盤點不改成 0、沒上架、更新表");

  await tab(p, "紀錄");
  await p.locator(".e", { hasText: "賣出 保濕乳液" }).getByRole("button", { name: "作廢" }).click();
  await toast(p, "這筆之後盤點過");
  await shot(p, "log");
  await tab(p, "設定");
  [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "下載全部資料" }).click()]);
  const names = execFileSync("python3", ["-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(' '.join(f'{n}:{len(z.read(n).splitlines())}' for n in z.namelist()))", await dl.path()]).toString();
  assert(names.includes("item_costs.csv:3") && names.includes("moves.csv:9"), names);
  await shot(p, "settings");
  step("作廢提醒、全部資料匯出 " + names.trim());

  await p.getByLabel("讓小幫手看到成本").check();
  await toast(p, "看得到成本");
  await h.reload();
  await h.locator("small", { hasText: "淨利率" }).first().waitFor();
  await p.locator(".e", { hasText: "阿玲" }).getByRole("button", { name: "停用" }).click();
  await p.getByText("已停用").waitFor();
  await h.reload();
  await h.getByText("這個帳號沒有使用權限").waitFor();
  step("成本開關、停用小幫手");
  for (const w of [320, 390]) {
    await p.setViewportSize({ width: w, height: 800 });
    for (const t of ["庫存", "登記", "盤點", "蝦皮", "出清", "紀錄", "設定"]) {
      await tab(p, t);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(over <= 0, `${w}px ${t} 超出 ${over}px`);
    }
  }
  step("320 和 390 寬都不會左右捲動");
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
