# Data model

The single description of what is stored and why. The schema itself lives only in `packages/db` as SQL migrations. Check this file before adding any table, enum or column, and update it in the same change, including the PII class. Last updated 3 Dec 2026.

## 1. Rules

- One schema source: `packages/db/migrations/*.sql`, applied by `packages/db/src/migrate.ts` (dbmate only on the PC, for new files, rollback and the dump; ADR-0015, amendment of 21 Dec 2026). `schema.sql` and the TypeScript types are generated from the database.
- No duplicate tables, enums or concepts. Extend an existing concept before adding a new one.
- Repeating concepts are modelled once: one status history, one session concept, one media table, one settings table.
- Every tenant table has `tenant_id` and forced row-level security. The app connects as a role that cannot bypass it.
- Keys are UUIDv7. Times are `timestamptz` in UTC and shown in the tenant's time zone (Asia/Kolkata by default).
- Quantities are a number plus a unit. Money, if costing is added, is integer paise.
- Migrations are append-only. Each has a down step or a written rollback note. A migration that has run is never edited.
- Soft delete only where undo is needed. Personal data gets real erasure.

## 2. Conventions for every tenant table

| Column | Type | Note |
|---|---|---|
| `id` | `uuid` primary key, default `uuidv7()` | Offline-created rows carry a client-made UUIDv7 |
| `tenant_id` | `uuid` not null, default `current_tenant_id()` | Never passed by application code |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` set by trigger |

- Each table has `unique (tenant_id, id)`. Foreign keys to another tenant table are composite, `(tenant_id, <ref>_id)`, so a row cannot point at another tenant's row.
- Names: tables plural snake_case, foreign keys `<thing>_id`, booleans `is_` or `has_`, times `_at`, dates `_on`.
- Statuses are `text` with a `check` constraint. The allowed values are constants in `packages/shared`.

## 3. Tenancy and row-level security

```sql
create function current_tenant_id() returns uuid language sql stable as
$$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

alter table work_records enable row level security;
alter table work_records force row level security;
create policy tenant_isolation on work_records to praxis_app
  using (tenant_id = current_tenant_id())
  with check (tenant_id = current_tenant_id());
