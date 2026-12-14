-- migrate:up

-- Practicals that are not cooking (Kishan, 14 Dec 2026; ADR-0028): table setup, napkin folding,
-- service. A catalogue item is a dish or an activity; an activity has a procedure (`method`) and,
-- if it needs them, materials (plates, chairs, napkins) instead of ingredients, scaled by its covers
-- (`base_pax`) the same way, with no costing and no cooking time or temperature.
alter table dishes
  add column kind text not null default 'dish' check (kind in ('dish', 'activity')),
  add constraint dishes_activity_no_cooking
    check (kind = 'dish' or (cooking_time_min is null and temperature_c is null));

-- Materials are kept in the same catalogue as ingredients, told apart so each editor offers its own.
alter table ingredients
  add column kind text not null default 'ingredient' check (kind in ('ingredient', 'material'));

-- A student's record of an activity: the existing record, of its own kind (DATA_MODEL "Other lab
-- courses"). Its lines are the materials used; it is never costed.
alter table work_records
  drop constraint work_records_kind_check,
  add constraint work_records_kind_check check (kind in ('food_production', 'activity'));

-- migrate:down
-- Rollback note: activities and their records cannot be kept as food production; remove them first.
alter table work_records
  drop constraint work_records_kind_check,
  add constraint work_records_kind_check check (kind = 'food_production');
alter table ingredients drop column kind;
alter table dishes drop constraint dishes_activity_no_cooking, drop column kind;
