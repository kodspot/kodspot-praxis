-- migrate:up

-- Students who cook one dish together in a practical are one team (Phase 21a; Kishan, 21 Dec 2026).
-- Each keeps their own sheet; the team's number says whose sheets are of the same cooking, so the
-- stores can count a team's ingredients once. A student cooking alone is a team of their own.
-- Every sheet so far is in team 1 of its dish: the students of a dish cooked it together.
alter table work_records
  add column team_no smallint not null default 1
  constraint work_records_team_no_check check (team_no between 1 and 40);

-- migrate:down
alter table work_records drop column team_no;
