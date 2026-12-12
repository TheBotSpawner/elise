-- Nutrition, phase 1 (ADR-145): foods, diary, water, day status, versioned targets.
-- Nutrients are jsonb maps of canonical keys (src/core/nutrition/nutrients.ts): an absent key
-- is unknown, never zero.

insert into public.capability_definitions (key, display_name, status) values
  ('nutrition', 'Nutrition', 'available')
on conflict (key) do update set status = 'available';

-- The person's own foods and private copies of the external foods they used.
create table public.nutrition_foods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('custom', 'external')),
  source text not null check (source in ('user', 'usda', 'off', 'label')),
  -- The provider's id (USDA fdcId, Open Food Facts barcode); null for the person's own foods.
  source_ref text check (char_length(source_ref) <= 64),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  brand text check (char_length(brand) <= 120),
  -- Text, never a number: leading zeros matter (EAN-13, UPC-E…).
  barcode text check (barcode ~ '^[0-9]{6,14}$'),
  base_unit text not null default 'g' check (base_unit in ('g', 'ml')),
  -- Per 100 base units.
  nutrients jsonb not null default '{}'::jsonb,
  -- [{ "label": "1 taza", "amount": 174 }]: amount in base units.
  servings jsonb not null default '[]'::jsonb,
  -- Grams per millilitre, only when the source gives one.
  density numeric check (density > 0 and density < 10),
  -- Attribution, allergens, ingredients, image, source update date, carbs basis.
  meta jsonb not null default '{}'::jsonb,
  favorite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (id, workspace_id)
);

create unique index nutrition_foods_external_idx
  on public.nutrition_foods (workspace_id, source, source_ref) where kind = 'external';
create index nutrition_foods_barcode_idx on public.nutrition_foods (workspace_id, barcode)
  where barcode is not null;

-- The diary. Each entry keeps the nutrients of its quantity as they were when logged.
create table public.nutrition_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  entry_date date not null,
  logged_time time,
  meal text not null check (char_length(meal) between 1 and 40),
  food_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  brand text check (char_length(brand) <= 120),
  quantity numeric not null check (quantity > 0 and quantity <= 100000),
  unit text not null check (char_length(unit) between 1 and 60),
  -- The quantity in the food's base unit (g or ml).
  amount numeric not null check (amount > 0 and amount <= 1000000),
  base_unit text not null default 'g' check (base_unit in ('g', 'ml')),
  nutrients jsonb not null default '{}'::jsonb,
  estimated boolean not null default false,
  food_source text not null default 'user' check (food_source in ('user', 'usda', 'off', 'label')),
  note text check (char_length(note) <= 500),
  source text not null default 'user_ui' check (source in ('user_ui', 'ai', 'schedule', 'import', 'system')),
  -- Idempotency: a retried log (same action) never duplicates.
  client_key text check (char_length(client_key) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (food_id, workspace_id) references public.nutrition_foods (id, workspace_id) on delete set null (food_id)
);

create index nutrition_entries_day_idx on public.nutrition_entries (workspace_id, entry_date);
create index nutrition_entries_food_idx on public.nutrition_entries (workspace_id, food_id, created_at desc);
create unique index nutrition_entries_key_idx on public.nutrition_entries (workspace_id, client_key)
  where client_key is not null;

-- Water drunk on its own (water inside foods lives in their nutrients, never here).
create table public.nutrition_water (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  entry_date date not null,
  ml numeric not null check (ml > 0 and ml <= 10000),
  source text not null default 'user_ui' check (source in ('user_ui', 'ai', 'schedule', 'import', 'system')),
  client_key text check (char_length(client_key) <= 120),
  created_at timestamptz not null default now()
);

create index nutrition_water_day_idx on public.nutrition_water (workspace_id, entry_date);
create unique index nutrition_water_key_idx on public.nutrition_water (workspace_id, client_key)
  where client_key is not null;

-- A day with no row is "not logged" (or partial when it has entries): never zero calories.
create table public.nutrition_days (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  day date not null,
  status text not null check (status in ('complete', 'reopened')),
  notes jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, day)
);

-- Targets, versioned: a date uses the latest version effective on or before it.
create table public.nutrition_targets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  effective_from date not null,
  targets jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, effective_from)
);

alter table public.nutrition_foods enable row level security;
alter table public.nutrition_entries enable row level security;
alter table public.nutrition_water enable row level security;
alter table public.nutrition_days enable row level security;
alter table public.nutrition_targets enable row level security;

create policy "Members manage nutrition foods" on public.nutrition_foods for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "Members manage nutrition entries" on public.nutrition_entries for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "Members manage nutrition water" on public.nutrition_water for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "Members manage nutrition days" on public.nutrition_days for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "Members manage nutrition targets" on public.nutrition_targets for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
