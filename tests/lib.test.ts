import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/csv";
import { clearanceOf, discounted, profit, profitOf, suggestedOf, suggestedPrice, type Rule } from "@/lib/rules";
import { findHeader, matchRows, readFileRows } from "@/lib/shopee";
import { indexStock, parseCountReply } from "@/lib/stock";
import { norm } from "@/lib/text";
import type { Item, Listing, State } from "@/lib/types";
import { readXlsx } from "@/lib/xlsx";

const R: Rule = { fee: 0.2, ship: 160, target: 0.2 };
const D = { disc_30: 5, disc_90: 7, disc_180: 8.5, disc_none: 9 };
const T = "2026-12-26";
const plus = (n: number) => new Date(Date.parse(T) + n * 864e5).toISOString().slice(0, 10);

describe("計算規則", () => {
  it("驗算：成本 300、500 公克 → 運費 80、建議 634、不賠 475", () => {
    expect(profit(634, 300, 500, R).ship).toBe(80);
    expect(suggestedPrice(300, 500, R)).toBe(634);
    expect(suggestedPrice(300, 500, R, 0)).toBe(475);
    expect(profit(475, 300, 500, R).net).toBeCloseTo(0);
    expect(profit(634, 300, 500, R).margin).toBeGreaterThanOrEqual(0.2);
    expect(profit(633, 300, 500, R).margin).toBeLessThan(0.2);
  });
  it("抽成加目標到 100% 就算不出來", () => expect(suggestedPrice(300, 500, { ...R, target: 0.8 })).toBeNull());
  it("沒填完不當成 0", () => {
    expect(profitOf({ cost: null, grams: 500 }, 634, R)).toBeNull();
    expect(profitOf({ cost: 300, grams: null }, 634, R)).toBeNull();
    expect(profitOf({ cost: 300, grams: 500 }, null, R)).toBeNull();
    expect(suggestedOf({ cost: null, grams: 500 }, R)).toBeNull();
    expect(suggestedOf({ cost: 0, grams: 500 }, R)).toBe(134); // 真的填 0 才是 0
  });
});

describe("出清折數", () => {
  it.each([[-1, 0], [0, 5], [30, 5], [31, 7], [90, 7], [91, 8.5], [180, 8.5]])("剩 %i 天 → %s 折", (n, z) =>
    expect(clearanceOf(plus(n), false, T, D)?.discount).toBe(z));
  it("181 天以上不列；沒效期要有勾才 9 折", () => {
    expect(clearanceOf(plus(181), false, T, D)).toBeNull();
    expect(clearanceOf(null, false, T, D)).toBeNull();
    expect(clearanceOf(null, true, T, D)?.discount).toBe(9);
  });
  it("打折後會賠多少", () => {
    const p = discounted(634, 5);
    expect(p).toBe(317);
    expect(Math.round(profit(p, 300, 500, R).net)).toBe(-126);
  });
});

const item = (id: string, o: Partial<Item> = {}): Item => ({
  id, name: id, sku: null, photo_path: null, grams: null, price: 100, clearance_price: null, low_stock: 3,
  clearance: false, archived: false, cost: null, suggested: null, ...o,
});
function state(stock: [string, string, string | null, number, boolean][], items: Item[]): State {
  return {
    me: { user_id: "u", name: "x", role: "owner" }, today: T, sees_cost: true, settings: null, discounts: D,
    sites: [
      { id: "A", name: "A", kind: "warehouse", archived: false }, { id: "B", name: "B", kind: "warehouse", archived: false },
      { id: "C", name: "寄售", kind: "consignment", archived: false },
    ],
    items, shops: [], listings: [],
    batches: stock.map(([, i, e]) => ({ id: i + e, item_id: i, expiry: e })),
    stock: stock.map(([s, i, e, qty, counted]) => ({ site_id: s, item_id: i, batch_id: i + e, qty, counted, counted_at: null })),
  };
}

describe("賣場該顯示的數量", () => {
  it("倉庫合計，不含寄售點和過期的", () => {
    const x = indexStock(state([["A", "i", null, 5, true], ["B", "i", plus(10), 3, false], ["B", "i", plus(-1), 4, false], ["C", "i", null, 9, true]], [item("i")]));
    expect(x.shopQty("i")).toBe(8);
    expect(x.expiredInWarehouse("i")).toBe(4);
  });
  it("還沒盤點過是 null，不是 0；只盤過寄售點也不算", () => {
    const x = indexStock(state([["A", "i", null, 5, false], ["C", "i", null, 9, true]], [item("i"), item("j")]));
    expect(x.shopQty("i")).toBeNull();
    expect(x.shopQty("j")).toBeNull();
  });
  it("全部過期 → 0；帳上負數 → 0", () => {
    const x = indexStock(state([["A", "i", plus(-1), 5, true], ["A", "j", null, -2, true]], [item("i"), item("j")]));
    expect(x.shopQty("i")).toBe(0);
    expect(x.shopQty("j")).toBe(0);
  });
  it("出清清單每批分開，用原價打折", () => {
    const l = indexStock(state([["A", "i", plus(20), 2, true], ["C", "i", plus(20), 1, true], ["A", "i", plus(400), 9, true]], [item("i", { clearance_price: 70 })])).clearance();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ qty: 3, price: 50 });
  });
});

