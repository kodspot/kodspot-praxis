-- migrate:up

-- One sheet, one record (audit A6, 25 Dec 2026): a delivery, wastage, a count or what is given
-- out for a function carries the id its sheet made when it opened, so Save pressed again after a
-- lost answer finds the first and records nothing more. Older entries have none.
alter table stock_bills add column client_id uuid;
create unique index stock_bills_client on stock_bills (tenant_id, client_id)
  where client_id is not null;
alter table stock_entries add column client_id uuid;
create unique index stock_entries_client on stock_entries (tenant_id, client_id, ingredient_id)
  where client_id is not null;

-- migrate:down
drop index stock_entries_client;
alter table stock_entries drop column client_id;
drop index stock_bills_client;
alter table stock_bills drop column client_id;
