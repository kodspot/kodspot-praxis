# ADR-0007: AI and grammar help with a budget cap

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Students need grammar help at near-zero cost. Budget: target under ₹500 a month, hard stop at ₹1,000 a month for the tenant. Per-student daily limits, caching and a graceful "AI unavailable" state are required. Personal data must never reach the AI provider.

## Decision

Three layers.

1. **Free, always on:** the phone keyboard's and browser's own spellcheck.
2. **On the device:** Harper (harper.js 3.2, Apache-2.0, WebAssembly), English, in a Web Worker, loaded only when an editor opens. Text never leaves the phone and it works offline.
3. **"Improve my method":** one server-side LLM call per tap, behind a single `improveText()` function. Model: **Claude Haiku 5.5** (`claude-haiku-5-5`) through the official Anthropic SDK, at low effort.

Prices compared on 3 Dec 2026, for a call of about 700 input and 500 output tokens at ₹95 to the dollar:

| Model | Per 1M tokens, in / out | Per call | Calls per ₹500 |
|---|---|---|---|
| Claude Haiku 5.5 | $0.10 / $0.50 | about ₹0.03 | about 16,000 |
| Gemini 2.5 Flash-Lite (older) | $0.10 / $0.40 | about ₹0.03 | about 19,000 |
| GPT-5.4 nano | $0.20 / $1.25 | about ₹0.07 | about 6,900 |
| Gemini 3.5 Flash-Lite | $0.30 / $2.50 | about ₹0.14 | about 3,600 |
| Claude Opus 5.5 | $4 / $20 | about ₹1.20 | about 410 |

**Controls.**

- 5 uses per student per day (tenant setting). Input capped at 4,000 characters.
- Identical input is served from a 30-day cache.
- A ledger in paise per tenant. The principal is warned at ₹500. At ₹1,000 the feature stops until the next month.
- A spend limit set at the provider is a second lock.
- Only the method text is sent. Emails and phone numbers are stripped first. Name, URN and college are never sent.
- When the module is off, the limit is reached, the budget is spent or the provider fails, the screen shows a clear "AI unavailable" state and on-device checking keeps working.

## Alternatives considered

- **Self-hosted LanguageTool.** Java, 1 to 2 GB of RAM. Does not fit the VM.
- **The other models in the table.** Dearer, or older and at risk of retirement. GPT-5 nano was cheaper but retires on 11 Dec 2026.
- **A browser built-in proofreading API.** Not confirmed on Android phones. A possible later enhancement.

## Consequences

- Haiku 5.5 reasons by default and reasoning tokens bill as output. The budget assumes up to double the per-call figure.
- Non-Anthropic prices came from third-party trackers. Re-check all prices before launch.
- Harper's download size and speed on a mid-range phone are measured in Phase 0.
- Changing provider means writing one new implementation of `improveText()`.
- Anthropic is a sub-processor outside India and is listed in the privacy notice.

## Measurement, 4 Dec 2026

Harper's WebAssembly (harper.js 3.2.0) is 19.7 MB, 8.1 MB with gzip and 6.9 MB with Brotli. That is too much to download every time a student opens the editor on mobile data. **Decision for Phase 5:** Harper loads only when the student taps "Check spelling and grammar", is cached by the service worker after the first time, and the screen says how large the download is. The keyboard's own spellcheck stays on everywhere. Its checking speed on arm64 is in the CI job "Render and grammar measurements".

## Amendment, 5 Dec 2026: how names are kept out (Phase 5)

What "never sent" means in the build (decided with Kishan, 5 Dec 2026). Before the method leaves the server, its emails, phone numbers, the student's full name and every part of it (3 or more letters), their URN, and the college's name, short name, app name and host are each swapped for a numbered placeholder, [[P1]], [[P2]] and so on, in any case, as whole words. The model is told to keep the placeholders where they are; the server puts the student's own words back into the answer. So nothing personal is sent, the cache holds only placeholders, and a name that is also a cooking word ("basil leaves" by a student called Basil) comes back unharmed. If the model drops a placeholder, the word is missing from the suggestion, which the student sees in the comparison.

**The comparison.** The suggestion opens next to the student's own text, with the words it changes marked (struck out in theirs, highlighted in the suggestion). The student chooses a version; their method changes only if they take the suggestion.

## Amendment, 25 Dec 2026: other people's names (audit A11)

The amendment of 5 Dec stripped only the writer's own name, so a method naming a teammate or the chef who demonstrated ("Chef Suresh Naik showed us the roux; Priya and I plated") sent those names. Now the names, and every part of them, of everyone the student cooks or learns with are stripped the same way: the students of the student's batches and every member of staff of the college (professors, chefs, the Stores Manager, the principal). A name of someone outside the college (a guest chef named only in the text) cannot be known and is still sent; the composer's hint asks students not to write names.
