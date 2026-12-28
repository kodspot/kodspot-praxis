# ADR-0004: Offline sync and conflict rules

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Kitchen network is usually good, but the app must work without it: read today's session, fill records, queue photos, sync later with clear rules. Students use mid-range Android phones and some use iPhones. iOS has no Background Sync.

A lab record has exactly one author, the student. Real conflicts can only come from the same student on two devices, from editing after a lock, or from late arrival.

## Decision

Our own small outbox. No sync engine.

- **Reading offline:** TanStack Query's cache is persisted to IndexedDB. Workbox precaches the app shell. Today's session, its dishes and the student's records are fetched ahead when the app opens.
- **Writing offline:** each change is a small command stored in IndexedDB (Dexie) and replayed in order when online.
- **Photos:** the compressed file is stored in IndexedDB and uploaded by a foreground queue with retry. Android also registers Background Sync. On iOS the queue flushes when the app opens, becomes visible or comes online. A chip always shows how many changes and photos are waiting. Persistent storage is requested.

**Conflict rules.** Server time is the only trusted clock.

1. Every command has a client-made UUIDv7. The server remembers applied ids, so a retry is never applied twice.
2. A record is versioned per section: header, each ingredient line, method, notes, photo set.
3. If the base version matches, the change is applied.
4. If a text section's version differs, the newest edit wins. The other is kept as a recoverable revision and the student is told.
5. Ingredient lines merge by line id. Edits to different lines on two devices both survive. Removal is a tombstone.
6. Photos only ever add. Duplicates are dropped by id.
7. An edit to a submitted, reviewed or locked record is refused and kept on the device as a "not applied" copy the student can read.
8. Work arriving after its window closed is accepted with a "late (offline)" flag. The professor accepts or rejects it.
9. A photo is accepted late if its capture time was inside the upload window, and is flagged as synced late.

Attendance scanning is not offline. The server must verify the code.

## Alternatives considered

- **PowerSync.** The most complete, but adds a sync service on the VM and SQLite in WebAssembly on phones.
- **ElectricSQL.** Syncs reads only; writes are still ours to build.
- **Zero 1.0.** Rejects offline writes.
- **TanStack DB with offline-transactions.** The right shape, but TanStack DB was 1.0.0-rc on 3 Dec 2026. Revisit when stable.

## Consequences

- The sync protocol is ours to test: unit tests for each rule and Playwright tests with the network off.
- Device clocks are never trusted for deadlines. Late work is a professor decision, not an automatic refusal.
- iOS may evict storage for a site that is not installed. The app asks the student to install it and warns when storage is low.

## Amendment, 4 Dec 2026: hand-written service worker

Workbox (through vite-plugin-pwa) is not used. Its build tool 7.4.1 depends on a forked package whose pinned version was published without the provenance its earlier version had, and pnpm's trust policy refused it as a possible takeover. Rather than weaken that guard, the app-shell service worker is written by hand (`apps/web/public/sw.js`, about 50 lines): it precaches the built shell listed by a small Vite plugin, serves navigations network-first with the cached shell as the offline fallback, and never caches the API. The offline outbox, photo queue and push handlers of later phases extend the same file.

## Amendment, 5 Dec 2026: how Phase 5 builds it

- **No command log or table of applied ids.** Every send is safe to repeat by its shape: the header and the ingredient table are saved as whole states (a repeat changes nothing), photos carry an id made on the device (a repeat is answered as before), and a submit already done answers "already submitted", which the app takes as done. That meets rule 1 without the planned `sync_commands` table, which was not built.
- **On the device** (IndexedDB, per college host): the last server copy of what a student needs offline (who is signed in, today's sessions, their records, units and ingredients), each record's changes waiting to be sent as the requests themselves, and photos waiting to upload. The copy of who is signed in is kept only while someone is, and everything is cleared on sign-out.
- **Order** when the network is back: the header, the ingredient table, photos, then a submit. The record open in the editor sends its own; the rest are sent from the outbox when the app opens or the network returns.
- **Rule 4**: the header save carries the text versions the device started from; on a mismatch the newest edit wins and the replaced text goes to `record_revisions`. **Rule 5**: the line save carries each line's version, whether this device changed it, and the lines it knew; only known lines are removed, and a line removed elsewhere stays removed. **Rule 7**: changes refused because the record was submitted are kept on the device and shown under "Changes not applied".
- Background Sync (Android) is not used yet: the app sends when it opens or comes back online, which also covers iOS.

## Amendment, 26 Dec 2026: the whole-project audit

- **A submit names the sheet it was asked on.** It carries when that sheet was last returned (none if never). If the professor returned the sheet since, the server refuses the submit as stale: a submit whose answer was lost and that is sent again after a return no longer locks the uncorrected sheet. The device keeps it as not submitted and the editor shows why; the student reads the note and submits again. A submit with no such field (an app from before) is not checked.
- **A submit the server turns down is never lost from sight.** Before a submit waits offline, the phone checks what the server would refuse it for (the method or procedure, an ingredient, every quantity) and says so at once. A submit turned down later (something missing, or returned since) is kept on the device as not submitted: the banner says how many sheets were not submitted until each is opened, and the editor says why.
- **Rule 4's "recoverable" made real.** The replaced text was kept but nothing read it. The sheet now lists its earlier versions (replaced when another device saved, as returned by the professor, or replaced when one was put back), newest first, to the student (the API also answers the professors of the batch; no screen of theirs shows them). The student puts one back from the text they see now (a stale base is refused), and the text it replaces is kept in its turn. Which text wins a conflict is unchanged: the newest arrival, since a device clock is not trusted.
