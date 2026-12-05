-- migrate:up

-- Phase 8 (J6): attendance by a rotating QR code. DATA_MODEL.md section 5 (Attendance).

-- The phone a student marks attendance from (SPEC D15): a key made on the phone that cannot leave
-- it. One active phone per student, and one student per phone. Releasing one (staff, audited) lets
-- the student set up another.
create table user_devices (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  -- The public half of an ECDSA P-256 key, as a JWK. The private half never leaves the phone.
  public_key jsonb not null,
  key_thumbprint text not null check (key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'),
  bound_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, revoked_by) references users (tenant_id, id)
);
create unique index user_devices_one_per_student on user_devices (tenant_id, user_id)
  where revoked_at is null;
create unique index user_devices_one_student_per_key on user_devices (tenant_id, key_thumbprint)
  where revoked_at is null;
call apply_tenant_policy('user_devices');

-- One open QR window per session. The secret is encrypted with DATA_ENCRYPTION_KEY (ADR-0008,
-- SECURITY.md section 8) and cleared when the window closes or runs out of time.
create table attendance_windows (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  session_id uuid not null,
  opened_by uuid not null,
  opened_at timestamptz not null default now(),
  closes_at timestamptz not null,
  closed_at timestamptz,
  -- AES-256-GCM: a 12-byte iv, the 16-byte tag, then the 32-byte secret.
  secret_encrypted bytea check (length(secret_encrypted) = 60),
  step_seconds smallint not null default 5 check (step_seconds between 2 and 30),
  -- What this window asks for, from the college's settings when it opened:
  -- { "userVerification": bool, "location": bool, "selfie": bool }.
  options jsonb not null default '{}'::jsonb,
  unique (tenant_id, id),
  foreign key (tenant_id, session_id) references activity_sessions (tenant_id, id),
  foreign key (tenant_id, opened_by) references users (tenant_id, id),
  check (closes_at > opened_at),
  check ((closed_at is null) = (secret_encrypted is not null))
);
create unique index attendance_windows_one_open on attendance_windows (tenant_id, session_id)
  where closed_at is null;
call apply_tenant_policy('attendance_windows');

create table attendance_entries (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  session_id uuid not null,
  window_id uuid,
  student_id uuid not null,
  status text not null check (status in ('present', 'absent', 'late', 'excused')),
  method text not null check (method in ('scan', 'manual')),
  marked_at timestamptz not null default now(),
  device_id uuid,
  is_user_verified boolean not null default false,
  -- Inside, outside or unknown. Never coordinates (J6.8).
  location_result text check (location_result in ('inside', 'outside', 'unknown')),
  selfie_media_id uuid,
  flags text[] not null default '{}'::text[],
  corrected_by uuid,
  correction_reason text check (length(correction_reason) between 3 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, session_id, student_id),
  foreign key (tenant_id, session_id) references activity_sessions (tenant_id, id),
  foreign key (tenant_id, window_id) references attendance_windows (tenant_id, id),
  foreign key (tenant_id, student_id) references users (tenant_id, id),
  foreign key (tenant_id, device_id) references user_devices (tenant_id, id),
  foreign key (tenant_id, selfie_media_id) references media (tenant_id, id)
    on delete set null (selfie_media_id),
  foreign key (tenant_id, corrected_by) references users (tenant_id, id),
  check ((corrected_by is null) = (correction_reason is null))
);
create trigger set_updated_at before update on attendance_entries
  for each row execute function set_updated_at();
call apply_tenant_policy('attendance_entries');

-- migrate:down
drop table attendance_entries;
drop table attendance_windows;
drop table user_devices;
