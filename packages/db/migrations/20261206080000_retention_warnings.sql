-- migrate:up

-- Phase 13: retention at course end (PRIVACY.md section 7, Rule 8(2)). A student is warned 30 days
-- before their records go and again at least 48 hours before, and erased no sooner than 48 hours
-- after the second warning. The stage reached and when its warning went: 0 none, 1 the first, 2 the
-- second. A course end moved later puts it back to 0.
alter table users
  add column retention_stage smallint not null default 0 check (retention_stage in (0, 1, 2)),
  add column retention_warned_at timestamptz,
  add check ((retention_stage = 0) = (retention_warned_at is null));

alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning'));

-- migrate:down
delete from notifications where type = 'retention_warning';
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due'));
alter table users
  drop column if exists retention_stage,
  drop column if exists retention_warned_at;
