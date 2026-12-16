-- migrate:up

-- The staff dashboard's newest dish photos (Kishan, 16 Dec 2026): read newest first without
-- sorting every photo the college ever took.
create index media_dish_photos_recent on media (tenant_id, created_at desc)
  where kind = 'dish_photo' and status = 'ready';

-- migrate:down
drop index media_dish_photos_recent;
