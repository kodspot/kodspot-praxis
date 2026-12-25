-- migrate:up

-- A bunch, a sprig and a pinch are each a kind of unit of their own, no longer "one piece" (audit
-- A4, 25 Dec 2026): two sprigs of curry leaves were costed and taken from the stores as two
-- bunches. A line in one of them, for an ingredient kept in another kind, waits for the store's
-- conversion ("ten sprigs to the bunch"), as pieces of something kept by weight already do. An
-- ingredient kept by the bunch keeps its stock: its base unit was one bunch and still is.
alter table units drop constraint units_dimension_check,
  add constraint units_dimension_check
    check (dimension in ('mass', 'volume', 'count', 'bunch', 'sprig', 'pinch'));
alter table ingredient_conversions drop constraint ingredient_conversions_from_dimension_check,
  add constraint ingredient_conversions_from_dimension_check
    check (from_dimension in ('mass', 'volume', 'count', 'bunch', 'sprig', 'pinch'));
update units set dimension = code
  where code in ('bunch', 'sprig', 'pinch') and dimension = 'count' and to_base_factor = 1;

-- migrate:down
delete from ingredient_conversions where from_dimension in ('bunch', 'sprig', 'pinch');
update units set dimension = 'count' where dimension in ('bunch', 'sprig', 'pinch');
alter table ingredient_conversions drop constraint ingredient_conversions_from_dimension_check,
  add constraint ingredient_conversions_from_dimension_check
    check (from_dimension in ('mass', 'volume', 'count'));
alter table units drop constraint units_dimension_check,
  add constraint units_dimension_check check (dimension in ('mass', 'volume', 'count'));
