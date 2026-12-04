-- migrate:up

-- A person teaches a batch at most once at a time: one open faculty row each (Phase 1 review).
create unique index batch_members_one_open_faculty on batch_members (tenant_id, batch_id, user_id)
  where member_kind = 'faculty' and left_on is null;

-- migrate:down
drop index batch_members_one_open_faculty;
