-- 代購庫存：資料表、權限（RLS）、登記用的函式
-- 原則：庫存只由 moves 加總；成本只在 item_costs；moves 只能透過函式寫入。

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create function private.norm(t text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$ select lower(btrim(normalize(t, NFKC))) $$;

create function private.today() returns date
language sql stable set search_path = ''
as $$ select (now() at time zone 'Asia/Taipei')::date $$;

------------------------------------------------------------ 資料表

create table public.profiles (
  user_id uuid primary key references auth.users on delete restrict,
  name text not null check (btrim(name) <> ''),
  role text not null default 'helper' check (role in ('owner', 'helper')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.settings (
  id boolean primary key default true check (id),
  fee_pct numeric not null default 20 check (fee_pct >= 0 and fee_pct < 100),
  ship_per_kg numeric not null default 160 check (ship_per_kg >= 0),
  target_pct numeric not null default 20 check (target_pct >= 0 and target_pct < 100),
  sku_prefix text not null default 'SS' check (btrim(sku_prefix) <> ''),
  disc_30 numeric not null default 5 check (disc_30 between 0 and 10),
  disc_90 numeric not null default 7 check (disc_90 between 0 and 10),
  disc_180 numeric not null default 8.5 check (disc_180 between 0 and 10),
  disc_none numeric not null default 9 check (disc_none between 0 and 10),
  helper_sees_cost boolean not null default false
);
insert into public.settings default values;

create table public.sites (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  kind text not null default 'warehouse' check (kind in ('warehouse', 'consignment')),
  archived boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create unique index sites_name_key on public.sites (private.norm(name));
insert into public.sites (name) values ('主倉庫 A'), ('主倉庫 B'), ('主倉庫 C');

create table public.items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  sku text check (btrim(sku) <> ''),
  photo_path text,
  grams numeric check (grams >= 0),
  price numeric check (price > 0),
  clearance_price numeric check (clearance_price > 0),
  low_stock integer not null default 3 check (low_stock >= 0),
  clearance boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create unique index items_name_key on public.items (private.norm(name));
create unique index items_sku_key on public.items (private.norm(sku));
comment on column public.items.clearance_price is '老闆按確認後才會有的出清價；原價 price 不動，折數永遠從原價算';

create table public.item_costs (
  item_id uuid primary key references public.items on delete restrict,
  cost numeric check (cost >= 0)
);

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items on delete restrict,
  expiry date,
  unique nulls not distinct (item_id, expiry),
  unique (id, item_id)
);

create table public.shops (
  id smallint primary key,
  name text not null check (btrim(name) <> ''),
  last_import_at timestamptz,
  sync_started_at timestamptz
);
insert into public.shops (id, name) values (1, '蝦皮賣場 1'), (2, '蝦皮賣場 2');

create table public.moves (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('in', 'out', 'move', 'count')),
  item_id uuid not null references public.items on delete restrict,
  batch_id uuid not null,
  from_site uuid references public.sites on delete restrict,
  to_site uuid references public.sites on delete restrict,
  qty integer not null,
  counted integer check (counted >= 0),
  note text not null default '' check (length(note) <= 200),
  actor uuid references public.profiles on delete restrict,
  actor_name text not null,
  created_at timestamptz not null default clock_timestamp(),
  voided boolean not null default false,
  voided_by uuid references public.profiles on delete restrict,
  voided_at timestamptz,
  shop_id smallint references public.shops on delete restrict,
  shopee_order_sn text,
  request_id uuid not null,
  foreign key (batch_id, item_id) references public.batches (id, item_id) on delete restrict,
  check (type = 'count' or qty > 0),
  check ((type = 'count') = (counted is not null)),
  check (case type
    when 'in' then from_site is null and to_site is not null
    when 'count' then from_site is null and to_site is not null
    when 'out' then from_site is not null and to_site is null
    else from_site is not null and to_site is not null and from_site <> to_site end),
  check ((shop_id is null) = (shopee_order_sn is null))
);
create index moves_item_idx on public.moves (item_id, created_at desc);
create index moves_time_idx on public.moves (created_at desc, id);
create index moves_request_idx on public.moves (request_id);
create unique index moves_order_once on public.moves (shop_id, shopee_order_sn, item_id, batch_id)
  where shopee_order_sn is not null;

-- 每張蝦皮訂單只有一列，主鍵就是「只能扣一次」的保證
create table public.shopee_orders (
  shop_id smallint not null references public.shops on delete restrict,
  order_sn text not null,
  state text not null check (state in ('applied', 'cancelled', 'skipped')),
  updated_at timestamptz not null default now(),
  primary key (shop_id, order_sn)
);

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  shop_id smallint not null references public.shops on delete restrict,
  row_key text not null,
  shopee_item_id text not null default '',
  shopee_model_id text not null default '',
  name text not null,
  sku text not null default '',
  stock integer not null,
  price numeric,
  item_id uuid references public.items on delete restrict,
  issue text not null default '',
  ignored boolean not null default false,
  present boolean not null default true,
  last_synced_at timestamptz not null default now(),
  unique (shop_id, row_key)
);
create unique index listings_one_per_item on public.listings (shop_id, item_id)
  where item_id is not null and present;

------------------------------------------------------------ 誰能看、誰能改

create function private.my_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where user_id = auth.uid() and active $$;

create function private.is_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select private.my_role() is not null $$;

create function private.is_owner() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_role() = 'owner', false) $$;

