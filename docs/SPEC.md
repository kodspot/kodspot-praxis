# Product spec

What KodSpot Praxis must do. Each acceptance criterion below becomes a test. Decisions and their reasons are in `docs/adr/`. Last updated 3 Dec 2026.

## 1. What it is

A white-label, installable PWA that replaces the paper "Food Production Journal Sheet" for a hotel-management degree college. Students record each kitchen lab. Professors manage the dish and ingredient catalogue and assess work. The principal administers everything. "Praxis" means theory put into practice.

- **First tenant:** KLE Graduate School of Hotel Management and Catering Technology, Belagavi. The principal sponsors the project and has approved use of the college name, logo and header.
- **Scale at launch:** about 100 students, 10 professors, 1 principal, 3 year-batches. Designed for 10 times that.
- **Tenancy:** one college now, built as multi-tenant SaaS from the first migration. Tenant = one college.
- **White-label:** users see the college's logo and name on login, header, PWA icon and name, and PDFs. "Powered by KodSpot" is in the footer.
- **Language:** English only at launch. All strings live in message catalogues.

## 2. Roles

Roles and permissions are data (`docs/DATA_MODEL.md`), so more roles can be added without code changes.

| Role | Can do | Cannot do | Device |
|---|---|---|---|
| Principal (tenant admin) | Add, block and remove students and professors. Grant or revoke each professor's right to edit the catalogue. Edit the catalogue. See all work. Toggle modules. Decide whether students see ratings and marks. Send announcements. Pick showcase dishes. Record parent letters. | Reach another college's data. | Laptop and phone |
| Professor | Create lab sessions for own batches. Open and close attendance. Review submissions: rating, marks, feedback, sign-off. Pick showcase dishes. Edit ingredients and dishes only if the principal permits. | Add or delete students. See batches that are not theirs. | Phone and laptop |
| Student | Fill lab records, upload photos, use grammar help, export a PDF journal, share to social media, scan attendance. | Change the catalogue. See another student's records. | Phone (mid-range Android is common) |
| Stores Manager (Phase 21) | Keep the stores the principal gives them. | See people, sheets or batches. | Laptop and phone |
| Chef (Phase 23) | Read recipes; see the functions they are put on. | See people, sheets or batches; see a function's customer contact or price. | Phone and laptop |
| KodSpot super-admin | Tenant setup, bulk data import, support. | Routine use of a college's data. Every support access is audited. | Laptop |

## 3. Words used in this repo

| Word | Meaning |
|---|---|
| Session | One scheduled class activity for a batch: a kitchen lab or an outside activity. |
| Record | One student's sheet for one dish in one session. The digital form of the paper sheet. |
| Line | One ingredient row in a record. |
| Window | An attendance window: the time a professor's rotating QR is live. |
| Upload window | The time after a session starts during which photos are accepted. |
| Pick | A record chosen for the showcase. |
| Catalogue | The college's ingredients, units and dishes with their defaults. |

## 4. The paper sheet

Every field exists in the app and in the PDF.

| Paper field | In the app | In the PDF |
|---|---|---|
| Sheet No. | Auto number per student | Header |
| Student name, URN | From the account | Header |
| Semester, date | From the session, editable date | Header |
| Pax | Starts at the dish's base pax; changing it rescales quantities | Header |
| Cooking time (mins), temperature (°C) | Start from the dish defaults | Header |
| Dish name | The dish the student picked | Header and index |
| Sl. No. | Line order, drag to reorder | Table |
| Ingredient | Catalogue item, or free text while a request is pending | Table |
| Quantity required, with unit | Number and unit picker | Table |
| Mise en place | Text per line | Table |
| (25 rows on paper) | No limit | Table flows across pages |
| Method | Text editor with grammar help | Dish section |
| Menu / dish names (up to 6) | The session's dishes | Dish section |
| Dish photo, courtesy credit | Up to the tenant limit per dish, credit per photo | Photo grid with credits |
| Yield (no. of portions) | Number | Dish section |
| Portion size (g/ml) | Number and unit | Dish section |
| Additional note | Text | Dish section |
| Student signature | Digital sign-off: name and timestamp | Sign-off text plus a blank signature space |
| Date of submission | Set on submit | Sign-off |
| Faculty signature with date | Digital sign-off on review | Sign-off text plus a blank signature space |
| Chef's feedback | Review feedback | Dish section |

## 5. Journeys and acceptance criteria

Criteria are numbered `J<journey>.<n>` and referenced from tests.

### J1. People and permissions

