-- migrate:up

-- Phase 5 (J5.4): the professor extends or reopens a session's photo upload window. The window
-- ends at starts_at plus upload_window_minutes, or at upload_extended_until if that is later.
alter table activity_sessions add column upload_extended_until timestamptz;

-- migrate:down
alter table activity_sessions drop column upload_extended_until;
