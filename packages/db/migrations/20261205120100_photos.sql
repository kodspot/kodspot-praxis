-- migrate:up

-- Phase 5 (J5.3, ADR-0004 rule 9): a photo taken inside the upload window but synced after it
-- is accepted and flagged for the professor.
alter table media add column synced_late boolean not null default false;

-- migrate:down
alter table media drop column synced_late;