create function private.can_see_cost() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_role() = 'owner'
  or (private.my_role() = 'helper' and (select helper_sees_cost from public.settings)), false) $$;

-- 第一個帳號（老闆在 Supabase 後台建立）自動成為老闆；之後的帳號沒有被邀請就沒有任何權限
create function private.first_user_is_owner() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('first_owner'));
  if not exists (select 1 from public.profiles) then
    insert into public.profiles (user_id, name, role) values (new.id, '老闆', 'owner');
  end if;
  return new;
end $$;
create trigger first_user_is_owner after insert on auth.users
  for each row execute function private.first_user_is_owner();

do $$ declare t text;
begin
  foreach t in array array['profiles','settings','sites','items','item_costs','batches','shops','moves','shopee_orders','listings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['sites','items','batches','shops','moves','listings'] loop
    execute format('create policy member_read on public.%I for select to authenticated using ((select private.is_member()))', t);
  end loop;
  foreach t in array array['sites','items','item_costs','shops','settings'] loop
    execute format('grant insert, update on public.%I to authenticated', t);
    execute format('create policy owner_insert on public.%I for insert to authenticated with check ((select private.is_owner()))', t);
    execute format('create policy owner_update on public.%I for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()))', t);
  end loop;
end $$;

create policy cost_read on public.item_costs for select to authenticated using ((select private.can_see_cost()));
create policy cost_read on public.settings for select to authenticated using ((select private.can_see_cost()));
create policy owner_read on public.shopee_orders for select to authenticated using ((select private.is_owner()));
create policy self_or_owner_read on public.profiles for select to authenticated
  using ((user_id = (select auth.uid()) and active) or (select private.is_owner()));
grant update (name, active) on public.profiles to authenticated;
create policy owner_edits_helper on public.profiles for update to authenticated
  using ((select private.is_owner()) and role = 'helper')
  with check ((select private.is_owner()) and role = 'helper');

------------------------------------------------------------ 庫存加總

create view public.stock with (security_invoker = true) as
select site_id, item_id, batch_id, sum(n)::integer as qty, bool_or(is_count) as counted,
       max(created_at) filter (where is_count) as counted_at
from (
  select to_site as site_id, item_id, batch_id, qty as n, type = 'count' as is_count, created_at
    from public.moves where not voided and to_site is not null
  union all
  select from_site, item_id, batch_id, -qty, false, created_at
    from public.moves where not voided and from_site is not null
) x
group by site_id, item_id, batch_id;
revoke all on public.stock from public, anon, authenticated;
grant select on public.stock to authenticated, service_role;

create function private.balance(p_site uuid, p_batch uuid) returns integer
language sql stable set search_path = ''
as $$
  select coalesce(sum(case when to_site = p_site then qty else 0 end)
                - sum(case when from_site = p_site then qty else 0 end), 0)::integer
  from public.moves where batch_id = p_batch and not voided and p_site in (from_site, to_site)
$$;
create index moves_batch_idx on public.moves (batch_id) where not voided;

create function private.get_batch(p_item uuid, p_expiry date) returns uuid
language plpgsql set search_path = ''
as $$
declare b uuid;
begin
  insert into public.batches (item_id, expiry) values (p_item, p_expiry) on conflict do nothing;
  select id into b from public.batches where item_id = p_item and expiry is not distinct from p_expiry;
  return b;
end $$;

-- 還有貨或還有負數時不能停用
create function private.guard_archive() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.archived and not old.archived and exists (
    select 1 from public.stock s
    where s.qty <> 0 and (case tg_table_name when 'sites' then s.site_id else s.item_id end) = new.id
  ) then
    raise exception '帳上還有數量，先調走或盤點成 0 才能停用' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_archive before update of archived on public.sites for each row execute function private.guard_archive();
create trigger guard_archive before update of archived on public.items for each row execute function private.guard_archive();

------------------------------------------------------------ 登記

-- 鎖住商品：同一個商品的登記一筆一筆來，盤點差額才不會算錯
create function private.lock_items(p_items uuid[]) returns void
language plpgsql set search_path = ''
as $$
declare n integer;
begin
  select count(*) into n from (
    select id from public.items where id = any(p_items) and not archived order by id for update) x;
  if n <> (select count(distinct x) from unnest(p_items) x) then
    raise exception '找不到這個商品，或已停用' using errcode = 'P0001';
  end if;
end $$;

create function private.check_site(p_site uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.sites where id = p_site and not archived for share;
  if not found then raise exception '找不到這個據點，或已停用' using errcode = 'P0001'; end if;
end $$;

-- 決定要從哪幾批扣：最早到期的先，過期的不自動扣。不夠的數量記在最後一批，讓帳上變負數提醒盤點。
create function private.pick_batches(p_item uuid, p_site uuid, p_qty integer)
returns table (batch_id uuid, take integer)
language plpgsql set search_path = ''
as $$
declare r record; rest integer := p_qty; last_batch uuid; last_take integer;
begin
  for r in
    select b.id, private.balance(p_site, b.id) as bal from public.batches b
    where b.item_id = p_item and (b.expiry is null or b.expiry >= private.today())
    order by b.expiry nulls last
  loop
    continue when r.bal <= 0;
    if last_batch is not null then batch_id := last_batch; take := last_take; return next; end if;
    last_batch := r.id; last_take := least(r.bal, rest); rest := rest - last_take;
    exit when rest = 0;
  end loop;
  if last_batch is null then
    select b.id into last_batch from public.batches b
      where b.item_id = p_item and (b.expiry is null or b.expiry >= private.today())
      order by b.expiry desc nulls last limit 1;
    last_batch := coalesce(last_batch, private.get_batch(p_item, null));
    last_take := 0;
  end if;
  batch_id := last_batch; take := last_take + rest; return next;
end $$;

create function private.need_member() returns public.profiles
language plpgsql stable security definer set search_path = ''
as $$
declare p public.profiles;
begin
  select * into p from public.profiles where user_id = auth.uid() and active;
  if p.user_id is null then raise exception '沒有權限' using errcode = '42501'; end if;
  return p;
end $$;

create function public.record_move(
  p_request uuid, p_type text, p_item uuid, p_from uuid, p_to uuid, p_qty integer,
  p_expiry date default null, p_batch uuid default null, p_note text default ''
) returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles := private.need_member(); ids uuid[]; b public.batches;
begin
  if p_request is null then raise exception '缺少登記編號' using errcode = 'P0001'; end if;
  if p_type is null or p_type not in ('in', 'out', 'move') then raise exception '類型不對' using errcode = 'P0001'; end if;
  if p_qty is null or p_qty < 1 or p_qty > 999999 then raise exception '數量要填 1 以上的數字' using errcode = 'P0001'; end if;
  if p_type = 'move' and p_from = p_to then raise exception '兩個據點不能一樣' using errcode = 'P0001'; end if;
  perform private.lock_items(array[p_item]);

  -- 網路重試或連按兩次：同一個編號只記一次
  select array_agg(id) into ids from public.moves where request_id = p_request and actor = me.user_id;
  if ids is not null then return ids; end if;

  if p_type <> 'in' then perform private.check_site(p_from); else p_from := null; end if;
  if p_type <> 'out' then perform private.check_site(p_to); else p_to := null; end if;

  if p_batch is not null and p_type <> 'in' then
    select * into b from public.batches where id = p_batch and item_id = p_item;
    if b.id is null then raise exception '找不到這個效期' using errcode = 'P0001'; end if;
    if p_type = 'out' and b.expiry < private.today() then
      raise exception '這批已過期，不能賣。報廢請用盤點改成 0' using errcode = 'P0001';
    end if;
  end if;

  with src as (
    select private.get_batch(p_item, p_expiry) as batch_id, p_qty as take where p_type = 'in'
    union all
    select p_batch, p_qty where p_type <> 'in' and p_batch is not null
    union all
    select k.batch_id, k.take
      from (select 1 where p_type <> 'in' and p_batch is null) one,
           lateral private.pick_batches(p_item, p_from, p_qty) k
  ), ins as (
    insert into public.moves (type, item_id, batch_id, from_site, to_site, qty, note, actor, actor_name, request_id)
    select p_type, p_item, batch_id, p_from, p_to, take, coalesce(btrim(p_note), ''), me.user_id, me.name, p_request from src
    returning id
  ) select array_agg(id) into ids from ins;
  return ids;
end $$;

-- 盤點：p_lines = [{"item_id":..., "expiry":null 或 "2027-01-31", "counted":5}, ...]
create function public.record_count(p_request uuid, p_site uuid, p_lines jsonb) returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles := private.need_member(); ids uuid[]; v_items uuid[];
begin
  if p_request is null then raise exception '缺少登記編號' using errcode = 'P0001'; end if;
  select array_agg(distinct (l->>'item_id')::uuid) into v_items from jsonb_array_elements(p_lines) l;
  if v_items is null then raise exception '還沒有填數量' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
             where coalesce(l->>'counted', '') !~ '^\d{1,6}$') then
    raise exception '數量要填數字' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
             group by (l->>'item_id')::uuid, (l->>'expiry')::date having count(*) > 1) then
    raise exception '同一個商品的同一個效期填了兩次' using errcode = 'P0001';
  end if;
  perform private.lock_items(v_items);
  select array_agg(id) into ids from public.moves where request_id = p_request and actor = me.user_id;
  if ids is not null then return ids; end if;
  perform private.check_site(p_site);

  with src as (
    select (l->>'item_id')::uuid as item_id, (l->>'counted')::integer as counted,
           private.get_batch((l->>'item_id')::uuid, (l->>'expiry')::date) as batch_id
    from jsonb_array_elements(p_lines) l
  ), ins as (
    insert into public.moves (type, item_id, batch_id, to_site, qty, counted, actor, actor_name, request_id)
    select 'count', item_id, batch_id, p_site, counted - private.balance(p_site, batch_id), counted, me.user_id, me.name, p_request
    from src returning id
  ) select array_agg(id) into ids from ins;
  return ids;
