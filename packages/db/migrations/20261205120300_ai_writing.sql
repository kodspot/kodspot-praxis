-- migrate:up

-- Phase 5 (J5.2, ADR-0007): "Improve my method". The ledger keeps what each use cost, never the
-- text; the cache keeps a result for 30 days, so the same text is not paid for twice.
create table ai_usage (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  feature text not null check (feature in ('improve_method')),
  model text not null check (length(model) between 1 and 100),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  -- Fractions of a paisa: one call costs about three paise.
  cost_paise numeric(12, 4) not null default 0 check (cost_paise >= 0),
  is_cache_hit boolean not null default false,
  input_hash bytea not null check (length(input_hash) = 32),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id)
);
create index ai_usage_user_day on ai_usage (tenant_id, user_id, created_at);
create index ai_usage_month on ai_usage (tenant_id, created_at);
call apply_tenant_policy('ai_usage');

create table ai_cache (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  input_hash bytea not null check (length(input_hash) = 32),
  output text not null check (length(output) <= 20000),
  expires_at timestamptz not null,
  unique (tenant_id, id),
  unique (tenant_id, input_hash)
);
call apply_tenant_policy('ai_cache');

-- migrate:down
drop table ai_cache;
drop table ai_usage;
