-- migrate:up

-- Profiles (Kishan, 9 Dec 2026): gender, phone, a parent's or guardian's contact and blood group,
-- each optional by default; the principal makes each required, optional or hidden
-- (tenant_settings `profile.*`). One row per person who has filled any of it, in its own table so
-- erasure removes it in one statement and nothing else reads it by accident.
create table user_profiles (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  gender text check (gender in ('female', 'male', 'other', 'prefer_not_to_say')),
  -- Digits with an optional leading +, as the screen stores them.
  phone text check (phone ~ '^\+?[0-9]{7,15}$'),
  guardian_name text check (char_length(guardian_name) between 1 and 200),
  guardian_relation text check (guardian_relation in ('mother', 'father', 'guardian', 'other')),
  guardian_phone text check (guardian_phone ~ '^\+?[0-9]{7,15}$'),
  -- 'unknown': a student who does not know theirs can say so instead of guessing.
  blood_group text check (
    blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
);
call apply_tenant_policy('user_profiles');
create trigger set_updated_at before update on user_profiles
  for each row execute function set_updated_at();

-- migrate:down
drop table if exists user_profiles;