- J1.1 The principal adds one student (name, email, URN, date of birth, batch) and one professor (name, email). A student's URN and date of birth may be left empty (Kishan, 15 Dec 2026): the URN is added later, and a student with no date of birth is asked once at first sign-in for it or to say they are 18 or over.
- J1.2 A new person gets an invite with a single-use link. The principal can instead show a one-time password once on screen. Either way, the first sign-in forces a new password before anything else.
- J1.3 Bulk upload, of an Excel workbook or CSV, shows a per-row validation report (bad email, duplicate URN, unknown batch), each problem naming its column, with the rows to fix first and a count of each kind; an empty URN or date of birth is a warning, not a refusal (Kishan, 15 Dec 2026). Uploading the same file twice creates no duplicates. A template with the college's programmes and batches can be downloaded, and the principal can export the college's list in the same columns, never with dates of birth (Kishan, 9 Dec 2026). A row whose email is already someone's in the college counts as already here whatever else it says, so an exported list with new people added at its end imports only the new ones. A file may hold 5,000 rows; an import adds at most 1,000 new people.
- J1.4 The principal assigns and changes a student's batch. The history is kept.
- J1.5 The principal grants and revokes a professor's catalogue-edit permission. It takes effect on the professor's next request.
- J1.6 A professor cannot add or delete students, by screen or by API.
- J1.7 Principal, professors and super-admin must enrol MFA at first sign-in before reaching any other screen.
- J1.8 A student whose date of birth makes them under 18 is marked as a minor. Optional features wait for a parent's letter only when the college asks for one (a setting, off by default: Kishan, 15 Dec 2026, ADR-0029); otherwise a minor turns them on with their own consent, as an adult does.
- J1.9 There is no public sign-up route. Every action in this journey writes an audit entry.
- J1.10 A person who forgot their password asks for a link on the sign-in page and sets a new one; every session ends. The answer is the same whether or not the address has an account. A person is emailed whenever their password changes or a passkey is added to their account. (Added in Phase 13.)
- J1.11 Profiles (Kishan, 9 Dec 2026): each person keeps gender, phone, a parent's or guardian's contact (students only) and blood group, from Profile in the account menu. The principal sets each group to required, optional (the default) or hidden. A student missing a required group is asked for it after the privacy notice, before anything else except Privacy and Your rights, which stay open (and are linked from that step); staff may fill the same fields in but are never stopped. Blood group may be given as not known. A hidden group is neither asked for nor shown, and what was given is kept. The principal and the professors who teach a student see their profile on the person's sheet. Changes are audited by field name, never value.
- J1.12 Pictures (Kishan, 9 Dec 2026): a person shows an avatar (one of 16 food emoji) or a photo of themselves, or initials, as the principal allows (avatars only, avatars or a photo, photos only). A photo needs its own consent (`profile_photo`), and for a student under 18 a parent's letter that covers it; it shows beside the person's name for the principal and the professors who teach them, only while that consent holds, and withdrawing it takes the photo off every screen at once.
- J1.13 The principal's dashboard (Kishan, 9 Dec 2026), on the home screen (`reports.read`): students and professors (and those not signed in yet), batches, today's sessions; submissions week by week for 8 weeks, from the status history in the college's own weeks (a record returned and sent again counts again when resent; the week it was first sent never changes); reviews waiting, the oldest, those over 7 days; the median days from the last submission to the first sign-off (amending a review later moves neither); attendance over the last 30 days overall and by batch, for each session whose attendance was taken (a closed window, or entries marked by hand; never one still open): expected = the batch's students on that day, present or late = there, no entry = not there, excused left out; the dishes cooked most in 90 days; and what needs a word: overdue reviews, invite emails that did not get through (failed, bounced, or marked as spam by the person, 9 Dec 2026), students under 75% over at least 4 sessions across every batch they were in this month (up to 20 named, named by their batch now, with the total). Every chart value is also in a table. Each number opens the list behind it: people, the review queue (for reviewers), attendance (Phase 15f).
- J1.14 Each person may choose a look for their own device (Appearance, ADR-0024). The principal chooses the college's default look (Kishan, 13 Dec 2026; Phase 15h), which everyone sees until they choose their own; a device keeps the college's look for its next visit. Changes are audited.
- J1.15 Setting up (Kishan, 15 Dec 2026): the principal corrects a programme, batch, semester's dates or subject, and removes one: a programme, batch or subject is archived (a programme once its batches are gone, a batch once its students are in another), and a semester's dates are deleted only while no practical belongs to them. Two semesters of a batch never share a day (audit A29). A removed batch's practicals still to come are cancelled (audit A58). A change sends only the fields changed, and a syllabus or a store's keepers made from a list changed since is refused (audits A51, A64). A programme keeps at least as many semesters as its subjects and batches use; a subject and a semester's dates are offered only from the programme's semesters. Every form says what each field is for, and every refusal is in plain words.
- J1.16 Getting started (Kishan, 15 Dec 2026): the principal's home lists the college's setup in order (programme, batches, semester dates, subjects, teachers, labs, students, catalogue), each step ticked as soon as it exists and one tap from its screen, until all are done; a professor's home explains how a practical runs. Either can be hidden by the person.
- J1.17 The college's name and logo (Kishan, 16 Dec 2026; ADR-0030): the principal changes the college's full name, short name and app name, and adds, replaces or removes its logo (PNG, JPEG or WebP), each after a fresh passkey or code check; everyone sees the change at once, on every screen, the sign-in page and printed journals. The installed app's icon is made from the logo, or before there is one from the college's monogram, in every size phones and browsers ask for (iPhone home screen, Android's maskable icon, browser tab).
- J1.18 The staff's first page is the Dashboard (a student's stays Today). It shows "Latest from the kitchens": the newest dish photos, today's first, eight on a wide screen and six on a phone, each with its dish, student, URN, batch and time, opening the student's sheet. The principal sees the whole college, a professor only the batches they teach now, a student none (Kishan, 16 Dec 2026).
- J1.19 A lost second step (Kishan, 28 Dec 2026): the principal resets it on the person's page, after a check of their own from the last 10 minutes. The person's passkeys, authenticator app and backup codes end, they are signed out everywhere and told by email; their password stays, and staff set up a new second step at the next sign-in before anything else. Not for oneself (that is Security) and not for another principal (KodSpot support).

### J2. Catalogue

- J2.1 A permitted user adds an ingredient with a name, default unit and aliases. A duplicate name or alias (ignoring case) is refused with the existing item suggested. Editing one changes only what was changed in the form, so what a colleague changed meanwhile stands (audit A63).
- J2.2 A permitted user adds a dish with base pax, default ingredients (quantity, unit, mise en place), cooking time, temperature and portion size.
- J2.3 Only the principal, or a professor with the grant, can edit the catalogue. Everyone else is refused by screen and by API.
- J2.4 Editing a dish changes no existing student record.
- J2.5 An item that records refer to is archived, not deleted.
- J2.6 The bulk import validates the file, offers a dry run, and is idempotent. It runs from the Catalogue screen with an Excel workbook (Kishan, 9 Dec 2026), or from the super-admin CLI with CSV files. The screen offers a template to fill (a person or an AI tool can fill it) and exports the active catalogue in the same columns; an import brings items already there in line with the file only when asked ("Update what is already there"), so an export edited next year goes back in. A file in which a quote mark opens a cell that never closes, or runs on over more than ten rows, is refused, naming the row (a stray quote would read the rows after it as one cell); an import made while someone saves a dish waits for that save (audit A97).
- J2.7 Every catalogue change writes an audit entry.

- J2.11 Courses (Kishan, 15 Dec 2026): the principal adds a course (a main one, or one below a main one), renames it, moves it up or down the serving order and switches it off, each after a fresh passkey or code check; professors and students read them. A course Praxis starts with is switched off, never removed; one the college added is removed only while no dish, practical or course below it uses it.
- J2.12 A dish or activity added without a code takes the next free code of its course (such as SOU-03); an existing one keeps its code. A code is kept in capitals, so "sou-03" is the dish SOU-03, on the screen and in an import; a programme's and a subject's code too (audit A52). "Show only archived" lists just the archived items, which can be opened and restored (Kishan, 15 Dec 2026).
- J2.10 Activities (Kishan, 14 Dec 2026; ADR-0028): besides dishes, the catalogue holds activities that are not cooking (table setup, napkin folding, chair arrangement, service), each with a standard procedure, covers and optional materials (plates, chairs, napkins: materials in the ingredient catalogue). An activity has no cooking time, temperature or costing.

