# 代購庫存

倉庫和寄售點的庫存、進出貨、盤點、出清，以及蝦皮兩個賣場的數量比對。
Next.js + TypeScript + Supabase，部署在 Vercel。

## 重要規則

- 庫存只由 `moves` 加總（`stock` view），沒有可以直接改的數字。登記錯了用作廢。
- `moves` 只能透過資料庫函式 `record_move`、`record_count`、`set_voided` 寫入。函式會先鎖住商品，所以同時登記不會互相蓋掉。
- 成本只在 `item_costs`，由 RLS 擋。小幫手只拿得到資料庫算好的建議售價。
- 第一個在 Supabase 建立的帳號自動成為老闆；其他人只能由老闆在「設定」邀請。
- 出清價存在 `items.clearance_price`，老闆按確認才會有值；原價不會被改掉。

## 檔案

| 位置 | 內容 |
|---|---|
| `supabase/migrations/` | 資料表、權限、函式 |
| `src/lib/rules.ts` | 淨利、建議售價、出清折數 |
| `src/lib/stock.ts` | 賣場該顯示的數量、出清清單、LINE 盤點回覆 |
| `src/lib/shopee.ts` | 蝦皮匯出檔的欄位和商品比對 |
| `src/components/` | 七個分頁 |

## 在電腦上執行

需要 Docker。

```sh
npm install
npm run db:start                # 本機 Supabase
cp .env.example .env.local      # 填入 db:start 顯示的網址和金鑰
npm run dev
```

測試（都只連本機）：

```sh
npm test                        # 規則、權限、同時登記、訂單不重複扣
npm run db:reset && npm run build && npm start   # 另開一個視窗執行下一行
npm run test:e2e                # 手機尺寸走一遍流程，需要 playwright 和 python3 的 openpyxl
```
