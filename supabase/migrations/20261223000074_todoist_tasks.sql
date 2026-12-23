-- Todoist (ADR-148): a Tasks provider. One connected account per workspace (OAuth, encrypted
-- credentials in connection_secrets, like Spotify). Nothing else changes.

insert into public.provider_definitions (key, display_name, auth_type, supports_multiple_accounts, status) values
  ('todoist', 'Todoist', 'oauth2', false, 'available')
on conflict (key) do nothing;

insert into public.provider_capabilities (provider_key, capability_key) values
  ('todoist', 'tasks')
on conflict do nothing;
