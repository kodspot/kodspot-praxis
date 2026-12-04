-- migrate:up

-- Who acted: a person of the college ('user'), the platform's super-admin tools ('platform') or a
-- background job ('system'). Platform and system actors are not people of the college, so their
-- entries carry no actor_id.
alter table audit_log
  add column actor_kind text not null default 'user'
    check (actor_kind in ('user', 'platform', 'system')),
  add constraint audit_log_actor check (actor_kind = 'user' or actor_id is null);

-- The row text the hash covers, as one JSON array: no field's text can move into its neighbour
-- without changing the hash, and NULL stays distinct from an empty value.
create or replace function audit_row_text(r audit_log) returns text
  language sql immutable
  as $$
    select jsonb_build_array(r.tenant_id, r.seq, (extract(epoch from r.at) * 1000000)::bigint,
      r.actor_kind, r.actor_id, r.action, r.entity_type, r.entity_id, r.before, r.after,
      r.request_id)::text
  $$;

-- migrate:down
create or replace function audit_row_text(r audit_log) returns text
  language sql immutable
  as $$
    select concat_ws('|', r.tenant_id, r.seq, (extract(epoch from r.at) * 1000000)::bigint,
      r.actor_id, r.action, r.entity_type, r.entity_id, r.before::text, r.after::text, r.request_id)
  $$;
alter table audit_log drop constraint audit_log_actor, drop column actor_kind;