describe("LINE 盤點回覆", () => {
  const lines = [{ key: "a", label: "乳液" }, { key: "b", label: "乳液 大" }, { key: "c", label: "乳液（效期 2027/1/31）" }, { key: "d", label: "B5 精華" }];
  it("長的品名先對；品名和效期裡的數字不會當成數量", () => {
    const r = parseCountReply("【寄售】盤點\n乳液：3\n乳液 大: 5件\n乳液（效期 2027/1/31）：12\nB5 精華：７\n謝謝\n乳液（效期 2028/1/31）：4", lines, norm);
    expect(r.out).toEqual({ a: "3", b: "5", c: "12", d: "7" });
    expect(r.miss).toEqual(["謝謝", "乳液（效期 2028/1/31）：4"]);
  });
});

describe("蝦皮檔案", () => {
  const sheet = [
    ["銷售資訊"], [],
    ["商品ID", "商品名稱", "規格ID", "規格名稱", "主商品貨號", "商品選項貨號", "價格", "庫存"],
    ["100", "乳液", "1", "大", "P1", "S-1", "500", "3"],
    ["100", "乳液", "2", "小", "P1", "S-2", "1,300", "0"],
    ["101", "面膜", "", "", "P2", "", "99", "8"],
    ["", "請勿修改", "", "", "", "", "", ""],
  ];
  const h = findHeader(sheet);
  const { rows, skipped } = readFileRows(sheet, h.row, h.map);
  it("認得標題列和每一欄", () => {
    expect(h.row).toBe(2);
    expect(h.map).toEqual({ itemId: 0, name: 1, modelId: 2, spec: 3, parentSku: 4, sku: 5, price: 6, stock: 7 });
    expect(rows.map((r) => [r.name, r.sku, r.stock, r.price])).toEqual([["乳液 大", "S-1", 3, 500], ["乳液 小", "S-2", 0, 1300], ["面膜", "P2", 8, 99]]);
    expect(skipped).toBe(1);
  });
  const ids = (l: ReturnType<typeof matchRows>) => l.map((r) => r.item_id);
  it("先 SKU，再名稱加規格", () => {
    const l = matchRows(rows, [item("x", { sku: "s-1", name: "別的名字" }), item("y", { name: "面膜" })], [], false);
    expect(ids(l)).toEqual(["x", null, "y"]);
    expect(l[1].issue).toBe("對不到商品");
  });
  it("貨號重複的都不配，也不會自動新增", () => {
    const dup = rows.map((r) => ({ ...r, sku: "SAME" }));
    const l = matchRows(dup, [item("x", { sku: "SAME" })], [], true);
    expect(ids(l)).toEqual([null, null, null]);
    expect(l.every((r) => r.issue === "貨號重複" && !r.create)).toBe(true);
  });
  it("名稱一樣但貨號不同、兩列對到同一個商品，都不猜", () => {
    expect(matchRows(rows.slice(2), [item("y", { name: "面膜", sku: "別的" })], [], true)[0]).toMatchObject({ item_id: null, create: false });
    expect(ids(matchRows(rows.slice(0, 2), [item("x", { sku: "S-1", name: "乳液 小" })], [], false))).toEqual(["x", null]);
  });
  it("老闆自己配過的，下次匯入沿用", () => {
    const prev = [{ ...rows[1], id: "l", shop_id: 1, item_id: "z", issue: "", ignored: false } as Listing];
    expect(ids(matchRows(rows, [item("z")], prev, false))[1]).toBe("z");
  });
  it("讀得出 Excel（跟 openpyxl 寫的一樣）", () => {
    const py = `import sys,io,openpyxl
w=openpyxl.Workbook();s=w.active;s.title="說明";s.append(["x"])
s=w.create_sheet("銷售資訊");s.append(["商品名稱",None,"庫存"]);s.append(["乳液 & <大>",None,12]);s["A5"]="後面";s["C5"]=1.5
b=io.BytesIO();w.save(b);sys.stdout.buffer.write(b.getvalue())`;
    const sheets = readXlsx(new Uint8Array(execFileSync("python3", ["-c", py])));
    expect(sheets.map((s) => s.name)).toEqual(["說明", "銷售資訊"]);
    expect(sheets[1].rows).toEqual([["商品名稱", "", "庫存"], ["乳液 & <大>", "", "12"], [], [], ["後面", "", "1.5"]]);
  });
});

it("CSV 來回一致，公式開頭會加單引號", () => {
  expect(parseCsv(toCsv([["a,b", 'x"y'], ["行1\n行2", -3]]))).toEqual([["a,b", 'x"y'], ["行1\n行2", "-3"]]);
  expect(toCsv([["=1+1"]])).toContain("'=1+1");
});
