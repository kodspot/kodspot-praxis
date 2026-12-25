-- migrate:up

-- Earlier text put back (audit A22): the student restores a kept revision, and the text it replaces
-- is kept in its turn, as 'restored'.
alter table record_revisions drop constraint record_revisions_reason_check;
alter table record_revisions
  add constraint record_revisions_reason_check check (reason in ('conflict', 'returned', 'restored'));

-- migrate:down
delete from record_revisions where reason = 'restored';
alter table record_revisions drop constraint record_revisions_reason_check;
alter table record_revisions
  add constraint record_revisions_reason_check check (reason in ('conflict', 'returned'));
