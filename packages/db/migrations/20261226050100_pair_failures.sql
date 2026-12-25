-- migrate:up

-- A lab screen's pairing code (audit A57): wrong codes tried in its college while it waits are
-- counted on it, and at 1,000 it is locked, so guessing stays hopeless without a limit per address
-- that one student on the campus network could use up for everyone.
alter table lab_screens add column pair_failures integer not null default 0;

-- migrate:down
alter table lab_screens drop column pair_failures;
