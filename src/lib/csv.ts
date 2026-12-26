export type Cell = string | number | boolean | null | undefined;

/** 文字開頭是 = + - @ 時加上單引號，避免 Excel 當成公式執行 */
const cell = (v: Cell) => {
  let t = String(v ?? "");
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(t) && !/^-[\d.]+%?$/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
};
export const toCsv = (rows: Cell[][]) => "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n");

export function parseCsv(input: string): string[][] {
  const s = input.replace(/^\ufeff/, "");
  const rows: string[][] = [];
  let row: string[] = [], v = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c !== '"') v += c;
      else if (s[i + 1] === '"') { v += '"'; i++; }
      else q = false;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(v); v = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(v); rows.push(row); row = []; v = "";
    } else v += c;
  }
  if (v || row.length) { row.push(v); rows.push(row); }
  return rows;
}
