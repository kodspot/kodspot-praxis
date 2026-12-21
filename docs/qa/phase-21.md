# Phase 21: Stores

Approved by Kishan on 21 Dec 2026 (`docs/phases/PLAN.md`, Phase 21).

## 21a: who cooks a dish together

**Why first.** The stores must count a dish's ingredients once when three students cook it together and three times when each cooks their own. Each student keeps a sheet with the full quantities, so adding up sheets would be wrong; only the kitchen knows who cooked with whom (Kishan, 21 Dec 2026).

**What.**

- `work_records.team_no` (migration `20261221100000_record_teams.sql`, default 1: every sheet so far is in its dish's first team; the column has a constant default, so it rewrites nothing).
- A student picking a dish others are on chooses: together with a team already there, or separately. The professor's places (the dish's team size) still count every student on the dish. An app from before teams joins the first team.
- The live view shows "Team 2" or "Cooking alone" where a dish has more than one student, and the professor changes it (`POST /api/records/:id/team`, `sessions.manage`, of a batch they teach, audited as `record.team_changed`). A team that empties gives its number back.
- Nothing is counted yet: this slice only records who cooked together.

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format | clean |
| Integration, all 41 files | 492 passed; the new test: first team, an older app joins it, cooking alone, the places still full for a fourth, one's own sheet opened again changes nothing, a team that is not there refused (400), the professor moves a student out and back, an emptied number reused, a student refused (403), a professor of another batch (404), the live view's team numbers |
| Browser, `e2e/picking.spec.ts` and `e2e/live.spec.ts`, phone and laptop | 6 passed, with the accessibility check on both new dialogs |

**Not checked:** on dev and on a real phone, after the deploy. A student cannot change their own team after picking; the professor does (as approved).
