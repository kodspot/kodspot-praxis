-- migrate:up

-- A code in one form (audit A52, 26 Dec 2026): a dish's, a programme's and a subject's code is
-- kept in capitals, as "ind-01" and "IND-01" are one code. Every code already kept is put in
-- capitals, unless two would then be the same: those are left as they are, for the college to look
-- at, and the app still refuses another that matches them in any case.
update dishes d set code = upper(d.code)
where d.code <> upper(d.code)
  and not exists (
    select 1 from dishes o
    where o.tenant_id = d.tenant_id and o.id <> d.id and upper(o.code) = upper(d.code));

update programmes p set code = upper(p.code)
where p.code <> upper(p.code)
  and not exists (
    select 1 from programmes o
    where o.tenant_id = p.tenant_id and o.id <> p.id and upper(o.code) = upper(p.code));

update subjects s set code = upper(s.code)
where s.code <> upper(s.code)
  and not exists (
    select 1 from subjects o
    where o.tenant_id = s.tenant_id and o.programme_id = s.programme_id and o.id <> s.id
      and upper(o.code) = upper(s.code));

-- migrate:down
-- The case the codes were typed in is not kept, so it does not come back; the version before reads
-- capitals as it reads any code.
select 1;
