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
