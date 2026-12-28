-- migrate:up
-- A dish photo taken down by staff (audit A35): the student is told, with the reason.
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided',
    'function_awaiting', 'function_decided', 'function_assigned', 'function_changed',
    'photo_taken_down'));

-- migrate:down
delete from notifications where type = 'photo_taken_down';
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided',
    'function_awaiting', 'function_decided', 'function_assigned', 'function_changed'));