end $$;

-- 作廢／還原。回傳「這筆之後又盤點過」的筆數，畫面要提醒再盤點一次。
create function public.set_voided(p_ids uuid[], p_voided boolean) returns integer
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles := private.need_member(); n integer;
begin
  perform 1 from public.items where id in (select item_id from public.moves where id = any(p_ids)) order by id for update;
  if exists (select 1 from unnest(p_ids) x left join public.moves m on m.id = x where m.id is null) then
    raise exception '找不到這筆紀錄' using errcode = 'P0001';
  end if;
  if me.role <> 'owner' and exists (select 1 from public.moves where id = any(p_ids) and actor is distinct from me.user_id) then
    raise exception '只能作廢自己登記的，其他請老闆處理' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.moves m join public.items i on i.id = m.item_id
      left join public.sites f on f.id = m.from_site left join public.sites t on t.id = m.to_site
    where m.id = any(p_ids) and (i.archived or f.archived or t.archived)
  ) then
    raise exception '商品或據點已停用，先重新啟用才能改' using errcode = 'P0001';
  end if;
  update public.moves set voided = p_voided,
    voided_by = case when p_voided then me.user_id end, voided_at = case when p_voided then now() end
  where id = any(p_ids) and voided <> p_voided;
  select count(*) into n from public.moves m where m.id = any(p_ids) and exists (
    select 1 from public.moves c where c.type = 'count' and not c.voided and c.batch_id = m.batch_id
      and c.to_site in (m.from_site, m.to_site) and c.created_at > m.created_at and not c.id = any(p_ids));
  return n;