```

- The tenant-aware pool sets `app.tenant_id` on every connection checkout, from the request context. No tenant in context means no rows.
- Database roles: `praxis_owner` (migrations only, `BYPASSRLS`), `praxis_app` (runtime, `NOBYPASSRLS`, no DDL), `praxis_platform` (super-admin CLI only, separate credentials, `BYPASSRLS`). Policies name `praxis_app` only.
- Every tenant table gets its policy from one procedure, `apply_tenant_policy(table)`, so they cannot drift.
- Global tables with no `tenant_id`, on the test's allow-list: `permissions`. Read-only for `praxis_app`.
- `tenants` uses `id = current_tenant_id()`. Host-to-tenant lookup before any tenant is known goes through the `resolve_tenant(host)` function.
- A test reads the Postgres catalog and fails if any other table lacks `tenant_id`, forced RLS or a tenant policy.
- Record-level rules (own records, own batches) are enforced by `can()` in application code, not by RLS.

## 4. Tables

### Tenancy and configuration

| Table | Holds | Key columns |
|---|---|---|
| `tenants` | One row per college, plus one `platform` row for KodSpot | `kind`, `name`, `short_name`, `slug`, `status`, `timezone` |
| `tenant_domains` | Host names that map to a tenant | `host` unique, `is_primary` |
| `tenant_branding` | Logo, header, icons, app name, accent colour, PDF header text. One row per tenant; `tenant_id` is the key. The principal sets the app name and the logo (a `tenant_logo` JPEG, flattened on white and trimmed; the app's icons are made from it) and renames the college through `set_college_names()`, the one way the app may change `tenants.name` and `short_name` (ADR-0030). | `logo_media_id`, `header_media_id`, `app_name`, `accent_color`, `pdf_header_text` |
| `tenant_settings` | Module toggles and every configurable default. Keys in use: `ai.enabled`, `ai.daily_limit`, `ai.monthly_stop_paise`, `marking.enabled`, `marking.show_rating`, `marking.show_marks`, `marking.marks_max`, `attendance.window_minutes`, `attendance.auto_minutes` (Phase 15g), `attendance.user_verification`, `attendance.location`, `attendance.latitude`, `attendance.longitude`, `attendance.radius_m`, `attendance.selfie`, `sharing.reviewed_only`, `journal.per_hour`, `showcase.picks_per_dish`, `practical.picking_minutes` (Phase 15e), `appearance.default_theme` (Phase 15h), `privacy.minor_parent_letter` (ADR-0029, off by default), `functions.enabled` and `functions.number_prefix` (Phase 23a), `functions.print_notes` (the lines at the foot of a printed prospectus, Phase 23c), `erasure.statutory_hold_days`, `retention.after_course_days`, `profile.gender`, `profile.phone`, `profile.guardian`, `profile.blood_group` (each `required`, `optional` or `hidden`), `profile.picture` (`avatars`, `avatars_and_photo` or `photo`; defaults in `packages/db/src/settings.ts`) and `records.photos_per_dish` (in the photos module) | `key`, `value jsonb`, `updated_by`; primary key `(tenant_id, key)` |

### People and access

| Table | Holds | Key columns |
|---|---|---|
| `users` | Every person in a tenant | `email`, `name`, `urn` (kept in one form: capitals, no spaces or invisible marks, plain letters; audit A10), `date_of_birth`, `minor_until` (computed from the date of birth), `age_confirmed_at` (when the date of birth was given, or the student said they are 18 or over; empty for a student added without one, who is asked at first sign-in; Phase 17c), `status`, `must_change_password`, `deletion_scheduled_for`, `retention_stage` (0, 1 or 2: the course-end warnings given) and `retention_warned_at`, `last_processed_at`; for the auth library: `email_verified`, `image` (never used), `two_factor_enabled` |
| `user_profiles` | What a college asks of a person beyond name, email and URN (Kishan, 9 Dec 2026): one row once anything is given. The principal makes each group required (asked of students before they start; staff are never stopped), optional or hidden (neither asked for nor shown; what was given is kept). The guardian's contact is asked of students only. Read by the person, the principal and the professors who teach the student; erased with the person, not archived | `user_id` (with the college, the primary key), `gender` (female, male, other, prefer_not_to_say), `phone` and `guardian_phone` (7 to 15 digits, + allowed first), `guardian_name`, `guardian_relation` (mother, father, guardian, other), `blood_group` (A+ to O-, or unknown), `avatar` (one of 16 food emoji keys, or none) |
| `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_passkeys`, `auth_two_factors` | Tables owned by the auth library, renamed with the `auth_` prefix and snake_case columns | `auth_sessions.last_seen_at`, `last_strong_auth_at` and `last_passkey_auth_at` (a passkey sign-in, the attendance check) are ours |
| `auth_code_uses` | Ours: each authenticator code that passed, as the SHA-256 of the person's id and the code, so it is not taken twice within 90 seconds (ASVS V6.5.1) | Primary key (college, person, hash) lets one of two at once through |
| `auth_sign_in_attempts` | Failed sign-ins per email, for delays and the temporary lock; a device that signed in to the account before has a row of its own (audit A27) | `email_hash` (SHA-256 of the lower-cased email; for a known device, SHA-256 of the device's random id and the email, which cannot be tied to the person without the device's cookie), `window_started_at`, `window_failures`, `consecutive_failures`, `locked_until` |
| `device_change_requests` | A student on a new phone asks to mark attendance from it (Phase 17d, Kishan, 15 Dec 2026): the new phone's public key, so whoever approves sets up exactly that phone. One open request per student; a newer one replaces it. The principal or a professor of the student's batch approves (the old phone released, the new one bound, in one step) or declines | `user_id`, `public_key` (JWK), `key_thumbprint`, `status` (`pending`, `approved`, `declined`, `replaced`), `requested_at`, `decided_by`, `decided_at` |
| `user_devices` | The one phone a student marks attendance from (J6.4): the public half of a key made on the phone (ECDSA P-256, the private half never leaves it). One active per student and one student per key; a release by staff sets `revoked_at` | `user_id`, `public_key` (JWK), `key_thumbprint` (RFC 7638), `bound_at`, `revoked_at`, `revoked_by` |
| `push_subscriptions` | A browser's web push subscription (ADR-0019), at one of the browsers' own push services only. It lives as long as the sign-in it was made in (`session_id`, deleted with the session). A browser belongs to the last person to subscribe on it; a person keeps their newest 5. The row is deleted, nothing kept, on turning off, signing out, a revoked or expired session, or the push service answering that it is gone | `user_id`, `session_id`, `endpoint` (https, a known push service), `p256dh` (a P-256 point), `auth`, `last_pushed_at` |
| `permissions` | Global list of action keys, synced from code at deploy | `key` primary key, `module`, `description` |
| `roles` | Roles per tenant: principal, professor, student, stores_manager (Phase 21), chef (Phase 23), later more | `key`, `name`, `is_system` |
| `role_permissions` | Which actions a role has | `role_id`, `permission_key` |
| `user_roles` | Which roles a person has, optionally scoped | `user_id`, `role_id`, `scope_type`, `scope_id`, `valid_until` |
| `user_permission_grants` | Per-person allow or deny, such as catalogue editing | `user_id`, `permission_key`, `effect`, `granted_by`, `valid_until`, `revoked_at` |

`users.email` is stored lower-case and is unique per tenant. `users.urn` is unique per tenant where set. `date_of_birth` is stored only while the person is under 18.

### Academic structure

| Table | Holds | Key columns |
|---|---|---|
| `programmes` | A degree programme. Its code is kept in capitals and compared so (audit A52; one kept before that in another case is left only where it would clash) | `name`, `code`, `duration_semesters` |
| `batches` | A year-batch of a programme | `programme_id`, `name`, `start_year`, `course_ends_on`, `status` |
| `terms` | One semester of one batch; two of a batch never share a day (checked by the API under the batch's row lock, audit A29) | `batch_id`, `semester_no`, `starts_on`, `ends_on` |
| `subjects` | A syllabus subject. Its code is kept in capitals, as a programme's is (audit A52) | `programme_id`, `semester_no`, `code`, `name` |
| `syllabus_items` | The dishes a subject covers, replaced as a whole. A session that allows another dish lets students pick from its subject's list. | `subject_id`, `dish_id`, `position` |
| `batch_members` | Who belongs to a batch, students and faculty alike. A change of batch closes the old row and opens a new one, so the history stays. A student has at most one open row. Faculty membership is per batch: a teacher has at most one open row per batch, and `subject_id` names their main subject there (optional). | `batch_id`, `user_id`, `member_kind`, `subject_id`, `joined_on`, `left_on` |

### Catalogue

| Table | Holds | Key columns |
|---|---|---|
| `units` | Units with conversions. Each college has its own; the defaults (g, kg, ml, l, tsp, tbsp, cup, pc, dozen, bunch, sprig, pinch) are added when a college is made and after each migration. A bunch, a sprig and a pinch are each a kind of their own (audit A4, 25 Dec 2026): none converts to pieces or to another; a store converts them per ingredient. | `code` unique per college, `name`, `dimension` (mass, volume, count, bunch, sprig, pinch), `to_base_factor` (to g, ml, piece, or the one bunch, sprig or pinch) |
| `ingredients` | Ingredients and materials (`kind`: `ingredient` for dishes, `material` for activities such as plates and chairs; ADR-0028). A name or alias is used once per college across both (checked under a per-college lock; J2.1). | `kind`, `name`, `normalized_name` (lower case, single spaces) unique per college, `aliases text[]` (normalized the same way), `default_unit_id`, `category`, `status` |
| `ingredient_requests` | A student's request for a missing ingredient, made when they leave a name field the catalogue does not know (not while typing). A student has at most 20 open requests that a record still uses; and makes at most 60 in a day, used or not, so removing lines does not reset the count (audit A89); past either, the name stays plain text and the editor says why. One open request per name in a college: a second student's line joins it. The queue lists only requests some record still uses. Resolved by adding the item (`approved`), pointing at one already there (`merged`) or turning it down. | `requested_by`, `name`, `normalized_name`, `status`, `resolved_by`, `resolved_ingredient_id`, `resolved_at`, `note` |
| `ingredient_rates` | The college's rate for an ingredient, a price for a pack ("₹95 for 200 g"), in a unit of the ingredient's kind (Phase 15b). Rows are only added: the newest of the kind of unit the ingredient is kept in is the rate in use (one of another kind, set before its unit changed kind, is none; audit A62), the rest are its history. A sheet line copies the rate it uses, so a new rate changes no sheet. | `ingredient_id`, `price_paise`, `pack_quantity`, `pack_unit_id`, `set_by`, `created_at` |
| `courses` | A college's courses, in the order a menu is served (Phase 15c): the Indian sequence by default (appetiser to dessert, then beverages with hot, cold non-alcoholic and cold alcoholic below it). One level below a course at most. A course the college does not offer (`is_offered` false; cold alcoholic by default) is shown, as the syllabus has it, and the practical planner refuses its dishes on a menu (Phase 15d). Defaults carry a `key`; the sync after each migration adds a missing default and never changes or removes one. The principal adds, renames, reorders and switches off courses (`catalogue.courses`, each change after a fresh check; Phase 17b); a default is switched off, never removed, and a course of the college's own is removed only while no dish, menu or course below it uses it. | `key` (unique per college, defaults only), `name`, `parent_id`, `position`, `is_offered` |
| `dishes` | Dishes and activities (`kind`: `dish` or `activity`, ADR-0028; an activity has a procedure, covers and materials, never cooking time or temperature) with defaults. Its course, the college's standard method (the reference a sheet copies when made) and preparation time (Phase 15c). Its code is kept in capitals and compared so, on the screen and in an import (audit A52; one kept before that in another case is left only where it would clash). | `kind`, `name`, `code`, `base_pax`, `cooking_time_min`, `temperature_c`, `portion_size`, `portion_unit_id`, `status`, `course_id`, `method`, `prep_time_min` |
| `dish_revisions` | Every saved version of a dish's recipe, as saved, with who saved it (null for an import run by the platform): who changed a shared recipe, and what it was (Phase 15c). | `dish_id`, `changed_by`, `snapshot` (the dish and its lines as JSON), `created_at` |
| `dish_ingredients` | A dish's default lines, replaced as a whole when the dish is edited. Records copy them when made, so editing a dish changes no record (J2.4). Because the lines get new ids on every save, nothing points at a dish line: a record line keeps its own copy (decided 5 Dec 2026, Phase 2 review). | `dish_id`, `ingredient_id`, `quantity`, `unit_id`, `mise_en_place`, `position` |

### Sessions and records

| Table | Holds | Key columns |
|---|---|---|
| `stores` | A college's stores, where its ingredients are kept (Phase 21b). One is the main store (`is_default`): made when the stores are turned on, never archived, used by a lab with no store of its own and by a practical with no lab. A name is used once among a college's active stores. Archived, never deleted. | `name`, `is_default`, `status` |
| `store_managers` | Who keeps a store beside the principal (Phase 21b): any number per store, each holding `stores.manage` (the Stores Manager role, or a professor's grant). Replaced as a whole by the principal. | `store_id`, `user_id`, `added_by` |
| `stock_bills` | One delivery to a store (Phase 21c): the day it came, and the supplier and bill number if any. Only added. | `store_id`, `received_on`, `supplier`, `bill_no`, `created_by`, `client_id` (audit A6) |
| `stock_entries` | A store's register (Phase 21c): every change of an ingredient's stock, only ever added (the app may neither change nor remove one; `clear_demo_stock()` clears a demo college's on demo:reset). `kind` is `received` (a bill's line, with what was paid), `wastage` (with its reason), `count` (the change a count of the shelf made; or, made by no person and naming the practical, dish and team, a count's share of a practical's later usage: when a shelf count since the practical started already took it in, the opposite of the `used` entry beside it, its reason naming the count, so the stock stays as counted, audit A7, ADR-0033; only practical entries have no `created_by`) `correction` (undoes one entry, once, with its reason) `used` (Phase 21d: what a team of a practical used, the change since its last count; names the session, dish and team number and no person: `created_by` is null; written when a sheet is submitted or returned, a student moves team, or the practical is cancelled or moved to another lab, ADR-0033), `issued` (Phase 24: what a store gave out for a function, at the weighted average) or `returned` (what came back from it, at what that function's issues of it cost, never more than is out); both name the function (`function_id`), never its customer. What a function cost the stores is the sum of its entries not undone by a correction. `quantity` is the signed change in the ingredient's base unit (g, ml or pieces, from its default unit's kind) and `value_paise` the signed change of value: what was paid coming in, the weighted average going out. The stock is the sum of the entries. A delivery to stock at or below nothing sets the value at its own price; a count may state what the stock is worth, and must where nothing was ever received (audit A5). | `store_id`, `ingredient_id`, `kind`, `quantity`, `value_paise`, `entered_quantity`, `entered_unit_id`, `price_paise`, `bill_id`, `corrects_id`, `reason`, `created_by`, `session_id`, `dish_id`, `team_no`, `function_id`, `client_id` (the id the sheet made when it opened: sent again, nothing more is recorded; audit A6) |
| `ingredient_conversions` | How an ingredient kept in one kind of unit is used in another (Phase 21d): "1 piece of onion is 100 g". `factor` is the ingredient's own base unit in one base unit of `from_dimension`. One per ingredient and kind; set by whoever keeps a store, audited. Setting it counts the sheets waiting for it a round at a time (about 200 teams, whole practicals' days, the newest first; audit A74): `pending_before` is where the last round stopped (the practicals before that day are still to count; `infinity` before the first round), null once all are counted. | `ingredient_id`, `from_dimension`, `factor`, `set_by`, `pending_before` |
| `kept_team_usage` | A team of a practical whose usage the stores keep as recorded (audit A17, ADR-0033): one of its counted sheets went with an erased student, so its usage can no longer be worked out from its sheets. Written by the erasure; a count of its sheets changes nothing, no one joins or leaves it, and no new team takes its number. Names no person. Never changed; cleared with a demo college. | `session_id`, `dish_id`, `team_no` |
| `store_items` | The least a store should keep of an ingredient (Phase 21e), in its base unit; below it the ingredient is marked low. One per store and ingredient, set by whoever keeps the store. | `store_id`, `ingredient_id`, `min_quantity`, `set_by` |
| `labs` | A college's kitchens and labs, where practicals are held (Phase 15d). A name is used once per college, whatever its case. Archived, never deleted. Its attendance poster's code (ADR-0027) is kept as it is (it is printed); replacing the poster gives a new one. | `name`, `status`, `poster_code`, `store_id` (Phase 21b: the store its practicals draw from; null, the main store) |
| `lab_screens` | A lab's own screen (ADR-0026, Phase 15g): a device paired once with a one-time code (kept hashed, 15 minutes) that then shows only that lab's attendance code and counts, by a token of its own (kept hashed). A new token is offered every minute and takes over only when the device sends it back (a lost answer costs nothing); the one it replaced is accepted for 30 seconds more, and becomes current again if the current one has been quiet for 90 seconds (a browser restarted from an older cookie file). Replaced tokens and offers are remembered (the last 50, hashed): one coming back means a copied cookie and switches the screen off. Switched off, its tokens and code go. Wrong codes tried in the college while its code waits are counted (`pair_failures`); at 1,000 the code is locked (audit A57). | `lab_id`, `name`, `pair_code_hash`, `pair_expires_at`, `pair_failures`, `token_hash`, `prev_token_hash`, `rotated_at`, `next_token_hash`, `next_offered_at`, `token_used_at`, `spent_token_hashes`, `created_by`, `paired_at`, `last_seen_at`, `revoked_at` |
| `activity_sessions` | One class activity for a batch. The one "session" concept. `scheduled_on` is the college's day and `starts_at` the instant, `ends_at` its optional end; `term_id` is the batch's term covering the day, if any. Made `open`; cancelling archives it. The kind and batch never change. Photos are accepted until `starts_at` plus `upload_window_minutes`, or until `upload_extended_until` when a professor extends or reopens it (J5.4). Phase 15d: held in `lab_id` (optional) for `pax` people; `published_at` is when students see it (null: a draft only staff see, whose `status` is `draft`; a time to come: scheduled; a time gone: published, which it then stays; sessions made before Phase 15d, or by anything that does not choose, count as published when made). Publishing a draft is a `status_events` row (`draft` to `open`); `lab_clash_accepted` records that the planner booked it over another practical in the same lab. | `kind`, `batch_id`, `subject_id`, `term_id`, `scheduled_on`, `starts_at`, `ends_at`, `lab_id`, `pax`, `published_at`, `lab_clash_accepted`, `upload_window_minutes`, `upload_extended_until`, `allow_alternate_dish`, `copied_from_session_id`, `status`, `created_by` |
| `session_items` | The session's menu: up to 40 dishes for a kitchen lab (positions 0 to 39; 6 before Phase 15d); an outside activity may have dishes too, or none (Phase 15h). Each dish keeps its course on this menu, its own pax when it differs from the session's (a new sheet starts at the dish's pax, else the session's, else the recipe's base pax), the most students who cook it together (`team_size`: 3 unless the planner sets another; empty means no limit, as on every menu before Phase 15d and on a menu sent as a list of dishes) and a staff note for this session. Replaced as a whole, except that a dish a student has started stays. Its team size is its places (Phase 15e): students take them one at a time by starting a sheet, so the count of the dish's sheets is the places taken; staff may put a student on a dish past them. | `session_id`, `dish_id`, `position`, `course_id`, `pax`, `team_size`, `note` |
| `work_records` | One student's sheet for one dish or activity (`kind`: `food_production` or `activity`, ADR-0028: an activity's lines are the materials used and are never costed; its method is the procedure followed). The one "record" concept. | `kind`, `session_id`, `student_id`, `dish_id`, `team_no` (Phase 21a: students with one number on a dish of a practical cooked it together; 1 to 40; a student cooking alone has a number to themselves; the stores will count a team's ingredients once), `sheet_no`, `record_on`, `semester_no`, `pax`, `cooking_time_min`, `temperature_c`, `dish_name`, `menu_names` (the practical's menu, dish names only, as it was at submission, for the printed sheet; null on sheets submitted before audit A65, which print today's menu), `method`, `notes`, `yield_portions`, `portion_size`, `portion_unit_id`, `status`, `submitted_at`, `signoff_name`, `is_late`, `return_note`, `returned_at`, `base_pax`, `reference_method` (the dish's standard method as it was when the sheet was made, Phase 15c), section versions `header_version`, `lines_version`, `method_version`, `notes_version`, `costing_version` (how its amounts were worked out; a later formula from the college comes as a new version, and older sheets keep theirs) |
| `record_ingredient_lines` | The student's own copy of the ingredient table. `base_quantity` is the dish's quantity at its base pax, which scaling starts from, in `base_unit_id`; a line the student changed by hand (`is_manual`) is left alone until the student takes the suggestion back ("Use suggested", Phase 15a), when it follows the pax again in the recipe's unit. A free-text line is typed text, or waits on a request (`request_id`) until it links to a catalogue item; deleting a decided request leaves the text. A quantity always has its unit. A removed line is a tombstone. Costing (Phase 15b): the line keeps its own rate (`rate_price_paise` for `rate_quantity` of `rate_unit_id`, and `rate_source`: college, blinkit, market, shop or other), copied from the college's rate when the record is made and changed by the student before submitting; `is_unpriced` marks a line that needs no price (to taste); `amount_paise` is worked out by the server with the shared costing (`packages/shared/src/costing.ts`) after every change, so the screen, the review and the PDF show the same rupees. | `record_id`, `ingredient_id`, `ingredient_name`, `request_id`, `quantity`, `base_quantity`, `base_unit_id`, `unit_id`, `mise_en_place`, `position`, `is_manual`, `version`, `removed_at`, `rate_price_paise`, `rate_quantity`, `rate_unit_id`, `rate_source`, `is_unpriced`, `amount_paise` |
| `record_revisions` | Older text kept: after a conflict (two devices changed the same method or notes: the newest wins, ADR-0004 rule 4; `reason` `conflict`), the method and notes as a record was returned for correction (`reason` `returned`), and the text a student replaced by putting an earlier version back (`reason` `restored`, audit A22). The student reads them on their sheet (newest first) and puts one back; the API also answers the professors of the batch, but no screen of theirs shows them. A section keeps the newest 20 `conflict` and `restored` ones together | `record_id`, `section`, `content`, `reason` |
| `media` | Every upload and generated file. The one media table. | `kind`, `owner_user_id`, `entity_type`, `entity_id`, `object_key`, `content_type`, `byte_size`, `sha256`, `variants jsonb`, `credit_text`, `position`, `captured_at`, `synced_late`, `status`, `delete_after` |

`work_records` is unique on `(tenant_id, student_id, session_id, dish_id)`. `media.kind` is one of `dish_photo`, `selfie`, `consent_scan`, `pdf_export`, `share_image`, `tenant_logo`, `tenant_icon`, `data_export`, `profile_photo` (a person's photo as their picture: one 512 px square, re-encoded with no metadata, shown only while its consent holds; replaced or removed at once). The kind decides the key prefix and the lifecycle rule. All files are in S3 Mumbai (ADR-0017). A dish photo taken inside the upload window but synced after it is kept with `synced_late` set, for the professor. For a `pending` photo, `created_at` is when its upload was last asked for: it counts toward the dish's limit for the 15 minutes its upload address lives, and asking again for an expired one checks the limit and moves `created_at` to that moment.

### Functions

| Table | Holds | Key columns |
|---|---|---|
| `functions` | A function the college caters for a customer (Phase 23a, ADR-0032): the paper prospectus, one row. Belongs to no batch. Its number is one run per college and year (`number_year`, `number_seq`), given when made, with the `functions.number_prefix` setting of that moment kept as `number_prefix` (a later prefix never renumbers it; audit A40). The venue is a lab (`lab_id`) or words (`venue`), never both; `lab_clash_accepted` records that it was booked over a practical or another function. `permitted` is what the principal permitted (date, times, venue, price, nature, most guests, and from audit A42 the booking party's name, which a permission given before it does not hold and is then not compared), kept while that permission stands: a change to any of them sets the status back to `awaiting`, and a refusal, withdrawal or cancellation clears it. Of the customer's ID card only `id_copy_collected` is kept. Cancelled, never deleted. | `number_year`, `number_seq`, `number_prefix`, `status`, `nature`, `party_name`, `bill_to`, `booked_by`, `party_mobile`, `id_copy_collected`, `payment_mode`, `price_paise` (per head), `held_on`, `starts_at`, `ends_at`, `booked_on`, `lab_id`, `venue`, `lab_clash_accepted`, `seating`, `pax_min`, `pax_max`, `service`, `vips`, `special_arrangements`, `entrance_exit`, `visitor_book`, `flowers`, `other_arrangements`, `note`, `in_charge_id`, `created_by`, `permitted jsonb`, `permitted_by`, `permitted_at` |
| `function_items` | A function's menu (up to 80 lines), replaced as a whole. A line is a dish chosen from the Catalogue (`dish_id`, whose name it takes; Phase 24) or words; a line in words that names a dish is linked to it (Phase 23b). `course_id` is the course it is served in (a dish's own unless said), so the menu and the paper read course by course; `pax` is for how many guests it is cooked when that is not all of them. Lines written before Phase 24 have neither. | `function_id`, `position`, `name`, `dish_id`, `course_id`, `pax` |

| `function_duties` | What people do at a function (Phase 23b): the college's own list, made with nine defaults the first time it is read. `is_kitchen` marks the duties told of menu changes and shown what the menu needs. A name is used once among the active ones. Archived, never deleted. | `name`, `is_kitchen`, `position`, `status` |
| `function_assignments` | Who is on a function, staff or student, each once with one duty (Phase 23b). `seen_at` is when the person last said they had read it, compared with `functions.changed_at`. The closing (Phase 23d) fills `outcome` (`worked` or `absent`), `hours`, `confirmed_by` and `confirmed_at`, and keeps the duty's name of that day as `duty_name`, so a duty renamed later leaves the person's record and the reports as they were (audit A65). Never attendance: it counts towards no percentage. Erased with the person (kept in the locked archive), and in their access bundle. | `function_id`, `user_id`, `duty_id`, `duty_name` (60), `added_by`, `seen_at`, `outcome`, `hours`, `confirmed_by`, `confirmed_at` |
| `function_updates` | What happened to a function's plan, only ever added (Phase 23b): a change the server wrote (`terms`: date, time, venue; `menu`; `team`, as counts and never names) or a planner's `note`. `audience` says who reads it beside those who plan: `planners`, `kitchen` or `team`. The app may not change or remove one; at a person's erasure `erase_function_notes()` blanks the notes naming them by full name or URN (audit A48). | `function_id`, `kind`, `body` (500), `audience`, `author_id` |
| `function_versions` | An issued version of a function's prospectus (Phase 23c): the paper's fields as they were, in words, frozen as `snapshot`, with staff as ids and, from audit A65, their names of that day (`inChargeName`, `permittedByName`, `issuedByName`; a version issued before prints today's names), and no team, so a version holds nothing of a student. At a staff member's erasure `erase_function_version_names()` (security definer) turns their name in it to "Erased person"; the paper keeps its date. The app may add a version and set the signed-copy tick (`signed_at`, `signed_by`), nothing else: update and delete are revoked but for those two columns. Versions number from 1 per function. | `function_id`, `version_no`, `snapshot jsonb`, `issued_by`, `issued_at`, `signed_at`, `signed_by` |

`functions.changed_at` is when the date, time, venue or menu last changed; `functions.actual_pax` is how many guests came, set at closing.

A function is cancelled, never deleted: no role may delete one, so its issued versions and updates cannot go with it; `clear_demo_functions()` (security definer) removes a demo college's on demo:reset. `stock_bills`, `stock_entries`, `function_versions` and `function_updates` are append-only for the super-admin role as well as the app (database grants; audit A80), except that the app may set and clear who ticked an issued version as signed, and when (`signed_by`, `signed_at`).

### Assessment

| Table | Holds | Key columns |
|---|---|---|
| `assessments` | A professor's review of a record. One per record; every save (draft, sign-off, change after sign-off) bumps `version`, and a save from an older version is refused; the audit log keeps the old and new values (J7.5). `marks_max` is the scale the marks were given on and stays with them when the college changes its maximum | `record_id`, `assessor_id`, `rating`, `marks_awarded`, `marks_max`, `feedback`, `status`, `signed_off_at`, `signoff_name`, `version` |
| `assessment_components` | Parts of an assessment. Empty today; rubric rows later. | `assessment_id`, `label`, `marks_awarded`, `marks_max`, `comment`, `position` |

### Attendance

| Table | Holds | Key columns |
|---|---|---|
| `attendance_windows` | One live QR window; one open per session. The secret is encrypted (AES-256-GCM with a key derived from `DATA_ENCRYPTION_KEY`, bound to the window id; ADR-0008) and cleared when the window is closed, found past its time, or found sealed under an earlier key (it is then closed) | `session_id`, `opened_by` (null when a lab's own screen opened it), `lab_screen_id` (that screen; one of the two is always set), `opened_at`, `closes_at`, `closed_at`, `secret_encrypted`, `step_seconds`, `options jsonb` (`userVerification`, `location`, `selfie`, from the college's settings at opening) |
| `attendance_entries` | One student's attendance for a session. A scan makes it once; a correction by hand needs a reason, and every change is in `status_events`. `flags`: `not_verified`, `location_outside`, `location_unknown`, `no_selfie_consent`, `no_selfie` (none sent, or it could not be read or kept), `device_rebound`, `typed_code` (the six digits typed, not the QR code read). `method`: `scan` (the rotating code), `poster` (a lab's printed poster, ADR-0027: no `window_id`), `manual`. The selfie's row may be deleted after its 7 days; `selfie_media_id` is then set to null and the entry stays | `session_id`, `window_id`, `student_id`, `status`, `method`, `marked_at`, `device_id`, `is_user_verified`, `location_result`, `selfie_media_id`, `flags text[]`, `corrected_by`, `correction_reason` |

`attendance_entries` is unique on `(tenant_id, session_id, student_id)`.

### Communication

| Table | Holds | Key columns |
|---|---|---|
| `announcements` | What the principal publishes (J10). Publishing copies it into each recipient's `notifications` in the same transaction; those copies are the record of who got it and who read it. The audience is everyone (invited or active, not the author), one role, or one batch (its students and professors) | `author_id`, `title` (120), `body` (2,000), `audience_type` (`everyone`, `role`, `batch`), `audience_role_id`, `audience_batch_id`, `published_at` |
| `notifications` | Each person's inbox. A read receipt is `read_at` on the row. `type` is `record_reviewed`, `record_returned`, `export_ready`, `export_failed`, `announcement`, `rights_raised` and `rights_due` (to the principal), `rights_updated` (to the person), `device_change_requested` (to the principal and the student's professors; the pushed title names no one) and `device_change_decided` (to the student; Phase 17d), `function_awaiting` (to whoever permits functions: one waits, or a permitted one changed) and `function_decided` (to its planner: permitted, refused, withdrawn, cancelled; neither names the customer; Phase 23a), `function_assigned` (to a person put on a function, given another duty or taken off) and `function_changed` (to its team: a new date, time or venue, a new menu for the kitchen, a note, confirmed, not permitted, cancelled; Phase 23b), `retention_warning` (to a student whose records go a year after their course ended), or `photo_taken_down` (to a student whose dish photo staff took down, the reason as its body; audit A35); a rights entry never holds the person's name or words; an announcement's copy has `source_announcement_id`, one per person. `pushed_at` is set once one of the person's browsers took the push, or none was left to try. | `user_id`, `type`, `title`, `body`, `link`, `source_announcement_id`, `pushed_at`, `read_at` |
| `email_messages` | Delivery state of sent mail. No body is stored. A hard bounce or a complaint that SES reports (`/email-events`) sets `status` to `bounced` or `complained` and `bounced_at`. `template` is `invite`, `deletion_notice`, `password_reset`, `password_changed`, `passkey_added`, `second_step_reset`, `retention_first` or `retention_last` | `user_id`, `requested_by`, `template`, `status`, `provider_message_id`, `error`, `sent_at`, `bounced_at` |
| `invites` | A single-use invite link for a new person (J1.2). Only a SHA-256 hash of the token is stored; the link lives 7 days. | `user_id`, `token_hash`, `expires_at`, `used_at`, `created_by` |

### Showcase, exports, sharing

| Table | Holds | Key columns |
|---|---|---|
| `showcase_picks` | A reviewed record chosen as one of the best of its dish in its batch (J11.1), up to `showcase.picks_per_dish` (3). Other batches' students see its ready dish photos and the caption only (J11.5); the student's name only while their `showcase_name` consent is on, read each time (J11.3). Removing a pick deletes the row; erasing the record deletes it too (J11.4) | `record_id` (unique), `dish_id`, `source_batch_id`, `picked_by`, `caption` (200), `position` |
| `erasure_archive` | The locked archive of an erased person's data while `erasure.statutory_hold_days` lasts (ADR-0021). The app role may add and delete rows and read only `id`, `user_id`, `erase_after`, `object_keys`, never `payload` | `user_id`, `erase_after`, `payload jsonb`, `object_keys` |
| `pdf_exports` | A journal export job and its file (J8). `template_key` is `mise`, `pass` or `glasshouse`; a ready file is kept 30 days, and a file past `expires_at` is shown as expired whether or not the clean-up has run | `user_id`, `template_key`, `options jsonb`, `status`, `media_id`, `sha256`, `page_count`, `byte_size`, `error` (words for the student, never a stack trace), `expires_at` |
| `pdf_export_items` | The records in an export | `export_id`, `record_id`, `position` |
| `share_events` | One share of a dish (J9.5), logged when the student's phone reports it shared or saved. The caption is never sent or stored; the picture is made on request and not kept (ADR-0020). `platform` is checked against the platform rules in `packages/shared` | `user_id`, `record_id`, `platform`, `template_key` (`mise`, `pass`, `glasshouse`), `method` (`native` or `download`), `with_name` |

### Compliance and operations

| Table | Holds | Key columns |
|---|---|---|
| `consent_entries` | Append-only consent ledger. For an adult, their own newest entry per purpose decides; for a minor, the newest parent entry must give consent and the student must not have switched it off (PRIVACY.md section 4). | `user_id`, `purpose_key`, `action`, `given_by`, `method`, `notice_version`, `recorded_by`, `letter_on`, `is_letter_verified`, `scan_media_id` |
| `rights_requests` | Access, correction, erasure and grievance requests (PRIVACY.md section 6). Raised by the person, or by the principal for them (`raised_by` differs). Answered within 90 days (`due_at`); `warned_days` records the principal's warnings at 60 and 80. Closed (resolved or rejected) always has `resolution` and `resolved_at`. Kept a year after closing; erasing the person keeps it, pointing at the tombstone. An access request can carry its data bundle: `bundle_status` (`pending`, `ready`, `failed`, `expired`), and when ready its file (`bundle_media_id`, a `data_export` media row) and `bundle_expires_at` (7 days); the request lets go of the file before its row is deleted | `user_id`, `raised_by`, `type` (`access`, `correction`, `erasure`, `grievance`), `details` (10 to 2,000), `status`, `due_at`, `warned_days`, `handled_by`, `resolution` (3 to 2,000), `resolved_at`, `bundle_status`, `bundle_media_id`, `bundle_expires_at` |
| `audit_log` | Append-only, hash-chained record of admin, permission, catalogue, marks and attendance changes. A trigger sets `seq`, `at`, `prev_hash` and `hash`; one writer per tenant at a time, so the chain never forks. | `seq`, `at`, `actor_kind` (`user`, `platform` for the super-admin tools, `system` for jobs; `user` entries always carry an `actor_id` and the others never do), `actor_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `request_id`, `prev_hash`, `hash` (SHA-256 over the previous hash and the row as one JSON array) |
| `status_events` | Every status change of any entity. The one status history. | `entity_type`, `entity_id`, `from_status`, `to_status`, `actor_id`, `reason`, `at` |
| `ai_usage` | AI budget ledger, one row per use. No text is stored. A cache hit costs nothing and does not count against the daily limit. | `user_id`, `feature`, `model`, `input_tokens`, `output_tokens`, `cost_paise` (with fractions of a paisa), `is_cache_hit`, `input_hash` |
| `ai_cache` | Recent AI results by input hash | `input_hash`, `output`, `expires_at` |
| `import_runs` | Bookkeeping for bulk imports, kept even for a dry run | `kind`, `file_sha256`, `status` (dry_run, done, failed), `stats jsonb`, `errors jsonb` (row numbers and messages), `started_by` (null from the super-admin tools) |

