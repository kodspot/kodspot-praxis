-- migrate:up

-- Phase 6 (J7.7): a record returned for correction keeps its method and notes as they were
-- returned, so the professor's note still makes sense after the student edits them.
alter table record_revisions drop constraint record_revisions_reason_check;
alter table record_revisions
  add constraint record_revisions_reason_check check (reason in ('conflict', 'returned'));

-- migrate:down
delete from record_revisions where reason = 'returned';
alter table record_revisions drop constraint record_revisions_reason_check;
alter table record_revisions
  add constraint record_revisions_reason_check check (reason in ('conflict'));