end $$;

------------------------------------------------------------ 商品

create function public.save_item(p_id uuid, p_item jsonb) returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.items set
    name = btrim(p_item->>'name'), sku = nullif(btrim(p_item->>'sku'), ''),
    grams = (p_item->>'grams')::numeric, price = (p_item->>'price')::numeric,
    low_stock = (p_item->>'low_stock')::integer, clearance = (p_item->>'clearance')::boolean
  where id = p_id;
  if not found then raise exception '沒有權限，或找不到這個商品' using errcode = '42501'; end if;
  insert into public.item_costs (item_id, cost) values (p_id, (p_item->>'cost')::numeric)
  on conflict (item_id) do update set cost = excluded.cost;
end $$;

-- 編 SKU：p_item 空白就幫所有沒有 SKU 的商品編號
create function public.assign_skus(p_item uuid default null) returns integer
language plpgsql security definer set search_path = ''
as $$
declare pre text; m integer; n integer;
begin
  if not private.is_owner() then raise exception '沒有權限' using errcode = '42501'; end if;
  select sku_prefix into pre from public.settings for update;
  select coalesce(max(substr(private.norm(sku), length(private.norm(pre)) + 2)::integer), 0) into m
    from public.items
    where starts_with(private.norm(sku), private.norm(pre) || '-')
      and substr(private.norm(sku), length(private.norm(pre)) + 2) ~ '^\d{1,8}$';
  with t as (select id, row_number() over (order by created_at, id) as k from public.items
             where sku is null and not archived and (p_item is null or id = p_item))
  update public.items i set sku = pre || '-' || lpad((m + t.k)::text, greatest(4, length((m + t.k)::text)), '0')
    from t where t.id = i.id;
  get diagnostics n = row_count;
  return n;
