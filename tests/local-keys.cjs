// 向本機 Supabase 讀取測試用的金鑰，程式碼裡不放任何金鑰
const { execFileSync } = require("node:child_process");
module.exports = () => {
  const out = execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const k = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(k.API_URL)) throw new Error("測試只能連本機");
  return k;
};