`audit_log` has no update or delete grant, and a trigger refuses both. The job queue (pg-boss) keeps its own `pgboss` schema, installed by a migration so the app role needs no schema rights; pg-boss reaches it through the tenant-aware pool. Its tables are global, not tenant tables, so the catalog test does not cover them. Job payloads carry ids only, with the tenant id, and the worker runs each job inside `runWithTenant()`. One exception: a password-reset email job also carries its token, sealed (AES-256-GCM under `DATA_ENCRYPTION_KEY`, bound to its `email_messages` id), because the database keeps only the token's hash (ADR-0014, amended in Phase 13).

## 5. Main relationships

```mermaid
erDiagram
  tenants ||--o{ users : has
  tenants ||--o{ tenant_settings : has
  users ||--o{ user_roles : holds
  roles ||--o{ user_roles : assigned
  roles ||--o{ role_permissions : grants
  programmes ||--o{ batches : has
  batches ||--o{ batch_members : has
  users ||--o{ batch_members : joins
  dishes ||--o{ dish_ingredients : defaults
  ingredients ||--o{ dish_ingredients : used_in
  batches ||--o{ activity_sessions : schedules
  activity_sessions ||--o{ session_items : menu
  dishes ||--o{ session_items : listed
  activity_sessions ||--o{ work_records : produces
  users ||--o{ work_records : writes
  work_records ||--o{ record_ingredient_lines : contains
  work_records ||--o{ assessments : reviewed_by
  assessments ||--o{ assessment_components : split_into
  activity_sessions ||--o{ attendance_windows : opens
  activity_sessions ||--o{ attendance_entries : records
  work_records ||--o{ showcase_picks : picked
  pdf_exports ||--o{ pdf_export_items : includes
  work_records ||--o{ pdf_export_items : exported
  announcements ||--o{ notifications : fans_out
  users ||--o{ consent_entries : gives
```