end $$;

-- 建議售價：小幫手只拿到算好的結果
create function private.price_for(p_cost numeric, p_grams numeric, p_fee_pct numeric, p_ship numeric, p_target_pct numeric)
returns integer language sql immutable set search_path = ''
as $$
  select case when p_fee_pct + p_target_pct < 100
    then ceil((p_cost + p_grams / 1000 * p_ship) / (1 - (p_fee_pct + p_target_pct) / 100) - 1e-9)::integer end
$$;

create function private.suggested() returns table (item_id uuid, price integer)
language sql stable security definer set search_path = ''
as $$
  select i.id, private.price_for(c.cost, i.grams, s.fee_pct, s.ship_per_kg, s.target_pct)
  from public.items i join public.item_costs c on c.item_id = i.id cross join public.settings s
  where private.is_member() and c.cost is not null and i.grams is not null
$$;

create function private.discounts() returns jsonb
language sql stable security definer set search_path = ''
as $$ select jsonb_build_object('disc_30', disc_30, 'disc_90', disc_90, 'disc_180', disc_180, 'disc_none', disc_none)
      from public.settings where private.is_member() $$;

-- 畫面一次要的資料。用呼叫者的權限執行，看不到成本的人，cost 和 settings 就是空的。
create function public.app_state() returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'me', (select to_jsonb(p) from public.profiles p where p.user_id = auth.uid()),
    'today', private.today(),
    'sees_cost', private.can_see_cost(),
    'settings', (select to_jsonb(s) from public.settings s),
    'discounts', private.discounts(),
    'sites', (select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at, s.id), '[]') from public.sites s),
    'items', (select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('cost', c.cost, 'suggested', g.price) order by i.created_at, i.id), '[]')
              from public.items i left join public.item_costs c on c.item_id = i.id left join private.suggested() g on g.item_id = i.id),
    'batches', (select coalesce(jsonb_agg(to_jsonb(b) order by b.expiry nulls last), '[]') from public.batches b),
    'stock', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from public.stock s),
    'shops', (select jsonb_agg(to_jsonb(s) order by s.id) from public.shops s),
    'listings', (select coalesce(jsonb_agg(to_jsonb(l) order by l.name, l.id), '[]') from public.listings l where l.present)
  ) where private.is_member()
