// 計算規則。所有金額都是新台幣元。
import type { Discounts, Settings } from "./types";

export type Rule = { fee: number; ship: number; target: number }; // 0.20, 160, 0.20

export function profit(price: number, cost: number, grams: number, r: Rule) {
  const fee = price * r.fee; // 蝦皮抽成
  const ship = (grams / 1000) * r.ship; // 運費
  const net = price - fee - ship - cost; // 每件淨利
  return { fee, ship, net, margin: net / price }; // 淨利率 = 淨利 ÷ 賣價
}

/** 建議售價；target 傳 0 就是不賠的最低價 */
export function suggestedPrice(cost: number, grams: number, r: Rule, target = r.target) {
  const left = 1 - r.fee - target;
  if (left <= 0) return null;
  return Math.ceil((cost + (grams / 1000) * r.ship) / left - 1e-9);
}

export const toRule = (s: Settings): Rule => ({ fee: s.fee_pct / 100, ship: s.ship_per_kg, target: s.target_pct / 100 });

type Filled = { cost: number | null; grams: number | null };

/** 成本、重量或賣價沒填就回傳 null，不當成 0 */
export function profitOf(i: Filled, price: number | null, r: Rule | null) {
  if (!r || i.cost == null || i.grams == null || price == null || !(price > 0)) return null;
  return profit(price, i.cost, i.grams, r);
}
export function suggestedOf(i: Filled, r: Rule | null, target?: number) {
  return !r || i.cost == null || i.grams == null ? null : suggestedPrice(i.cost, i.grams, r, target);
}

/** 從 today 到 expiry 還有幾天，負數就是已過期。兩個都是 YYYY-MM-DD */
export const daysTo = (expiry: string, today: string) => Math.round((Date.parse(expiry) - Date.parse(today)) / 864e5);
export const isExpired = (expiry: string | null, today: string) => expiry != null && daysTo(expiry, today) < 0;

export type Clearance = { discount: number; days: number | null; why: string };

/** 這一批要打幾折（7 = 7 折）；不用出清回傳 null；已過期的折數是 0 */
export function clearanceOf(expiry: string | null, flagged: boolean, today: string, d: Discounts): Clearance | null {
  if (expiry == null) return flagged ? { discount: d.disc_none, days: null, why: "沒有效期" } : null;
  const days = daysTo(expiry, today);
  if (days < 0) return { discount: 0, days, why: `已過期 ${-days} 天` };
  const discount = days <= 30 ? d.disc_30 : days <= 90 ? d.disc_90 : days <= 180 ? d.disc_180 : flagged ? d.disc_none : null;
  return discount == null ? null : { discount, days, why: `剩 ${days} 天到期` };
}
export const discounted = (price: number, discount: number) => Math.round((price * discount) / 10);
