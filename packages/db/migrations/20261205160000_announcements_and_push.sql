-- migrate:up

-- Phase 9 (J10): announcements and web push. DATA_MODEL.md section 5 (Communication).

-- What the principal publishes, to everyone, one role or one batch (J10.1). Publishing copies it
-- into each recipient's inbox (notifications), which is the record of who got it and who read it.
create table announcements (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  author_id uuid not null,
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 2000),
  audience_type text not null check (audience_type in ('everyone', 'role', 'batch')),
  audience_role_id uuid,
  audience_batch_id uuid,
  published_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, author_id) references users (tenant_id, id),
  foreign key (tenant_id, audience_role_id) references roles (tenant_id, id),
  foreign key (tenant_id, audience_batch_id) references batches (tenant_id, id),
  check ((audience_type = 'role') = (audience_role_id is not null)),
  check ((audience_type = 'batch') = (audience_batch_id is not null))
);
create index announcements_published on announcements (tenant_id, published_at desc);
call apply_tenant_policy('announcements');

alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement'));
alter table notifications add constraint notifications_announcement_check
  check ((type = 'announcement') = (source_announcement_id is not null));
alter table notifications add constraint notifications_source_announcement_fkey
  foreign key (tenant_id, source_announcement_id) references announcements (tenant_id, id);
-- One copy per person; also how the principal's read receipts are found (J10.3).
create unique index notifications_one_per_announcement
  on notifications (tenant_id, source_announcement_id, user_id)
  where source_announcement_id is not null;

-- A browser's web push subscription (J10.2, ADR-0019). The endpoint is the push service's address
-- for this browser (one of the browsers' own services, checked by the API); p256dh and auth
-- encrypt the payload so only that browser can read it. It lives only as long as the sign-in it
-- was made in: signing out, a revoked or expired session, turning it off, or the push service
-- dropping it deletes the row.
create table push_subscriptions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  session_id uuid not null,
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now(),
  last_pushed_at timestamptz,
  unique (tenant_id, id),
  -- A browser belongs to one person at a time: the newest to subscribe on it.
  unique (tenant_id, endpoint),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, session_id) references auth_sessions (tenant_id, id) on delete cascade
);
create index push_subscriptions_user on push_subscriptions (tenant_id, user_id);
create index push_subscriptions_session on push_subscriptions (tenant_id, session_id);
call apply_tenant_policy('push_subscriptions');

-- migrate:down
drop table push_subscriptions;
drop index notifications_one_per_announcement;
alter table notifications drop constraint notifications_source_announcement_fkey;
alter table notifications drop constraint notifications_announcement_check;
delete from notifications where type = 'announcement';
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed'));
drop table announcements;
