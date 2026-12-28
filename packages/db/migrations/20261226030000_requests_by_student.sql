-- migrate:up

-- How many ingredient requests a student made today (audit A89): the daily cap counts every
-- request they made, whether a line still uses it or not, so removing lines no longer resets it.
create index ingredient_requests_by_student on ingredient_requests (tenant_id, requested_by, created_at);

-- migrate:down
drop index ingredient_requests_by_student;