$$;

------------------------------------------------------------ 蝦皮檔案匯入

-- p_rows：[{row_key, shopee_item_id, shopee_model_id, name, sku, stock, price, item_id, create, issue}]
create function public.import_listings(p_shop smallint, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r jsonb; v_item uuid; added integer := 0; t timestamptz := clock_timestamp();
begin
  if not private.is_owner() then raise exception '沒有權限' using errcode = '42501'; end if;
  perform 1 from public.shops where id = p_shop for update;
  if not found then raise exception '找不到這個賣場' using errcode = 'P0001'; end if;
  if coalesce(jsonb_array_length(p_rows), 0) = 0 then raise exception '檔案裡沒有商品' using errcode = 'P0001'; end if;
  update public.listings set present = false where shop_id = p_shop;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_item := (r->>'item_id')::uuid;
    if v_item is null and (r->>'create')::boolean then
      insert into public.items (name, sku, price)
        values (btrim(r->>'name'), nullif(btrim(r->>'sku'), ''), (r->>'price')::numeric) returning id into v_item;
      added := added + 1;
    elsif v_item is not null then
      update public.items i set price = coalesce(i.price, (r->>'price')::numeric),
        sku = coalesce(i.sku, nullif(btrim(r->>'sku'), ''))
      where i.id = v_item and (i.price is null or i.sku is null);
    end if;
    insert into public.listings (shop_id, row_key, shopee_item_id, shopee_model_id, name, sku, stock, price, item_id, issue, last_synced_at)
    values (p_shop, r->>'row_key', coalesce(r->>'shopee_item_id', ''), coalesce(r->>'shopee_model_id', ''),
      r->>'name', coalesce(r->>'sku', ''), (r->>'stock')::integer, (r->>'price')::numeric, v_item, coalesce(r->>'issue', ''), t)
    on conflict (shop_id, row_key) do update set shopee_item_id = excluded.shopee_item_id, shopee_model_id = excluded.shopee_model_id,
      name = excluded.name, sku = excluded.sku, stock = excluded.stock, price = excluded.price,
      item_id = excluded.item_id, issue = excluded.issue, last_synced_at = t, present = true;
  end loop;
  update public.shops set last_import_at = t where id = p_shop;
  return jsonb_build_object('added', added);
end $$;

-- 老闆自己配對；p_item 空白就是取消配對
create function public.match_listing(p_listing uuid, p_item uuid, p_ignored boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_owner() then raise exception '沒有權限' using errcode = '42501'; end if;
  update public.listings set item_id = p_item, ignored = p_ignored,
    issue = case when p_item is null then '還沒配對' else '' end where id = p_listing;
end $$;

------------------------------------------------------------ 蝦皮訂單（第二階段用，只有伺服器能呼叫）

-- p_lines = [{"item_id":..., "qty":1}, ...]
create function public.apply_shopee_order(p_shop smallint, p_order text, p_ordered_at timestamptz, p_site uuid, p_lines jsonb)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_start timestamptz; v_state text; r record; req uuid := gen_random_uuid();
begin
  select sync_started_at into v_start from public.shops where id = p_shop;
  v_state := case when v_start is null or p_ordered_at < v_start then 'skipped' else 'applied' end;
  insert into public.shopee_orders (shop_id, order_sn, state) values (p_shop, p_order, v_state) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  if v_state = 'skipped' then return v_state; end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0
     or exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'qty')::integer, 0) < 1) then
    raise exception '訂單內容不對' using errcode = 'P0001';
  end if;
  perform private.lock_items((select array_agg(distinct (l->>'item_id')::uuid) from jsonb_array_elements(p_lines) l));
  perform private.check_site(p_site);
  for r in select (l->>'item_id')::uuid as item_id, sum((l->>'qty')::integer)::integer as qty
           from jsonb_array_elements(p_lines) l group by 1 loop
    insert into public.moves (type, item_id, batch_id, from_site, qty, note, actor_name, shop_id, shopee_order_sn, request_id)
    select 'out', r.item_id, k.batch_id, p_site, k.take, '蝦皮訂單', '蝦皮同步', p_shop, p_order, req
    from private.pick_batches(r.item_id, p_site, r.qty) k;
  end loop;
  return v_state;