`media`, `status_events` and `audit_log` point at any entity through `entity_type` and `entity_id`.

## 6. Statuses

One vocabulary in `packages/shared`. Every change writes a `status_events` row.

| Entity | Statuses |
|---|---|
| `users` | `invited`, `active`, `blocked`, `deletion_pending`, `erased` |
| `work_records` | `draft`, `submitted`, `reviewed` |
| `assessments` | `draft`, `signed_off` |
| `activity_sessions` | `draft`, `open`, `closed`, `archived` |
| `attendance_entries` | `present`, `absent`, `late`, `excused` |
| `media` | `pending`, `processing`, `ready`, `rejected`, `taken_down` (a dish photo staff took down, files removed, the reason in `status_events`; audit A35), `deleted` |
| `pdf_exports` | `queued`, `rendering`, `ready`, `failed`, `expired` |
| `ingredient_requests` | `open`, `approved`, `rejected`, `merged` |
| `rights_requests` | `open`, `in_progress`, `resolved`, `rejected` |
| `functions` | `draft`, `awaiting`, `permitted`, `refused`, `withdrawn`, `completed`, `cancelled` |
| Catalogue items, batches | `active`, `archived` |

## 7. Where each starting concept lives

| Concept from the kickoff | Tables |
|---|---|
| Tenants and branding | `tenants`, `tenant_domains`, `tenant_branding` |
| Users, roles, permissions, per-user grants | `users`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_permission_grants` |
| Profiles (Kishan, 9 Dec 2026) | `user_profiles`, `tenant_settings` `profile.*` |
| Programme, batch, semester, subject or syllabus | `programmes`, `batches`, `terms`, `subjects`, `syllabus_items`, `batch_members` |
| Units, ingredients, dishes, dish defaults | `units`, `ingredients`, `dishes`, `dish_ingredients` |
| Lab sessions and session dishes | `activity_sessions`, `session_items` |
| Student lab records and ingredient lines | `work_records`, `record_ingredient_lines` |
| Method and notes | `work_records.method`, `work_records.notes` |
| Photos with credit | `media` with `credit_text` |
| Submissions and status | `work_records.status`, `status_events` |
| Assessments | `assessments`, `assessment_components` |
| Attendance sessions and entries | `attendance_windows`, `attendance_entries` |
| Announcements and read receipts | `announcements`, `notifications.read_at` |
| Showcase picks | `showcase_picks` |
| PDF exports, share events | `pdf_exports`, `pdf_export_items`, `share_events` |
| Module toggles | `tenant_settings` |
| Consent ledger, rights requests | `consent_entries`, `rights_requests` |
| Audit log | `audit_log` |
| AI usage ledger | `ai_usage` |

The paper-sheet fields map to `work_records`, `record_ingredient_lines`, `media` and `assessments` as listed in `docs/SPEC.md` section 4.

## 8. PII inventory

Classes: **Identity**, **Contact**, **Child** (data kept because someone is under 18), **Academic**, **Image**, **Device** (device or network identifiers), **Secret** (authentication secrets), **Legal** (records kept to prove compliance), **Health** (a blood group).

Legal basis codes, all for the lawyer to confirm:

- **EDU**: needed for the college's teaching purpose. For minors this relies on the educational-institution exemption (DPDP Rules 2025, Rule 12 and Fourth Schedule).
- **EMP**: employment purposes, for staff.
- **CONSENT**: separate recorded consent per purpose. For a minor, a parent's verifiable consent.
- **SEC**: security safeguards and logging duties (DPDP Rule 6, CERT-In directions).
- **LEGAL**: kept to prove or meet a legal duty.

| Data | Class | Retention | Basis |
|---|---|---|---|
| `users.name` | Identity | Until the account is erased | EDU, EMP |
| `users.email` | Contact | Until the account is erased | EDU, EMP |
| `users.urn` | Identity | Until the account is erased | EDU |
| `users.date_of_birth`, `minor_until` | Child | Only while under 18. Cleared on the 18th birthday. Never stored for adults. | EDU |
| `users.age_confirmed_at` | Usage | Until the account is erased. Only when the age was given; it never holds the age or the answer (Phase 17c) | EDU |
| `users.retention_stage`, `retention_warned_at` | Usage | Until the account is erased | EDU |
| `user_profiles.gender` | Identity | Until the account is erased; a hidden field's value too | EDU, EMP |
| `user_profiles.phone` | Contact | Until the account is erased | EDU, EMP |
| `user_profiles.guardian_name`, `guardian_relation`, `guardian_phone` | Contact of a third party: the student's parent or guardian | Until the student's account is erased | EDU (safety); PRIVACY.md question 15 |
| `user_profiles.blood_group` | Health | Until the account is erased | EDU (safety in the kitchen); PRIVACY.md question 14 |
| `batch_members` | Academic | Course end + 1 year | EDU |
| `work_records`, `record_ingredient_lines`, `record_revisions` | Academic | Course end + 1 year | EDU |
| `ingredient_requests.requested_by`, `resolved_by`, `name`, `note` | Usage (who asked, who decided; the name and note are free text) | 1 year after the decision; an open request no record uses, 1 year after it was made. Lines keep their text. | EDU |
| `media` dish photos, `credit_text` | Image | With the record | EDU |
| `ingredient_rates.set_by` | Identity (a staff member's id) | With the rate; the rate history stays with the ingredient | EMP |
| `store_managers.user_id`, `added_by` | Identity (a staff member's id) | While they keep the store; removed when the principal takes the store from them | EMP |
| `stock_bills.created_by`, `stock_entries.created_by`; `stock_entries.reason`, `stock_bills.supplier`, `bill_no` (free text, about stock) | Identity (a staff member's id); business text | With the register, which is kept as the store's record | EMP |
| `ingredient_conversions.set_by` | Identity (a staff member's id) | With the conversion | EMP |
| `store_items.set_by` | Identity (a staff member's id) | With the minimum | EMP |
| `dish_revisions.changed_by` | Identity (a staff member's id) | With the revision, which stays with the dish | EMP |
| `media` selfies | Image of a person | 7 days | CONSENT |
| `media` profile photos | Image of a person | While the person keeps it and their consent holds: removed at once by the person (or that night if the store fails), deleted the night after its consent stops holding, erased with the account (not held). Each change is in `status_events` | CONSENT: the person's own, recorded with their upload, and a parent's letter too under 18 |
| `user_profiles.avatar` | None (a food emoji the person picked) | With the profile | none |
| `media` parent-letter scans | Legal, includes a parent's name and signature | With the consent entry | LEGAL |
| `assessments` rating, marks, feedback | Academic | Course end + 1 year | EDU |
| `assessments.assessor_id`, `signoff_name` | Identity (a staff member's id and name) | With the assessment | EMP |
| `assessment_components` label, marks, comment | Academic | Course end + 1 year | EDU |
| `attendance_entries` | Academic | Course end + 1 year | EDU |
| `attendance_entries.corrected_by`, `correction_reason` | Academic; a reason may mention health ("medical note") | With the entry | EDU |
| `attendance_windows.opened_by` | Academic | Course end + 1 year | EDU |
| `attendance_windows.secret_encrypted` | Secret | While the window is open (minutes) | SEC |
| `attendance_entries.location_result` | Coarse location: inside, outside or unknown | With the entry | CONSENT |
| `device_change_requests` public key, `key_thumbprint`, status, times, `decided_by` | Device | Until the account is erased | EDU |
| `user_devices` public key, `key_thumbprint`, `bound_at`, `revoked_by` | Device | While an attendance entry refers to it (course end + 1 year), else until the account is erased | EDU |
| `push_subscriptions` endpoint, keys, `last_pushed_at` | Device | While the person keeps notifications on and that sign-in lasts; then deleted | EDU, opted into through the browser's prompt (PRIVACY.md question 10) |
| `announcements` title and body (may name a person) | Usage | 1 year, with its copies | EDU |
| `announcements.author_id` | Identity (a staff member's id) | With the announcement | EMP |
| `showcase_picks.caption` (may name a person), `picked_by` | Usage; Identity (a staff member's id) | With the pick, which goes with its record | EDU, EMP |
| `erasure_archive.payload` | A copy of an erased person's Identity, Contact, Child, Academic and Legal data (consents, parent-letter scans' keys) | `erasure.statutory_hold_days` after erasure, then deleted with its files | LEGAL (Rule 8(3); 365 days, Kishan, 10 Dec 2026) |
| `erasure_archive.user_id`, `erase_after`, `object_keys` | Identity (the tombstone's id), file keys (ids only) | As the payload | LEGAL |
| `auth_sessions` IP address, user agent | Device | Session expiry + 30 days | SEC |
| `auth_sessions.token` | Secret. Never in an API answer: the session list shows ids only. | Until sign-out, expiry or the per-role limit | SEC |
| `auth_sessions.last_seen_at`, `last_strong_auth_at`, `last_passkey_auth_at` | Usage | With the session | SEC |
| `auth_verifications`: reset tokens (stored as their SHA-256 only, behind a `reset-password:` prefix so a person's open links can be ended), two-factor sign-in challenges, trusted-device records, passkey challenges | Secret | Until used or expired (a reset token lasts 1 hour, challenges minutes). Expired rows are deleted by the retention job. | SEC |
| `auth_two_factors.backup_codes` (encrypted), `failed_verification_count`, `locked_until` | Secret | Until the authenticator is removed or the account is erased | SEC |
| `auth_passkeys.name`, `credential_id`, `aaguid`, `transports`, `device_type`, `backed_up` | Device | Until the passkey is removed or the account is erased | SEC |
| `user_roles`, `user_permission_grants` (who has which role or grant, who granted it, why) | Identity | With the account; revoked grants stay with it for the audit trail | EDU, EMP, SEC |
| `auth_accounts` password hash, `auth_two_factors` secret, `auth_passkeys` public key | Secret | Until the account is erased | SEC |
| `auth_code_uses.code_hash` (a spent authenticator code, hashed with the person's id) | Secret | A day at most (nightly), and at once on erasure | SEC |
| `auth_sign_in_attempts.email_hash` | Contact, hashed. Kept for unknown emails too. A known device's row is keyed by its random id with the email, so erasure cannot find it; it goes with the rest a day after its last failure | Until 1 day after the last failure | SEC |
| `consent_entries` | Legal | With the account | LEGAL |
| `rights_requests.details`, `resolution` | Legal, may hold personal details | Resolution + 1 year (the nightly job). Erasing the person replaces both with "Erased with the person." | LEGAL |
| A `data_export` media file: the bundle answering an access request | A copy of the person's own Identity, Contact, Child, Academic, Image, Device, Health and Legal data (no Secret), and the parent's or guardian's contact the person gave in their profile | 7 days (the nightly job), or at once when the person is erased | LEGAL |
| `rights_requests.bundle_status`, `bundle_media_id`, `bundle_expires_at` | Usage | With the request | LEGAL |
| `rights_requests.user_id`, `raised_by`, `handled_by`, `type` (that a person asked for erasure, or complained), `status`, dates | Identity, Usage | Resolution + 1 year; for a person since erased whose request was never answered, 90 days + 1 year after it was raised. Kept after erasure, pointing at the tombstone: the record that the request was answered | LEGAL |
| `audit_log` actor, entity ids, old and new values | Academic and usage | At least 1 year. On erasure the ids point at an empty tombstone. | SEC, LEGAL |
| `status_events.actor_id`, `reason` (free text, may name a person) | Usage | With the entity, at least 1 year | SEC, LEGAL |
| `import_runs.started_by` | Identity (a staff member's id) | With the run: 1 year | EMP |
| `activity_sessions.created_by` | Identity (a staff member's id) | With the session | EMP |
| `lab_screens.created_by`, `last_seen_at` | Identity (a staff member's id); usage (when the device last asked) | With the screen | EMP |
| `lab_screens.name` | Free text the principal types ("Kitchen 1 tablet"); could name a person, so the form asks for the place | With the screen | EMP |
| `lab_screens.pair_code_hash`, `token_hash`, `prev_token_hash`, `next_token_hash`, `spent_token_hashes` | Secret, kept only as SHA-256 hashes; cleared when the screen is switched off | Until switched off | EMP |
| `functions.party_name`, `bill_to`, `booked_by`, `party_mobile`, `permitted` (its `partyName`) | Identity and Contact of someone outside the college: the customer who booked a function. Read only by those who plan functions and the principal; never in the audit log or an inbox entry | With the function; the period is the college's to confirm (PRIVACY.md section 11, question 17), and nothing removes it until then | EDU (the college's own operations; lawyer to confirm) |
| `function_versions.snapshot` | A frozen copy of the function's paper: the booking party's name, billing address and mobile as they were at issue | With the function, as the booking party's fields above | EDU (lawyer to confirm) |
| `function_versions.issued_by`, `signed_by` | Identity (a staff member's id) | With the function | EMP |
| `function_versions.snapshot` names (`inChargeName`, `permittedByName`, `issuedByName`) | Identity (a staff member's name as it was at issue) | With the function; "Erased person" once that staff member is erased | EMP |
| `functions.vips`, `note`, the arrangement fields | Free text; may name a guest | With the function | EDU |
| `function_assignments.user_id`, `duty_id`, `duty_name`, `seen_at`, `outcome`, `hours` | Academic (a student's training) and employment (staff): that a person was put on a function, their duty, and what was confirmed of their work | With the person: erased with them, held in the locked archive for its days | EDU, EMP |
| `function_assignments.added_by`, `confirmed_by`, `function_updates.author_id` | Identity (a staff member's id) | With the function | EMP |
| `function_updates.body` | Free text for a note (the form asks not to name the customer); the server's own entries name no one. A note naming a person by full name (two words or more) or URN (four characters, or with a letter) is blanked at their erasure (audit A48) | With the function | EDU |
| `functions.in_charge_id`, `created_by`, `permitted_by` | Identity (a staff member's id) | With the function | EMP |
| `tenant_settings.updated_by` | Identity (a staff member's id) | With the setting | EMP |
| `tenant_settings` `attendance.latitude`, `attendance.longitude` | The college's place for the attendance location check, to 4 decimals (about 11 metres). Not a person's: the screen asks the principal to stand at the college when using their own position | With the setting; earlier values in the audit log | EDU |
| `users.image` | Image | Never stored: the auth library's update-user endpoint, which would set it, is not served | none |
| `notifications` | Usage | 1 year | EDU |
| `email_messages` (`error` may quote an address) | Contact-related | 90 days | SEC |
| Password-reset token, sealed, in its `email-send` job payload (`pgboss.job.data.token`) | Secret | Usable for 1 hour, and only with `DATA_ENCRYPTION_KEY`; the job row goes when pg-boss deletes finished jobs (7 days) | SEC |
| `invites.token_hash` | Secret, hashed | Until used, or 7 days | EDU |
| `invites.user_id`, `created_by`, `used_at`, `expires_at` | Usage: who invited whom, and when the link was used | 30 days after use or expiry, then deleted by the retention job | SEC |
| `share_events` | Usage | 1 year | CONSENT |
| `pdf_exports` file | Academic document | 30 days, then regenerated on request | EDU |
| `pdf_exports` and `pdf_export_items` rows (who exported which records, when, and why one failed) | Usage | 1 year, or with the account; the retention engine (Phase 12) applies it | EDU |
| `ai_usage` | Usage | 13 months | EDU |
| `ai_cache.output` | Student's method text | 30 days | EDU |
| Application logs: request id, user id, IP | Device and usage | 400 days | SEC |
| Database backups | Everything above | 35 days | SEC |

Tables with no personal data: `stores`, `kept_team_usage`, `tenants`, `tenant_domains`, `tenant_branding`, `permissions`, `roles`, `role_permissions`, `programmes`, `batches`, `terms`, `subjects`, `syllabus_items`, `units`, `ingredients`, `dishes`, `dish_ingredients`, `labs`, `session_items` (its `note` is a staff note about the dish, not about a person).

Erasure and the retention engine are described in `docs/PRIVACY.md`.

## 9. Built for later, without restructuring

| Later need | How it fits |
|---|---|
| Rubrics | `rubrics` and `rubric_criteria`; `assessment_components` gains a `criterion_id` |
| Internal-assessment totals | A totals table per student, subject and term, computed from `assessments` |
| More roles | Rows in `roles` and `role_permissions` |
| More colleges | Rows in `tenants` and `tenant_domains` |
| Costing formula | Built in Phase 15b without a formula; the college's percentage rule comes as a new `costing_version` |
| Other lab courses | Activities (ADR-0028): `dishes.kind = 'activity'`, `ingredients.kind = 'material'` and `work_records.kind = 'activity'`, using the same lines, sessions, media, assessment and attendance; a course that needs fields of its own adds child tables |
| Parent accounts | A role plus a guardianship table linking two `users` |
| Payments | Subscription tables keyed by `tenant_id` |
| A report or marks for a function | Not built (Kishan, 24 Dec 2026: the record of functions is enough unless the college asks). It would be a sheet that points at a function, or a mark on `function_assignments`; `activity_sessions` stays one batch's class |

## 10. Before adding anything

1. Search this file for the concept. If it exists, extend it.
2. Give the table `tenant_id`, forced RLS, the tenant policy and composite tenant foreign keys.
3. Add each new field to section 8 with class, retention and basis.
4. Write a new migration with a down step or a rollback note. Regenerate `schema.sql` and the types.
5. Update this file in the same commit.
