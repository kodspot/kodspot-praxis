-- migrate:up

-- A student added without a date of birth (Kishan, 15 Dec 2026) is asked once, at first sign-in,
-- for it or to say they are 18 or over. This is when they answered, or when the principal gave the
-- date; it holds no age itself, and the date of birth is still kept only while they are under 18.
alter table users add column age_confirmed_at timestamptz;

-- Everyone already here was added with a date of birth, which was required until now.
update users set age_confirmed_at = created_at;

-- migrate:down
alter table users drop column age_confirmed_at;
