-- migrate:up

-- The unit a line's recipe quantity (`base_quantity`) is in (Phase 15a, 14 Dec 2026). A student
-- may change a line's unit; "Use suggested" then puts back the recipe's quantity in the recipe's
-- unit, and the line follows the pax again.
alter table record_ingredient_lines
  add column base_unit_id uuid,
  add constraint record_ingredient_lines_tenant_id_base_unit_id_fkey
    foreign key (tenant_id, base_unit_id) references units (tenant_id, id),
  add constraint record_ingredient_lines_base_unit_check
    check (base_unit_id is null or base_quantity is not null);

-- Existing lines: a line never changed by hand still has its recipe unit. A line changed by hand
-- takes the unit its dish's recipe has for the same ingredient, else its own.
update record_ingredient_lines l
set base_unit_id = coalesce(
  case when not l.is_manual then l.unit_id end,
  (select di.unit_id
   from work_records r
   join dish_ingredients di on di.tenant_id = r.tenant_id and di.dish_id = r.dish_id
   where r.id = l.record_id and di.ingredient_id = l.ingredient_id
   order by di.position
   limit 1),
  l.unit_id)
where l.base_quantity is not null;

-- migrate:down
alter table record_ingredient_lines drop column base_unit_id;
