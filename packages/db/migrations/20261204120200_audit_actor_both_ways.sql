-- migrate:up

-- A person's action always names the person, and only a person's action names one. The first
-- version checked one direction only (Phase 0A review, 4 Dec 2026). Erasure keeps the ids and
-- empties the person instead (DATA_MODEL section 8), so this holds after erasure too.
alter table audit_log drop constraint audit_log_actor;
alter table audit_log
  add constraint audit_log_actor check ((actor_kind = 'user') = (actor_id is not null));

-- migrate:down
alter table audit_log drop constraint audit_log_actor;
alter table audit_log add constraint audit_log_actor check (actor_kind = 'user' or actor_id is null);
