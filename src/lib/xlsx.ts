// 只讀儲存格文字的小型 Excel 讀取器（不執行公式、不碰格式）
import { unzipSync, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false,
  trimValues: false, isArray: (n) => ["si", "r", "row", "c", "sheet", "Relationship"].includes(n),
  processEntities: false,
});
/* eslint-disable @typescript-eslint/no-explicit-any */
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (m, h, d, n) => {
    const code = h ? parseInt(h, 16) : +d;
    return n ? NAMED[n.toLowerCase()] : code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
const text = (t: any): string => decode(t == null ? "" : typeof t === "object" ? String(t["#text"] ?? "") : String(t));
const rich = (x: any): string => (x == null ? "" : Array.isArray(x.r) ? x.r.map((r: any) => text(r.t)).join("") : text(x.t));
const col = (ref: string) => [...ref.replace(/\d+$/, "")].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;

export function readXlsx(bytes: Uint8Array): { name: string; rows: string[][] }[] {
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!/\.(xml|rels)$/.test(f.name)) return false;
      if ((total += f.originalSize) > 200e6) throw new Error("檔案太大");
      return true;
    },
  });
  const xml = (p: string) => (files[p] ? parser.parse(strFromU8(files[p])) : null);
  const book = xml("xl/workbook.xml");
  const rels = xml("xl/_rels/workbook.xml.rels");
  if (!book || !rels) throw new Error("不是 Excel 檔");
  const shared: string[] = (xml("xl/sharedStrings.xml")?.sst?.si ?? []).map(rich);
  const target = new Map<string, string>(rels.Relationships.Relationship.map((r: any) => [r["@Id"], r["@Target"]]));
  return book.workbook.sheets.sheet.map((s: any) => {
    const t = target.get(s["@id"]) ?? "";
    const sheet = xml(t.startsWith("/") ? t.slice(1) : "xl/" + t);
    const rows: string[][] = [];
    let next = 0;
    for (const r of sheet?.worksheet?.sheetData?.row ?? []) {
      const at = r["@r"] ? +r["@r"] - 1 : next;
      next = at + 1;
      const out: string[] = [];
      for (const c of r.c ?? []) {
        const i = c["@r"] ? col(c["@r"]) : out.length;
        const v = text(c.v);
        out[i] = c["@t"] === "s" ? (shared[+v] ?? "") : c["@t"] === "inlineStr" ? rich(c.is) : v;
      }
      rows[at] = Array.from(out, (v) => v ?? "");
    }
    return { name: decode(s["@name"]), rows: Array.from(rows, (r) => r ?? []) };
  });
}
