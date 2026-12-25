-- migrate:up

-- A function's number is the one on its papers (audit A40, 25 Dec 2026): the prefix it was given
-- is kept with it, so a new prefix numbers the functions after it and never renumbers a signed
-- paper. Functions numbered before this take the college's prefix as it is today.
alter table functions add column number_prefix text not null default ''
  check (length(number_prefix) <= 40);
update functions f set number_prefix = coalesce(
  (select s.value #>> '{}' from tenant_settings s
   where s.tenant_id = f.tenant_id and s.key = 'functions.number_prefix'), '');

-- migrate:down
alter table functions drop column number_prefix;
