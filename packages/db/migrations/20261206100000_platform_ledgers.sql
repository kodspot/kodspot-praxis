-- migrate:up
-- The super-admin role passes row-level security, and default privileges gave it every right on
-- every table. The consent ledger and the status history are append-only for it too, as they are
-- for the app; and what the erasure archive holds is read by no role (review, 6 Dec 2026). The
-- purge still finds rows by college, person and date, and deletes them.
revoke update, delete on consent_entries, status_events from praxis_platform;
revoke select on erasure_archive from praxis_platform;
grant select (id, tenant_id, user_id, erase_after, object_keys, created_at)
  on erasure_archive to praxis_platform;

-- migrate:down
grant update, delete on consent_entries, status_events to praxis_platform;
grant select on erasure_archive to praxis_platform;
