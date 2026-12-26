export type Site = { id: string; name: string; kind: "warehouse" | "consignment"; archived: boolean };
export type Item = {
  id: string; name: string; sku: string | null; photo_path: string | null;
  grams: number | null; price: number | null; clearance_price: number | null;
  low_stock: number; clearance: boolean; archived: boolean;
  /** 看不到成本的人，這裡一定是 null（資料庫擋的） */
  cost: number | null;
  /** 資料庫算好的建議售價；資料沒填完是 null */
  suggested: number | null;
};
export type Batch = { id: string; item_id: string; expiry: string | null };
export type Stock = {
  site_id: string; item_id: string; batch_id: string; qty: number; counted: boolean; counted_at: string | null;
};
export type Shop = { id: number; name: string; last_import_at: string | null };
export type Listing = {
  id: string; shop_id: number; row_key: string; shopee_item_id: string; shopee_model_id: string;
  name: string; sku: string; stock: number; price: number | null; item_id: string | null;
  issue: string; ignored: boolean;
};
export type Discounts = { disc_30: number; disc_90: number; disc_180: number; disc_none: number };
export type Settings = Discounts & {
  fee_pct: number; ship_per_kg: number; target_pct: number; sku_prefix: string; helper_sees_cost: boolean;
};
export type State = {
  me: { user_id: string; name: string; role: "owner" | "helper" };
  today: string; sees_cost: boolean; settings: Settings | null; discounts: Discounts;
  sites: Site[]; items: Item[]; batches: Batch[]; stock: Stock[]; shops: Shop[]; listings: Listing[];
};
export type MoveType = "in" | "out" | "move" | "count";
export type Move = {
  id: string; type: MoveType; item_id: string; batch_id: string; from_site: string | null; to_site: string | null;
  qty: number; counted: number | null; note: string; actor: string | null; actor_name: string;
  created_at: string; voided: boolean; shopee_order_sn: string | null;
};
