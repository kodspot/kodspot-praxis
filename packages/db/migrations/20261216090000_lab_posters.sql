-- migrate:up

-- A lab's printed attendance poster (Kishan, 14 Dec 2026; ADR-0027): one QR code per lab, printed
-- once, that works for every practical held there. The code is printed for anyone to see, so it is
-- kept as it is, not hashed; replacing the poster gives a new code and the old one stops working.
alter table labs
  add column poster_code text unique check (poster_code ~ '^[A-Za-z0-9_-]{22}$');

-- A scan of the poster is its own way of being marked, so the professor sees how each came in.
alter table attendance_entries
  drop constraint attendance_entries_method_check,
  add constraint attendance_entries_method_check check (method in ('scan', 'manual', 'poster'));

-- migrate:down
-- Rollback note: entries made from a poster count as scans.
update attendance_entries set method = 'scan' where method = 'poster';
alter table attendance_entries
  drop constraint attendance_entries_method_check,
  add constraint attendance_entries_method_check check (method in ('scan', 'manual'));
alter table labs drop column poster_code;
