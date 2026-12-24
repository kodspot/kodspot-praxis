-- migrate:up

-- A URN in one form (audit A10, 25 Dec 2026): capitals, no spaces or invisible marks, plain
-- letters (normalizeUrn in packages/shared). Every URN already kept is put in that form, unless
-- two would then be the same: those two are left as they are, for the principal to look at, and
-- the app still refuses a third that matches them.
update users u set urn = c.one
from (
  select id, upper(regexp_replace(normalize(urn, NFKC), '[[:space:]\u200B-\u200D\u2060\uFEFF]', '', 'g')) as one,
         count(*) over (partition by tenant_id,
           upper(regexp_replace(normalize(urn, NFKC), '[[:space:]\u200B-\u200D\u2060\uFEFF]', '', 'g'))) as n
  from users where urn is not null
) c
where u.id = c.id and c.n = 1 and u.urn <> c.one
  -- One that would come out empty or too long (users_urn_check) is left too (review).
  and length(c.one) between 1 and 40;

-- migrate:down
select 1;
