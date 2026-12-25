-- migrate:up

-- A74 (audit of 24 Dec 2026; ADR-0033): a weight set for an ingredient counts the sheets waiting
-- for it a few practicals' days at a time, the newest first. The practicals before this day are
-- still to count ('infinity' before the first round); none when all are.
alter table ingredient_conversions add column pending_before date;

-- migrate:down
alter table ingredient_conversions drop column pending_before;
