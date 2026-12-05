# Phase 10 report: social sharing (J9)

5 Dec 2026. Branch `phase-10-social-sharing`. Synthetic data only.

## Result

A student opens Share on their own submitted record. The composer shows the exact picture that will be shared: the dish's photo in one of three designs (Mise, Pass, Glasshouse), at the platform's size (1080 × 1350 for a post, 1080 × 1920 for a story or status), with their name on it only if they choose. They write their words; the caption adds the suggested hashtags the platform takes (5 on Instagram, one topic tag on Threads, two on X) and is cut to the platform's length. On a phone that can share files, Share opens the phone's share sheet with the picture, and the caption is on the clipboard; elsewhere the picture is saved and the caption copied. Each share is logged with platform and design; the caption never reaches the server, and the picture is not kept.

Sharing is locked, with the reason, until the student turns it on in their privacy choices; a student under 18 also needs their parent's letter recorded. By default only work a professor has reviewed can be shared, and the college is named only on reviewed work. The principal can allow submitted work too, from the settings screen.

| J9 criterion (SPEC.md) | Evidence |
|---|---|
| J9.1 The composer: photo, design, platform; the exact picture; a caption with hashtags that fit the platform | Unit: every platform's length and hashtag limit, the student's own hashtags counted, emoji and Indian scripts never cut in half. API: each design at each size, exactly 1080 wide and 1350 or 1920 high, a JPEG never cached. Snapshot: each design in each size against its baseline picture. Browser: the picture shown, a Threads caption keeping the student's one tag |
| J9.2 The share sheet with the caption on the clipboard, or a download and a copied caption | Browser: with file sharing, the sheet gets one JPEG and the clipboard has the caption with hashtags; without it, a `.jpg` downloads and the caption is copied |
| J9.3 Consent; a minor needs the parent letter; otherwise locked with an explanation | API: locked until consent; a 17-year-old's own switch refused until the letter, then open. Browser: the locked screen with the way to the privacy choices |
| J9.4 By default only reviewed records (a college setting) | API: a submitted record refused; with the principal's setting off it is shareable and the college is not named; only the principal changes it, audited. Browser: an unreviewed record refused |
| J9.5 Each share logged with platform and design; the caption not stored | API: the row has platform, design, method and the name choice; a caption sent along is not stored anywhere; nothing logged while sharing is off. Browser: the log call answered after the share |

## Evidence

`pnpm test:all` on 5 Dec 2026, after review round 1:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            79 tests
PASS  Integration    224 tests
PASS  Browser         61 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 168.8 KB compressed (budget 170 KB). The composer is its own chunk.

A card takes 0.2 to 0.35 s to make on this PC (Typst, then a JPEG).

### Browser QA script (PLAN.md Phase 10)

| Step | Result |
|---|---|
| Share to Instagram and WhatsApp from Android and an iPhone | Needs real phones and apps: Phase 0B. The browser test covers the share sheet's input (one JPEG, the caption on the clipboard) |
| Share from a desktop browser with no file sharing | Browser test: the picture downloads, the caption is copied |
| Try as a minor without a letter | API test (locked, then open after the letter) |
| Try on an unreviewed record | Browser and API tests |

## How it works

- **Platform rules** (`packages/shared/src/sharing.ts`): size, caption length and hashtag limit per platform, as data, with the date they were checked. Hard limits where the platform publishes one (X 280, Threads 500 and one tag, Instagram 2,200 and 5); the usual advice where it does not. WhatsApp's 700 for a status caption is reported, not published: marked as unconfirmed. Lengths are counted as X counts them: one for a character up to U+10FF (Latin and the Indian scripts), two above it (an emoji, "…", ✨). That is never less than the UTF-16 units or code points other platforms count. Threads counts an emoji as its UTF-8 bytes (4); a caption of many emoji may still pass its limit there.
- **Cards** (`packages/render-templates/share`, `apps/api/src/share-card.ts`): Typst, made by the API on request and not kept (ADR-0020).
- **Data** (migration `20261205170000_sharing`): `share_events`; permission `records.share` for students; setting `sharing.reviewed_only` (on).

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| The three designs | Mise, Pass and Glasshouse, matching the app and the journal; samples in `packages/render-templates/share/baselines` | Others, after a look on real phones |
| The caption's own words | The student writes them; the composer adds hashtags | A suggested first line ("Today in the kitchen: …") |
| The student's name on the picture | Off unless they turn it on; never for a student under 18, since the parent's letter does not cover it (PRIVACY.md question 11, a legal point) | A tick box for the name in the parent's letter |
| WhatsApp status caption length | 700, unconfirmed | Check on a real phone in Phase 0B |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| One real share from each of Android and iOS in a private test account (PLAN exit criterion) | Needs real phones and apps | Phase 0B |
| The platform limits on the phones themselves | Third-party sources disagree on some | Phase 0B, with the real shares |
| `can()` with a resource in the journal module (PDF exports) | Found by this phase's review: it limits a student to their own records by its SQL alone, as sharing did before round 1 | Phase 13, hardening |

## Not checked

- Real Instagram, WhatsApp, Threads, X, LinkedIn and Facebook on real phones.
- How each app handles the caption text it is given with the picture (the caption is on the clipboard either way).

## Review

### Round 1: FAIL, 4 findings, all fixed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | A student under 18 could put their name on the picture, which the parent's letter does not cover | The name is refused for a minor (403) and the composer offers no switch; listed for the lawyer (PRIVACY.md question 11) | API: a minor with the letter can share without the name, not with it; an adult may choose. Failed first |
| 2 | A shortened X caption could be 281 as X counts it ("…", ✨ and similar count 2 there) | Lengths counted as X counts them, and the ellipsis's own size kept free | Unit: X's weights for Latin, Devanagari, "…", ✨ and emoji; long captions of each kind stay within 280. Failed first |
| 3 | The card queue had no limit, held each photo while waiting, and made pictures nobody was waiting for | Two at once and 20 in line, then 503 "busy"; the photo read only at its turn; a card for a student who has gone is skipped | Unit: the queue's limit, its order, and a skipped card. Failed first |
| 4 | The handlers did not call `can()` | A resource rule for `records.share` (own records), checked for every route | API: another student's record is still 404 |

While fixing 3, the first way of telling that a student had gone (`req.raw.destroyed`) was true for every request once its body was read, so every card came back empty; the browser test caught it (the shared picture had no bytes), and the check now uses the response closing before it was answered. While fixing 2, the length counting briefly went quadratic (6 seconds for Facebook's 63,206 characters); it now keeps a running count (11 ms).

### Round 2: PASS

All four round-1 findings were confirmed fixed, with nothing new. Two notes from the reviewer:

- A whole class opening the composer in the same second fills the line of 20. Since a waiting request now costs almost nothing, the composer retries a "busy" answer twice, after 1.5 and 3 seconds, before showing the error (client only; the sharing browser test passes again).
- X normalises text before counting, so a precomposed Devanagari nukta letter (U+0958 to U+095F) counts 2 there and 1 here. Rare: keyboards type the two-character form.
