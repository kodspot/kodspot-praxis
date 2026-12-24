-- migrate:up

-- A function's menu, built from the Catalogue (Phase 24; Kishan, 24 Dec 2026). A line keeps the
-- course it is served in, so the menu and the printed prospectus read course by course, and may
-- say for how many guests it is cooked when that is not all of them (a non-vegetarian dish for 30
-- of 50). Both are empty on the lines written before this.
alter table function_items
  add column course_id uuid,
  add column pax int check (pax between 1 and 10000),
  add constraint function_items_course_fkey
    foreign key (tenant_id, course_id) references courses (tenant_id, id);

-- What a store gave out for a function, and what came back from it: `issued` (out, at the store's
-- weighted average) and `returned` (in, at what that function's issues of it cost). Both name the
-- function, as `used` names a practical, and are recorded by whoever keeps the store.
alter table stock_entries
  add column function_id uuid,
  drop constraint stock_entries_kind_check,
  add constraint stock_entries_kind_check
    check (kind in ('received', 'wastage', 'count', 'correction', 'used', 'issued', 'returned')),
  add constraint stock_entries_function_check
    check ((kind in ('issued', 'returned')) = (function_id is not null)),
  add constraint stock_entries_issue_check
    check ((kind <> 'issued' or quantity < 0) and (kind <> 'returned' or quantity > 0)),
  add constraint stock_entries_function_fkey
    foreign key (tenant_id, function_id) references functions (tenant_id, id);
create index stock_entries_function on stock_entries (tenant_id, function_id)
  where function_id is not null;

-- migrate:down
delete from stock_entries where corrects_id in
  (select id from stock_entries where kind in ('issued', 'returned'));
delete from stock_entries where kind in ('issued', 'returned');
drop index stock_entries_function;
alter table stock_entries
  drop constraint stock_entries_function_fkey,
  drop constraint stock_entries_issue_check,
  drop constraint stock_entries_function_check,
  drop constraint stock_entries_kind_check,
  add constraint stock_entries_kind_check
    check (kind in ('received', 'wastage', 'count', 'correction', 'used')),
  drop column function_id;
alter table function_items
  drop constraint function_items_course_fkey,
  drop column pax,
  drop column course_id;
