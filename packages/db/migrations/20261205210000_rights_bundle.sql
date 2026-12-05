-- migrate:up

-- Phase 13: the answer to an access request, a bundle of the person's data (PRIVACY.md section 6).
-- One per request: made by the worker on the principal's word, kept 7 days, then its file goes.
-- The request lets go of it (status expired, no file) before its media row is deleted: the nightly
-- job and erasing the person both do; the foreign key refuses it otherwise.
alter table rights_requests
  add column bundle_status text check (bundle_status in ('pending', 'ready', 'failed', 'expired')),
  add column bundle_media_id uuid,
  add column bundle_expires_at timestamptz,
  add foreign key (tenant_id, bundle_media_id) references media (tenant_id, id),
  -- Ready means a file and its date; only an access request has one.
  add check ((bundle_status = 'ready') = (bundle_media_id is not null and bundle_expires_at is not null)),
  add check (bundle_status is null or type = 'access');

-- migrate:down
alter table rights_requests
  drop column if exists bundle_status,
  drop column if exists bundle_media_id,
  drop column if exists bundle_expires_at;
