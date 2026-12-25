-- migrate:up

-- The fingerprint or face check at an attendance scan (audit A31): only signing in with a passkey
-- counts, not registering one, which needs no earlier passkey. last_strong_auth_at keeps counting
-- every strong check for staff MFA and the re-check before sensitive actions.
alter table auth_sessions add column last_passkey_auth_at timestamptz;

-- migrate:down
alter table auth_sessions drop column last_passkey_auth_at;
