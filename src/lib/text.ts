export const norm = (s: unknown) => String(s ?? "").normalize("NFKC").toLowerCase().trim();
export const parseInt0 = (s: unknown) => {
  const t = String(s ?? "").normalize("NFKC").replace(/,/g, "").trim();
  return /^\d{1,6}$/.test(t) ? +t : null;
};
export const parseDec = (s: unknown) => {
  const t = String(s ?? "").normalize("NFKC").replace(/,/g, "").trim();
  return /^\d{1,8}(\.\d{1,3})?$/.test(t) ? +t : null;
};
export const pct = (x: number) => Math.round(x * 1000) / 10 + "%";
export const yen = (x: number) => (Math.round(x) < 0 ? "−" : "") + Math.abs(Math.round(x)).toLocaleString("en-US") + " 元";
export const ymd = (d: string | null) => (d ? d.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1/$2/$3") : "沒有效期");
export const md = (t: string) =>
  new Date(t).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" });
export const mdhm = (t: string) =>
  new Date(t).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
