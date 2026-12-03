-- migrate:up

-- Every upload and generated file. All files are in S3 Mumbai (ADR-0017); kind decides the key
-- prefix and the lifecycle rule.
create table media (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  kind text not null check (kind in (
    'dish_photo', 'selfie', 'consent_scan', 'pdf_export', 'share_image',
    'tenant_logo', 'tenant_icon', 'data_export')),
  owner_user_id uuid,
  entity_type text,
  entity_id uuid,
  object_key text not null unique,
  content_type text not null,
  byte_size bigint not null check (byte_size > 0),
  sha256 bytea check (length(sha256) = 32),
  variants jsonb not null default '{}',
  credit_text text check (length(credit_text) <= 200),
  position integer,
  captured_at timestamptz,
  status text not null default 'pending' check (status in (
    'pending', 'processing', 'ready', 'rejected', 'taken_down', 'deleted')),
  delete_after timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references users (tenant_id, id),
  check ((entity_type is null) = (entity_id is null))
);
create index media_entity on media (tenant_id, entity_type, entity_id);
create trigger set_updated_at before update on media
  for each row execute function set_updated_at();
call apply_tenant_policy('media');

-- One row per college: what makes the app look like that college's own.
create table tenant_branding (
  tenant_id uuid primary key default current_tenant_id() references tenants (id),
  app_name text not null check (length(app_name) between 1 and 40),
  accent_color text check (accent_color ~ '^#[0-9a-f]{6}$'),
  logo_media_id uuid,
  header_media_id uuid,
  pdf_header_text text check (length(pdf_header_text) <= 500),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, logo_media_id) references media (tenant_id, id),
  foreign key (tenant_id, header_media_id) references media (tenant_id, id)
);
create trigger set_updated_at before update on tenant_branding
  for each row execute function set_updated_at();
call apply_tenant_policy('tenant_branding');

-- migrate:down
drop table tenant_branding;
drop table media;
