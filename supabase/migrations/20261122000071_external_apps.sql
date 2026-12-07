-- ADR-142: ELISE as the OAuth 2.1 authorization server for external apps (ChatGPT, Claude and
-- other MCP/API clients). Each person connects their own account; every call still runs as that
-- person, under RLS, through the same tool executor as Chat and the UI.
--
-- Reversible: drop the three tables and restore the two origin checks (see the end of the file).

-- Actions and audit events can now come from an external app.
alter table public.actions drop constraint actions_origin_check;
alter table public.actions add constraint actions_origin_check
  check (origin in ('ai', 'user_ui', 'schedule', 'system', 'external'));
alter table public.audit_events drop constraint audit_events_origin_check;
alter table public.audit_events add constraint audit_events_origin_check
  check (origin in ('ai', 'user_ui', 'schedule', 'system', 'external'));

-- Single-use authorization codes, bound to a PKCE S256 challenge, a client, its redirect URI and
-- the resource (MCP or REST) they were issued for. Server-only.
create table public.oauth_authorization_codes (
  code_hash text primary key,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  scopes text[] not null,
  resource text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.oauth_authorization_codes enable row level security;
revoke all on public.oauth_authorization_codes from anon, authenticated;

-- One connected app per person, client and resource: what it may do and the person's own
-- Supabase session it acts with (encrypted; never leaves the server).
create table public.oauth_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  client_name text not null,
  client_host text not null,
  scopes text[] not null,
  resource text not null,
  session_ciphertext text,
  session_version integer not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason in ('user', 'replaced', 'refresh_reuse', 'session_lost'))
);
create index oauth_grants_user_active_idx on public.oauth_grants (user_id) where revoked_at is null;
alter table public.oauth_grants enable row level security;
revoke all on public.oauth_grants from anon, authenticated;
-- People read their own connected apps (never the session column); changes go through the server.
grant select (id, user_id, workspace_id, client_id, client_name, client_host, scopes, resource,
  created_at, last_used_at, revoked_at, revoked_reason) on public.oauth_grants to authenticated;
create policy "Users read their connected apps" on public.oauth_grants
  for select to authenticated using (user_id = auth.uid());

-- Opaque access and refresh tokens, stored only as SHA-256 hashes. Server-only.
create table public.oauth_tokens (
  token_hash text primary key,
  grant_id uuid not null references public.oauth_grants (id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index oauth_tokens_grant_idx on public.oauth_tokens (grant_id);
alter table public.oauth_tokens enable row level security;
revoke all on public.oauth_tokens from anon, authenticated;

-- Down (manual):
--   drop table public.oauth_tokens, public.oauth_grants, public.oauth_authorization_codes;
--   update public.actions set origin = 'ai' where origin = 'external';
--   update public.audit_events set origin = 'ai' where origin = 'external';
--   then restore both origin checks without 'external'.
