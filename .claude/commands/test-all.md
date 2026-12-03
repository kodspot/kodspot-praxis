---
description: Run every test layer (pnpm test:all) and report the results
---

Run `pnpm test:all` from the repo root. The local database must be running (`pnpm stack:up`); start it first if it is not.

Report the summary as a short table: layer, PASS or FAIL, time. For each failure, quote the first error lines and say whether it looks like an application bug or a test bug, and why.

Do not change any code in this command. To fix failures, use `/fix-loop`.
