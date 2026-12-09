-- migrate:up

-- Pictures (Kishan, 9 Dec 2026): a person shows an avatar from a fixed set, or a photo of
-- themselves, as the principal allows (tenant_settings `profile.picture`). A photo is an optional
-- purpose with its own consent ('profile_photo'): a student under 18 needs their parent's letter
-- too. The photo is a `media` row of its own kind; the avatar a key on the profile.
alter table user_profiles
  add column avatar text check (
    avatar in (
      'curry', 'dumpling', 'noodles', 'salad', 'cake', 'cupcake', 'croissant', 'pizza',
      'chilli', 'lemon', 'avocado', 'doughnut', 'cheese', 'carrot', 'cookie', 'watermelon'
    )
  );

alter table media drop constraint media_kind_check;
alter table media add constraint media_kind_check check (
  kind in (
    'dish_photo', 'selfie', 'consent_scan', 'pdf_export', 'share_image', 'tenant_logo',
    'tenant_icon', 'data_export', 'profile_photo'
  )
);

alter table consent_entries drop constraint consent_entries_purpose_key_check;
alter table consent_entries add constraint consent_entries_purpose_key_check check (
  purpose_key in (
    'privacy_notice', 'social_sharing', 'showcase_name', 'selfie_attendance', 'location_check',
    'core_use_minor', 'profile_photo'
  )
);

-- migrate:down
delete from consent_entries where purpose_key = 'profile_photo';
alter table consent_entries drop constraint consent_entries_purpose_key_check;
alter table consent_entries add constraint consent_entries_purpose_key_check check (
  purpose_key in (
    'privacy_notice', 'social_sharing', 'showcase_name', 'selfie_attendance', 'location_check',
    'core_use_minor'
  )
);
delete from media where kind = 'profile_photo';
alter table media drop constraint media_kind_check;
alter table media add constraint media_kind_check check (
  kind in (
    'dish_photo', 'selfie', 'consent_scan', 'pdf_export', 'share_image', 'tenant_logo',
    'tenant_icon', 'data_export'
  )
);
alter table user_profiles drop column avatar;