end $$;

create function public.cancel_shopee_order(p_shop smallint, p_order text) returns text
language plpgsql security definer set search_path = ''
as $$
declare v_old text;
begin
  -- 取消通知比成立通知先到時，先記成取消，之後就不會再扣
  insert into public.shopee_orders (shop_id, order_sn, state) values (p_shop, p_order, 'cancelled') on conflict do nothing;
  if found then return 'cancelled'; end if;
  select state into v_old from public.shopee_orders where shop_id = p_shop and order_sn = p_order for update;
  if v_old <> 'applied' then return v_old; end if;
  perform 1 from public.items where id in
    (select item_id from public.moves where shop_id = p_shop and shopee_order_sn = p_order) order by id for update;
  update public.moves set voided = true, voided_at = now()
    where shop_id = p_shop and shopee_order_sn = p_order and not voided;
  update public.shopee_orders set state = 'cancelled', updated_at = now() where shop_id = p_shop and order_sn = p_order;
  return 'cancelled';
end $$;

------------------------------------------------------------ 函式權限

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function
  public.record_move(uuid, text, uuid, uuid, uuid, integer, date, uuid, text),
  public.record_count(uuid, uuid, jsonb), public.set_voided(uuid[], boolean),
  public.save_item(uuid, jsonb), public.assign_skus(uuid), public.app_state(),
  public.import_listings(smallint, jsonb), public.match_listing(uuid, uuid, boolean)
to authenticated;
grant execute on function public.apply_shopee_order(smallint, text, timestamptz, uuid, jsonb),
  public.cancel_shopee_order(smallint, text) to service_role;
grant execute on function private.is_member(), private.is_owner(), private.can_see_cost(),
  private.norm(text), private.today(), private.suggested(), private.discounts() to authenticated;
grant execute on function private.norm(text) to service_role;

------------------------------------------------------------ 照片

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 2097152, array['image/jpeg']);
create policy photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (select private.is_member()));
create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select private.is_owner()));
create policy photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select private.is_owner()));