### J3. Lab sessions

- J3.1 A professor or the principal plans a session for a batch: kind (kitchen lab or outside activity), date, start time and an optional end time, the lab it is held in (optional), the practical's pax, up to 40 dishes arranged by course in the college's serving order (each with its own pax if it differs, a team size, and a note for this practical), upload window, whether students may pick another syllabus dish, and when students see it: now, from a set time, or not yet (a draft only staff see). The set time is on the college's clock, whatever the device's, and is never after the practical's start (audit A60). A dish of a course the college does not offer is refused. A practical with no dish can only be a draft (Phase 15d).
- J3.2 Students of that batch see it on their home screen on that day. Other batches do not.
- J3.3 A past session can be copied to another batch and date with its menu, pax, team sizes, notes and lab; never its students, sheets, attendance or photos.
- J3.4 A professor sees only their own batches' sessions. The principal sees all.
- J3.5 An outside-activity session needs no dishes; with none it takes attendance only. It may have dishes the students cook there, which they record as in a lab, with their photos (Kishan, 13 Dec 2026; Phase 15h).
- J3.6 Two sessions in one lab at overlapping times are a clash, and so is a function booked in that lab (J13.4), named by its time only (audit A41): the planner says so and books it only when told to ("Book anyway"), which is recorded. A practical of a removed batch books nothing. A save made from a copy someone else changed since is refused, and the planner keeps what was typed for the next save (audit A24). A published session stays published, and a dish students have started stays on its menu (Phase 15d). Moved to another day, the practical's sheets not yet submitted that still carry the old day take the new day and its semester; a date the student wrote on their sheet, and a submitted sheet, stay as they are.
- J3.7 The planner reads a pasted menu as a professor writes it ("Course: dish, dish", one course a line, with optional Date and Pax lines) on the device, fixes common misspellings, matches dishes by name and makes the missing ones with no recipe yet; nothing is sent until the professor adds it. Each dish's recipe can be completed from the planner (Phase 15d).
- J3.8 Students pick their dishes from the menu, shown by course with each dish's places. A dish takes as many students as its team size; the last place goes to one student only, and a student may cook more than one dish. Picking closes a set time after the start (30 minutes by default, the principal's setting; 0 keeps it open); after that, or on a full dish, a professor puts a student on a dish (Phase 15e). A student who picks a dish others are already on says how they cook it: together with a team already there, or separately on their own (Phase 21a; Kishan, 21 Dec 2026). The dish's places count every student on it, however they group. Each student keeps their own sheet. A sheet opened by mistake gives its place back: while nothing is on it (no change, no photo, never submitted), its student removes it while picking is open, and a professor of the batch at any time, from the live view; the removal is audited (`record.removed`) and a sheet with anything on it stays.
- J3.9 The professors of the batch and the principal see a practical live (Phase 15f): each dish with its places and its students, how far each sheet has got (writing, handed in, reviewed), lines without a price and photos, and the students with no dish yet, whom they put on a dish. Where a dish has more than one student it says who cooks together ("Team 2") and who cooks alone, and the professor changes it there (Phase 21a). It updates every 15 seconds. A professor reaches it from today's card and from the practical.
- J3.11 Stores (Phase 21b; Kishan, 21 Dec 2026). The principal turns the stores on in Settings, which makes the college's "Main store"; a college with one store sets up nothing else. The principal may add stores, give each to any number of Stores Managers (a role of its own, added on the People page and never in a batch; a professor too, with the principal's "Keep stores" switch on their People page, or "See the stores" to read them only), and choose which labs take their ingredients from which store; a lab with no store of its own uses the main store. A Stores Manager signs in as staff, with a second factor, and never sees people or sheets; of a practical it sees the day, time, lab, batch name and dishes only (Kishan, 21 Dec 2026: the Stores Manager may see which lab is running, with no access to students' details).
- J3.12 The stores' register (Phase 21c). The Stores screen lists every ingredient of the catalogue in one compact row: what is in the chosen store, in its own units (2.5 kg, 500 ml, 24 pcs), and its worth; a search and "only what has stock" narrow it, and a row opens its history in place, newest first, a hundred at a time with the older ones a tap away (audit A72). Whoever keeps the store records a delivery (one bill, as many items as it has, each as on the bill with what was paid; the date within the last 60 days, a supplier and bill number if any), wastage with its reason, and a stock count of what is on the shelf, which sets the stock and records the difference. A unit of another kind is refused (atta is kept by weight, eggs by pieces). Stock is valued by weighted average: what goes out takes the average value of what is in. Entries are never changed or removed: a mistake is undone by a correction, once, with its reason, and both stay in the history. Someone who may only see the stores, and the principal, read everything; only those who keep a store record in it.
- J3.13 What the practicals used (Phase 21d). When a sheet of a dish is submitted, the stores count what its team used: for each ingredient, the middle value of the team's submitted sheets that list it (a team cooking together counts once; a student cooking alone counts by their own sheet), from the store of the practical's lab, or the main store. A sheet returned for correction stops counting until it is submitted again, and then replaces its usage; a student moved to another team counts both teams again. An activity's materials are not counted. Practicals before the day the stores were first turned on are never counted; switching the Stores off and on again keeps that day, and what the practicals use is counted meanwhile (audit A16). A team keeps the store its food came from; a new team never draws from a store archived meanwhile (audit A75). A practical cancelled before its start gives back what its sheets took; one cancelled once it had started keeps it, as the food was cooked; either way its sheets can no longer be changed or submitted (audit A15); a practical moved to another lab draws, every team of it, from the new lab's store (audit A18). When a team's usage changes after someone counted that shelf, since the practical started, the count already took it in: the usage is recorded and the count's share of it beside it, so the stock stays as counted (audit A7). A team that lost a counted sheet with an erased student keeps what was recorded, and no new team takes its number (audit A17). Rules for changes after the fact: ADR-0033. A line the store cannot count waits in "Not counted yet" on the Stores screen, without any student's name: an ingredient typed in that is not in the catalogue is listed but never counted (adding it to the catalogue counts later practicals); pieces or spoons of something kept by weight wait for a conversion; whoever keeps a store sets how much one piece or spoon weighs (suggested for usual items such as eggs and onions), and the waiting lines are counted at once, about 200 teams a save, the newest practicals first: the screen says how many still wait, and saving the same weight again goes on (audit A74). Lines a weight would count are listed before typed names, and the list says when it holds fewer than are waiting (audit A73). The history shows a practical's usage by day, dish and team, never by person, and it is not undone by hand: a count puts the stock right.
- J3.14 Low stock, coming practicals and a sheet's starting price (Phase 21e). Whoever keeps a store sets the least to keep of an ingredient; below it the row is marked "Low", and a switch shows only what is low. The Stores screen shows the practicals of the next 7 days that draw from the store (day, time, lab, batch, dishes; never a student) and what may run short: about how much their menus need, from each dish's recipe at the practical's pax, each dish once, said as an estimate; a dish with no recipe is named as not estimated. The home screen of whoever may see the stores has a Stores card with how many ingredients are low. The principal chooses, in Settings → Stores, the price each ingredient line of a student's new sheet starts with: the college's rate in the Catalogue (as before), what the practical's store last paid (the bill of the latest date, whenever it was entered, audit A19; as a price for 1 kg, 1 l or 1 piece; the Catalogue's rate where the store paid nothing yet), or none. The student may change it, as before; until they do, it stays the college's rate, however often the sheet is saved (audit A53); what the store paid is always kept.
- J3.10 The live view has a photo wall (Phase 15h): every ready dish photo of the practical, by course in the college's serving order and by dish, each with its student; a photo opens the student's sheet. For the staff who see the live view only.

### J4. Record auto-fill and editing

- J4.1 The student opens today's session and picks a dish. A record is created with the header filled and the ingredient lines copied from the catalogue. Picking is open from when the session is published until a set time after its start (J3.8).
- J4.2 Changing pax rescales quantities. A line the student edited by hand keeps its value and is marked.
- J4.3 The student changes quantities and units, swaps, adds, removes and reorders lines on their own record. The catalogue is unchanged afterwards.
- J4.4 If an ingredient is missing, the student requests it and keeps a free-text line meanwhile. When a permitted professor approves, the line links to the new catalogue item.
- J4.5 Picking a dish outside the session's menu works only when the session allows it, and only from the syllabus.
- J4.6 A student cannot open or change another student's record, by screen or by API.
- J4.7 A record takes any number of lines (tested with 60).
- J4.8 Changes save automatically within 2 seconds and the screen says whether they are saved to the server or only on this device.
- J4.11 Costing (Kishan, 13 Dec 2026; ADR-0025): each line keeps its own rate, a price for a pack ("₹95 for 200 g") and where it came from (college rate, Blinkit, local market, local shop, other). A new sheet copies the college's current rates; the student changes them before submitting, or takes the college's back with one tap. A line can need no price (to taste). Each line shows its amount; the sheet shows the ingredient cost and the cost per portion at its pax, and names any line it cannot cost. Missing rates warn at submit and do not block. The professor's review and the printed journal show the amounts as saved. No percentage or selling-price formula until the college gives one.
- J2.9 Recipes (Phase 15c): a dish has a course from the college's list (the Indian serving order by default, beverages with hot, cold non-alcoholic and cold alcoholic below it; cold alcoholic is shown and not offered until the college says so), a standard method and a preparation time. The catalogue says whether each recipe is ready, its method missing, or no recipe yet, and how many of its ingredients have no college rate. Every save of a recipe is kept, with who saved it. A save made from a copy someone else has changed since is refused and says so, and the editor always opens a recipe as it is now (audit A23). Professors edit recipes, ingredients and college rates by default; the principal can take that away from one professor (Kishan, 14 Dec 2026).
- J4.12 Reference method (Phase 15c): a sheet keeps the college's method as it was when made, shown beside the student's own; the student may start from it, and replacing text they have written asks first. A later change to the dish changes no sheet.
- J2.8 College rates (Phase 15b): a catalogue editor sets an ingredient's rate, a price for a pack in a unit of its kind. Earlier rates stay as history with who set them. A new rate changes no sheet already made. An ingredient's unit changes to another kind (from weight to pieces) only while no store has recorded stock of it, keeps a minimum of it or has set what its pieces or spoons weigh; a rate set before such a change is no rate (audit A62).
- J4.10 Ingredient table (Kishan, 13 Dec 2026): one compact row per ingredient (number, name, mise en place, quantity). A tap opens an editor; nothing on the sheet changes until its Save, and closing with changes asks first. Each row says whether it is saved, waiting, only on this device, or refused and why. A line that took the suggested quantity follows the pax; one changed by hand shows the suggestion beside it.
- J4.9 My records (Kishan, 9 Dec 2026): a student sees every record they started, newest first, with its sheet number, date, subject, status, lateness and whether it was returned for correction, and the rating and marks once the review is signed off, never before, and only as far as the college shows them (J7.3, J7.4): exactly what the record itself shows. Tabs narrow it to drafts, records waiting for review and reviewed ones; each opens the record. Staff have no such list. On a phone the student's bar shows Today, My records, Attendance and Inbox.
- J4.13 A student downloads every sheet of theirs as one editable Word file (Phase 15i): each sheet's dish, day, pax, ingredient table with amounts and total, method, notes, feedback once signed off, and sign-off. It is made on the student's device from what the app shows them; changing it changes nothing in the app.

- J4.14 A practical may combine dishes and activities (ADR-0028). A student may take several; each item is its own record. An activity's record asks for the procedure followed, the materials used (optional), observations and photos, and is never costed; it is submitted, reviewed, marked and kept like any record, and printed in the journal and the Word file without an ingredients or costing table.

### J5. Writing, photos, submit, offline

- J5.1 Mise en place and method accept typing and pasting.
- J5.2 Grammar suggestions appear on the device. "Improve my method" shows a rewrite next to the original and the student accepts or discards it. After the daily limit, or when AI is off or over budget, a clear "AI unavailable" state shows.
- J5.3 Photos are camera-first, compressed on the device (an old phone that cannot sends the original, which the server compresses) and again on the server into the photo and a small copy for lists, limited per dish by the tenant setting (default 6, maximum 10), with an optional courtesy credit each. The stored file has no EXIF or GPS data.
- J5.4 Photos are accepted during the session's upload window (default 3 hours). The professor can extend or reopen it.
- J5.5 Submit checks required fields, sets status to submitted, records the student's sign-off (name and time) and locks the record for the student.
- J5.6 With no network, the student can open today's session (if loaded earlier), edit, add photos and submit. On reconnect everything syncs once, with no duplicates, following the conflict rules in ADR-0004.
- J5.7 The screen always shows offline state and how many changes and photos are waiting.

### J6. Attendance

- J6.1 The professor opens a window for a session and a QR code appears that changes every 5 seconds.
- J6.2 A student scans it in the app on their bound device and is marked present. The professor's roster updates live.
- J6.3 A code older than 10 seconds, or from another window, is refused. A repeat scan by the same student changes nothing.
- J6.4 A scan from an unbound device, or from a device bound to another student, is refused with a clear message. From a new phone the student asks to use it (Kishan, 15 Dec 2026): the principal and the professors of the student's batch are told in their inbox and by push, and any one of them approves (the old phone released and the asking one set up, in one step) or declines with an optional reason; the student is told either way. Staff also release a phone from the person's sheet. The roster marks a phone set up in the last 14 days ("New device since" its date), and only a passkey sign-in counts as the fingerprint or face check at a scan, never registering one (audit A31). Wherever staff see a student listed, the URN shows beside the name.
- J6.5 After the professor closes the window, scans are refused.
- J6.6 A professor corrects attendance by hand with a reason. The correction is audited and shown in the entry's history. The roster is the students who were in the batch on the practical's day, and anyone marked in it who moved out that same day; someone who joined later is not on it (audit A26).
- J6.7 The selfie step is off by default. When on, it applies only to students with recorded consent; others are marked without a selfie and flagged.
- J6.8 The optional location check stores only inside, outside or unknown. Never coordinates.
- J6.9 Attendance works for outside-activity sessions.
- J6.10 Attendance opens by itself (Phase 15g): from a set time before a session starts until the same time after it (15 minutes by default, the principal's setting; 0 opens it by hand only), on the professor's attendance page or the lab screen while one is open, by the server's clock. A screen opens it once a start: closed early by the professor, it stays closed, and only the professor opens it again. A window opened that way stays open until the end of that time; one opened by hand in it stays open until then or for the window's own minutes, whichever is later; at any other time, for the window's own minutes.
- J6.11 The lab screen shows the code large, for a lab's screen or a professor's phone at an outside activity, with how many are here and never who. The server makes each code, so the screen never holds the window's secret, nor any student's name. On a wide screen the code and the count are side by side.
- J6.12 A lab's own screen (Kishan, 14 Dec 2026; ADR-0026): the principal adds the college's labs and, for each, screens (an old phone, a tablet or the lab's computer) under Academic › Labs. A screen is paired once with a one-time code and needs no staff account; every wrong code tried in the college counts against each code waiting there, and a code is locked after 1,000 (audit A57). It shows the code of the practical in that lab whose attendance time around its start covers now (so the next of two back to back opens on time), else one under way, opening attendance by itself; between practicals it says when the next one starts. It shows how many are here, never who, and opens nothing else. The principal can switch a screen off.
- J6.13 A lab's printed poster (Kishan, 14 Dec 2026; ADR-0027): the principal prints each lab's attendance poster once (A4 PDF, reprinted at any time with the same code; replaced if lost or misused). A student scans it with the app or the phone's camera and is marked for their own practical in that lab now: from 15 minutes before the start, present until 15 minutes after it, late after that until the end; refused with the reason otherwise (another class, too early, closed by the professor, none now, a replaced poster). No screen or setup in the lab. The rotating code stays for a professor who wants it.

### J7. Review and marking

- J7.1 The review queue lists submitted records for the professor's batches, filterable by session, dish and student.
- J7.2 A review has a rating (1 to 5), marks out of a configurable maximum, chef's feedback and a sign-off (name and time). It sets the record to reviewed and notifies the student.
- J7.3 When the principal hides ratings or marks from students, the student's API responses do not contain those fields.
- J7.4 With the marking module off, a review has feedback and sign-off only.
- J7.5 Changing marks after sign-off needs a passkey re-check and a reason, and the audit entry holds the old and new values. A review keeps the maximum it was marked out of, and its rating and marks while marking is off: a later change of the college's settings never rewrites an earlier mark. A save or change made from an older copy of the review than the one stored is refused, and the panel shows the review as it is now.
- J7.6 A professor cannot review a record outside their batches. A student can never write a review.
- J7.6a A professor of the batch, or the principal, can take a dish photo down from any record, signed off or not, with a reason the student reads in their inbox; it goes from every screen, card and showcase, and a journal that printed it is made again without it (audit A35).
- J7.7 A professor can return a submitted record for correction with a note. It goes back to draft.
- J7.8 Printed PDFs keep blank signature spaces so they can still be marked by hand.

### J8. PDF journal

- J8.1 The student selects records (typically 4 to 5 labs, 20 to 30 dishes), picks one of at least three templates, sees a preview and starts the export.
- J8.2 The PDF has the college logo and header, student details, an index with page numbers, one section per dish with every paper-sheet field, photos with credits, digital sign-offs and blank signature spaces.
- J8.3 Ratings and marks appear only if the principal allows students to see them.
- J8.4 The export runs in the background. The student is notified, downloads through a short-lived link, and sees past exports. A file expires after 30 days and can be made again.
- J8.5 A student can export only their own records.
- J8.6 A 30-dish journal with photos meets the time and size budget set in the Phase 0 measurement. One journal takes at most 100 records and 120 photos (ADR-0006, amendment of 28 Dec 2026); the screen chooses within both and says so.

### J9. Social sharing

- J9.1 From an eligible record the student opens the share composer: photo, template, platform. The preview shows the exact image and a caption with hashtags that fit the platform's rules.
- J9.2 Where the browser can share files, the native share sheet opens and the caption is on the clipboard. Otherwise the image downloads and the caption is copied.
- J9.3 Sharing needs recorded consent. A minor needs the recorded parent letter. Without it the feature is locked with an explanation. The card never names a student under 18, letter or not (ADR-0029 amendment).
- J9.4 By default only faculty-reviewed records can be shared (tenant setting).
- J9.5 Each share is logged with platform and template. The caption text is not stored.

### J10. Announcements

- J10.1 The principal writes an announcement (title, body, audience: everyone, a role, or a batch) and publishes it. An announcement, a note on a function (J13.16) or a new practical (J3.1) sent again after its answer was lost is saved once (audit A77).
- J10.2 Recipients see it in the in-app inbox with an unread badge and get a push notification if subscribed.
- J10.3 The principal sees who has read it.
- J10.4 The push permission prompt appears only after a tap. On iOS the app first explains Add to Home Screen.
- J10.5 People outside the audience never receive it and cannot fetch it.

### J11. Showcase

- J11.1 A professor or the principal picks top records (default up to 3) for a dish from a past batch.
- J11.2 Students doing that dish later see the picks on the lab screen: photos and an optional caption.
- J11.3 The student's name shows only with that student's recorded consent. Otherwise the pick is unnamed.
- J11.4 Withdrawing consent hides the name at once. Erasing the source record removes the pick.
- J11.5 Students see only the showcased photos and caption, never the rest of the record.

### J12. Block and delete

- J12.1 The principal blocks an account. Every session of that person ends at once and sign-in is refused. Unblocking restores access. Data is untouched.
- J12.2 Deleting an account starts a 15-day grace period. The person is told. The principal can undo it at any time in that period.
- J12.3 After the grace period the person cannot sign in and none of their personal data appears anywhere in the app. Physical erasure follows the retention policy in `docs/PRIVACY.md`: a year later (Kishan, 10 Dec 2026).
- J12.4 Blocking or deleting more than 5 accounts in one action needs a passkey re-check and a typed confirmation.
- J12.5 Every action in this journey writes an audit entry.
- J12.6 A principal never blocks, deletes, signs out, makes a one-time password for, resets the second step of, or changes the email of another principal: KodSpot support does that on request, so the college always keeps a principal (audit A56, decided by Kishan).

### J13. Banquet orders (called Functions until 28 Dec 2026)

The app says "banquet order" wherever people read it (Kishan, 28 Dec 2026). This document, the code, the web address (`/functions`), the permission keys and the tables keep the word "function": it is the same thing. The fields named on the college's own paper keep their names ("Nature of the function", "Date of the function").

The lunches, meetings and parties the college caters for a customer, as its paper "Banquet Event Order / Function Prospectus" (Kishan, 24 Dec 2026; ADR-0032). Internal only: the customer never signs in. Phase 23a is the booking and the principal's permission; the menu from the Catalogue, the team, the printed prospectus, closing and the reports follow (Phases 23b to 23e).

- J13.1 Functions is a module the principal turns on in Settings; off, its routes answer 404 and it shows nowhere. Everything else of it is set up inside Functions (Setup): in Phase 23a, what the prospectus number starts with, which only the principal changes.
- J13.2 The principal plans and permits functions. A professor plans them only with the principal's "Plan functions" switch on the People page, and never permits. A Chef is a role of its own for a chef who is not a professor: staff, with a second factor, never in a batch, reading recipes; a professor who cooks needs no second account. A chef, a professor or a student who does not plan sees only the functions they are put on (J13.13).
- J13.3 A function is saved as a draft with only its nature (meeting, lunch, in the college's words). The form holds every field of the paper: booking party, billing name and address, booked by, mobile, mode of payment, nature, date, timings, booking date, venue, seating plan, least and most guests, the menu in serving order, price per head, type of service, VIPs, special arrangements, entrance and exit, visitor book, flowers, any others, a note. Of the ID card only a tick that the copy was collected is kept, never the copy. It gets the next prospectus number of the year when made, and keeps it: a later change of what numbers start with applies to the functions made after it, never to one already numbered (audit A40).
- J13.4 The venue is one of the college's labs, or a place in words. A lab already taken at that time by a practical or another function is a clash: said in words, and booked only when told to ("Book anyway"), which is recorded.
- J13.5 A function goes to the principal only when it names its booking party, date, timings, venue and most guests; the screen says what is missing. The principal is told in the inbox and by push, and permits it or refuses it with a reason; the planner is told either way. Planning goes on while it waits, so the principal permits only the copy they read (a function changed since is read again first), and only a complete one. A function sent again after a refusal or withdrawal is checked against the lab's bookings again.
- J13.6 After it is permitted, a change to the date, the timings, the venue, the price, the nature, the booking party or to more guests than permitted (clearing the most guests counts as more) goes back to the principal, who is told which; the earlier permission stands while the change waits, and stands again if the function is put back as permitted. Refusing the change ends the earlier permission too. A change to who is billed, the mobile number, the payment mode or who is in charge keeps the permission, and whoever permits functions is told which of them changed, never what they now say (audit A42). The menu, the arrangements and fewer guests never need the principal again.
- J13.7 The principal withdraws a permission at any time, with a reason. The function then says it is not permitted, keeps nothing of the earlier permission to work from, and the planner is told at once. It can be changed and sent again.
- J13.8 A function is cancelled with a reason and kept; none is deleted, so the numbers have no gaps. A function can be copied as a new draft, from its own page or when starting a new one: for the same customer, everything but its date, its permission and its ID tick, nor a lab no longer in use (audit A67); for another customer, also nothing of the first: not the party, bill, contact, payment, VIPs, note, special arrangements or "any others" (Phase 25).
- J13.9 A save made from a copy someone else has since changed is refused, and says so; nothing is overwritten unseen.
- J13.10 The booking party's name, address and mobile are seen only by those who plan functions and the principal. Inbox entries and the audit log never carry them; an inbox entry names the function by its nature, date and number, and a reason typed by the principal or the planner stays on the function. Another college sees nothing.

- J13.11 Duties (Phase 23b): the college keeps its own list of what people do at a function (it starts with in charge, chef, kitchen, service, buffet counter, table setup, reception, stewarding, stores), inside Functions → Setup; those who plan add, archive and bring back a duty, and mark the kitchen duties. A past function keeps the duty it names.
- J13.12 The team: those who plan put staff (professors, chefs, the principal) and students of any batch on a function, each once with one duty, find them by name or URN, change a duty and take someone off, at any time before the function is over; the menu, the permission and the team wait for none of each other. Each person is told at once in the inbox and by push: put on (provisional until the principal permits it, or confirmed), another duty, taken off.
- J13.13 What the team reads: someone on a function sees it in Functions and on their home screen: nature, date, timings, venue, guests, seating, service, the menu, their duty, who else is on it by name and duty, and the updates addressed to them. Staff also read the arrangements; the kitchen duties also read about what the menu needs. No one on the team reads the booking party, the billing, the mobile, the price, the VIPs, the planners' note or another student's URN; someone not on it gets nothing.
- J13.14 What it needs and costs: a menu line that names a dish of the Catalogue (whatever its case or spacing) is linked to it. Those who plan see about what the menu needs for the most guests expected, from each recipe, and about what that costs at the college's rates, in all and for one guest, beside the price charged: an estimate, said as one, naming the lines not in the Catalogue, dishes with no recipe, lines with no rate and units that cannot be converted.
- J13.15 Changes: a new date, time or venue is written in the function's updates and everyone on it is told; a new menu is written there and the kitchen duties are told; nothing else reaches the team's inbox. Each person says "I have read this", and the planner sees who has read it since the last such change; said from a page shown before a later change, it is refused and the person reads it again (audit A68). When the principal permits, the team is told their place is confirmed; when it is refused, withdrawn or cancelled, they are told that.
- J13.16 Notes: those who plan add a short note to a function's updates, for the planners only, the kitchen too, or the whole team; those addressed are told there is a note, and read it on the function. A function's page shows its latest 200 updates, newest first, and says when older ones are left out (audit A47).

- J13.17 Issued versions (Phase 23c): the plan stays open to change, and those who plan "issue" it as a numbered version of the prospectus, only while the principal's permission stands on the plan as it is (never a draft, and never while a change waits for the principal). A version is frozen: nothing changes under its number. Issuing again is refused while nothing on the paper has changed; after a change it makes the next version. The screen says when the plan is ahead of the latest version.
- J13.18 The printed prospectus: a version prints as an A4 PDF in the layout of the college's paper form, under the college's header and logo, with every numbered field, blank spaces for the booking party, "Permitted", "Not permitted" and the Registrar, the college's own notes (set by the principal in Functions → Setup), and a line saying which version it is, when and by whom it was issued. The working plan can be printed too, always marked across the page as not issued (or as a draft). A version that a later one replaced says so across the page, and so does one issued under a permission that has since been withdrawn or given again (it is then issued again, though no word of the plan changed); a function that is refused, withdrawn or cancelled prints with that across the page, so no paper is taken for a standing permission. The team is not on the paper.
- J13.18a A version keeps the notes at its foot as they were when it was issued; the working plan prints the college's notes as they are now (audit A40).
- J13.19 The signed copy: those who plan tick, on the version that was signed, that its signed copy is on file (and may untick it); the tick records who and when, and the screen says when the latest version is not signed yet.
- J13.20 Many at once: the prospectuses of a day, a month or any period print as one PDF, one function a page in the order they were held: each function's latest version, or its working plan marked as not issued; drafts that never went to the principal are left out. A period with more than 150 functions is refused, never cut short.
- J13.21 Only those who plan and the principal read versions and print; someone on the team, and another college, get nothing. Each print is audited.

- J13.22 Completing a function (Phase 23d): once the principal has permitted it and its day has come, whoever plans says for each person on the team whether they worked or did not come, and for how many hours (the function's own length unless said), and how many guests came. No one counts as having worked because nobody said otherwise: each person is said, and one button fills in the rest as worked, as a deliberate act. A function with a change waiting for the principal, or still to come, is not completed. Saying it again corrects it; a completion or correction made from a page someone else has since completed or corrected is refused, and says so (audit A44). Someone who worked and was left off the team is put on the completed function with what they did, and someone put on by mistake is taken off; each is kept as a correction and the person is told (audit A43). It is not attendance: nothing is written to the attendance of any practical, and it counts towards no percentage. Each person whose work is confirmed is told once.
- J13.23 A person's record of functions: the functions they worked, with the date, their duty, the hours, the guests and who confirmed it, in their own records (My records) and as a paper to download; in their data when they ask for it. Its totals count every function and hour; past 500 functions the latest 500 are listed and the record says so (audit A70). The principal, those who plan, and a professor of the student's batch read a student's on the person's sheet; no student reads another's. A function a person did not come to is not in their record. No sheet is written and no marks are given for a function unless the college asks for that later.
- J13.24 The register (Phase 23e): every function of a day, a month or any period, whatever became of it, a line each: number, date, time, nature, booking party, venue, guests (those who came, or about how many were expected), price per head, who was in charge, status, the latest issued version and the version whose signed copy is on file. On screen, as an A4 paper and as an Excel file; with the period's prospectuses one tap away (J13.20).
- J13.25 Who did what: for a period, each person's functions worked, hours, duties and the times they did not come, and for staff the functions they were in charge of; staff first, then students with URN and batch. Completed functions only. On screen, as a paper and as an Excel file.
- J13.26 The register, the report and their papers are read by those who plan and the principal only; a period of more than 1,000 functions is refused, never cut short. Each paper printed is audited.
- J13.27 The stores: whoever may see the stores sees the permitted functions of the next two weeks and those of the last week, with the day, venue, nature, guests and menu, and for each ingredient about what the menu needs, what the store they are looking at has, and what that store has given out; an ingredient the store has too little of is marked short. A function that is off, or further ahead, stays listed for the store that still has something out for it, marked as such, until everything is back or a week has passed since its day: what is still out by then was used, so the list never fills with past functions (audit A46). Past 80 functions the furthest ahead are left out and the screen says so. Nothing can be given out for one that is off. Never the customer or the team. Nothing shows while the stores or Functions are off.

- J13.28 The menu from the Catalogue (Phase 24): those who plan choose dishes course by course from the college's Catalogue, with the practical planner's own panel (search, this course or all, several at once, a new dish made by name by whoever may edit the Catalogue). A line keeps its dish, so renaming the dish does not unlink it, and its course, the dish's own unless another is chosen. What the Catalogue does not hold is a line in words, written from the same panel, with a course if wanted; it is marked "Not in the Catalogue", said plainly not to be in the quantities or the cost, and can be changed or turned into a dish of the Catalogue later (Phase 25). A line typed with a dish's name is still linked to it (J13.10).
- J13.29 For how many: a line is cooked for all the guests unless it says for how many (a non-vegetarian dish for 30 of 50); what the menu needs and costs follows each line's own number.
- J13.30 Course by course: the planner's form, the page of someone on the team, and the printed prospectus show the menu under its courses in the college's serving order; lines with no course come last under no heading. A menu with no course on any line prints as before, and a version issued before this prints unchanged.
- J13.31 Giving out (Phase 24): whoever keeps a store gives out ingredients for a function whose permission stands, or that was held: the sheet starts with what the menu still needs, in units a person reads, and takes any other ingredient too. Each line leaves the store at its weighted average and names the function. Nothing is given out for a function that is a draft, refused, withdrawn or cancelled.
- J13.32 Taking back: what comes back unused returns to the stock at what that function's issues of it cost, never more than is still out from that store; it is taken back whatever became of the function, until a week after its day: from then on the store counts it as used and no longer lists the function. A mistake is undone like any entry of the register, by a correction with its reason.
- J13.33 What it cost: those who plan and the principal read, on the function and in the register (screen, paper and Excel), what the stores gave out for it less what came back, beside the estimate from the recipes and the price charged. The chef and the team read quantities, never money.
- J13.34 The stores are told: those who keep a store are told when a function is permitted, when the menu or the guests of a permitted function change, and when a permitted function is refused, withdrawn or cancelled. The notice names the function by its kind, day and number, never the customer, and opens the Stores.
- J13.35 Writing the next one faster (Phase 25): the nature, mode of payment, place, seating plan and type of service are chosen from usual words or written freely; the college's own words come first, read from its earlier functions, with one spelling of each and no list to set up. A text about the place, the nature, the payment or an arrangement is offered only once two different customers have had it, so one customer's words are never offered for another. Suggestions are for those who plan functions only.
- J13.36 A customer who comes again is found by name (two letters or more) and their latest function fills the contact, mobile, bill and payment still empty, for the planner to check. Nothing more is stored for this: it reads the functions kept. The contact and the bill can be set to the booking party's own name, and follow a correction of it.
- J13.37 The form says as it is typed when a number of guests or a price is not a number, and what the price comes to for the guests expected. The arrangements show only when in use, with a button for each of the others. Leaving with changes not saved asks first.
- J13.38 A line of the menu with its own number of guests keeps it when the number expected changes; every other line follows. A line for more guests than are expected is marked. The prospectus prints "(for 40)" beside a line that is not for everyone.

## 6. Modules

Each module can be switched per tenant by the principal. A disabled module returns 404 from the API and disappears from navigation.

| Key | Covers |
|---|---|
| `records` | Lab records and sessions |
| `catalogue` | Units, ingredients, dishes, ingredient requests |
| `attendance` | Windows, scanning, corrections |
| `marking` | Rating and marks (feedback and sign-off stay when off) |
| `ai_writing` | "Improve my method" (on-device grammar stays when off) |
| `sharing` | Share composer |
| `announcements` | Announcements and push |
| `showcase` | Picks and showcase display |
| `stores` | Stores, the register, usage (Phase 21; off until the principal turns it on) |
| `functions` | Functions the college caters (Phase 23; off until the principal turns it on) |

## 7. Tenant settings and defaults

All are configurable per tenant and stored in `tenant_settings`.

| Setting | Default |
|---|---|
| Photos per dish, default and maximum | 6 and 10 |
| Dishes per session, maximum | 6 |
| Upload window | 180 minutes |
| Marks maximum | 10 (assumed, to confirm with the college) |
| Rating scale | 1 to 5 |
| Students see rating / marks | Off / off (assumed) |
| Account deletion grace | 15 days |
| Student records kept after course end | 1 year |
| Locked copy kept after an erasure, which no one at the college can open | 365 days (Kishan, 10 Dec 2026) |
| Selfie kept | 7 days |
| Attendance code step | 5 seconds |
| Fingerprint or face check at scan | On |
| Location check, selfie step | Off, off |
| AI uses per student per day | 5 |
| AI monthly warning and hard stop | ₹500 and ₹1,000 |
| Share only reviewed records | On |
| Showcase picks per dish | 3 |
| Parent letter needed for a minor's core use | Off (lawyer to confirm) |

## 8. Rules for every screen

- States: loading, empty, error, no-permission and offline.
- Phone-first for students. Phone and laptop are both first-class for professors and the principal.
- Light and dark mode. WCAG 2.2 AA. Touch targets of 44 px or more.
- Data entry must be faster than paper: defaults from the catalogue, pax scaling, unit pickers, one-hand use, autosave, camera-first photos.
- Key screens: student home (today's lab), record editor, photo capture, PDF builder, share composer, attendance scanner; professor session planner, review queue, attendance window, catalogue editor; principal dashboard, people and permissions, module toggles, announcements, showcase, audit view.

## 9. Not now

Do not build these, and do not block them: payments and subscriptions, self-service tenant sign-up, detailed rubrics and internal-assessment totals, parent accounts, a native app wrapper, other practical-lab courses, costing, a super-admin web console (Kishan confirmed on 10 Dec 2026: the CLI stays, run by the operator on request; to be weighed again when a third college joins).

## 10. Assumptions to confirm

- Some first-year students are under 18. The college is confirming.
- The college is the Data Fiduciary and KodSpot is the Data Processor. The agreement is not signed yet.
- The name "KodSpot Praxis" has not been checked against Indian trademarks.
- Marks maximum of 10, and ratings and marks hidden from students by default, are my assumptions.
- "Return for correction" (J7.7) and the one-time on-screen password (J1.2) are my additions. Remove them if the college does not want them.
- By default the principal can read reviews but not write them. Roles are data, so this can change.
- The main data of a deleted person (their records, marks, attendance, photos, consents) is held for a year in a locked archive before physical erasure (Kishan, 10 Dec 2026; `docs/PRIVACY.md` section 7).
- Praxis is for this one college for now (Kishan, 10 Dec 2026). It stays multi-tenant, so another can be added, but nothing more is built for selling it until Kishan decides to.
