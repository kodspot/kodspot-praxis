-- migrate:up

-- Append-only consent ledger. The current state is the newest entry per person and purpose.
create table consent_entries (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  purpose_key text not null check (purpose_key in (
    'privacy_notice', 'social_sharing', 'showcase_name', 'selfie_attendance',
    'location_check', 'core_use_minor')),
  action text not null check (action in ('given', 'withdrawn')),
  given_by text not null check (given_by in ('self', 'parent')),
  method text not null check (method in ('in_app', 'paper_letter')),
  notice_version text,
  recorded_by uuid,
  letter_on date,
  is_letter_verified boolean not null default false,
  scan_media_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, recorded_by) references users (tenant_id, id),
  foreign key (tenant_id, scan_media_id) references media (tenant_id, id),
  check (method <> 'paper_letter' or (letter_on is not null and recorded_by is not null))
);
create index consent_entries_user on consent_entries (tenant_id, user_id, purpose_key, created_at);
call apply_tenant_policy('consent_entries');
revoke update, delete on consent_entries from praxis_app;

-- Append-only, hash-chained record of admin, permission, catalogue, marks and attendance changes.
-- seq orders each college's chain; hash covers the previous hash and this row.
create table audit_log (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  seq bigint not null default 0, -- set by the chain trigger
  at timestamptz not null default now(),
  actor_id uuid,
  action text not null check (action ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$'),
  entity_type text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  request_id text,
  prev_hash bytea,
  hash bytea not null default ''::bytea, -- set by the chain trigger
  unique (tenant_id, id),
  unique (tenant_id, seq),
  foreign key (tenant_id, actor_id) references users (tenant_id, id)
);
create index audit_log_entity on audit_log (tenant_id, entity_type, entity_id);

-- The row text that the hash covers. Times are epoch microseconds so the text does not depend
-- on the session's time zone or date style. jsonb text is canonical.
create function audit_row_text(r audit_log) returns text
  language sql immutable
  as $$
    select concat_ws('|', r.tenant_id, r.seq, (extract(epoch from r.at) * 1000000)::bigint,
      r.actor_id, r.action, r.entity_type, r.entity_id, r.before::text, r.after::text, r.request_id)
  $$;

create function audit_log_chain() returns trigger
  language plpgsql
  as $$
declare
  last record;
begin
  -- One writer per college at a time, so the chain never forks. Each statement below takes a
  -- new snapshot under READ COMMITTED, so it sees the row the previous writer committed.
  perform pg_advisory_xact_lock(hashtextextended('audit_log:' || new.tenant_id::text, 0));
  select seq, hash into last from audit_log
    where tenant_id = new.tenant_id order by seq desc limit 1;
  new.seq := coalesce(last.seq, 0) + 1;
  new.at := now();
  new.prev_hash := last.hash;
  new.hash := sha256(coalesce(last.hash, ''::bytea) || convert_to(audit_row_text(new), 'UTF8'));
  return new;
end $$;
create trigger chain before insert on audit_log
  for each row execute function audit_log_chain();

create function refuse_change() returns trigger
  language plpgsql
  as $$ begin raise exception '% is append-only', tg_table_name; end $$;
create trigger append_only before update or delete on audit_log
  for each row execute function refuse_change();

call apply_tenant_policy('audit_log');
revoke update, delete on audit_log from praxis_app, praxis_platform;

-- Every status change of any entity. The one status history.
create table status_events (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  entity_type text not null,
  entity_id uuid not null,
  from_status text,
  to_status text not null,
  actor_id uuid,
  reason text check (length(reason) <= 500),
  at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, actor_id) references users (tenant_id, id)
);
create index status_events_entity on status_events (tenant_id, entity_type, entity_id, at);
call apply_tenant_policy('status_events');
revoke update, delete on status_events from praxis_app;

-- migrate:down
drop table status_events;
-- audit_row_text takes the table's row type, so it goes before the table.
drop function audit_row_text(audit_log);
drop table audit_log;
drop function refuse_change();
drop function audit_log_chain();
drop table consent_entries;
