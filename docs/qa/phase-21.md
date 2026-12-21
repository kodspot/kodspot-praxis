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

**Review of 21a, round 1: FAIL, fixed.** (1) and (2) The question "together or separately" depended on the menu the phone held, so a dish picked from the syllabus, or a dish a classmate had just taken, joined the first team without asking. Now the student's app sends `team: 'ask'` and the server answers 409 `choose_team` with the teams (counts only) when others are on the dish; an app from before teams still joins the first team. (3) The move route read the sheet's team before taking the lock: it reads it again under the lock. (4) It now refuses a cancelled practical, as putting a student on a dish does. (5) SECURITY.md's access table has the team's rows. Tests added: the server asking (menu and syllabus dish), two students cooking alone at the same moment, a professor putting a student on a dish alone, another college, a cancelled practical. Integration 493 passed; the browser tests 6 passed.

## 21b: stores, the Stores Manager and the principal's set-up

**What.**

- Tables `stores` and `store_managers`, `labs.store_id`, and the Stores Manager role added to every college already there (migration `20261221110000_stores.sql`, with a down step). Permissions `stores.read` and `stores.manage`; the role holds them with `profile.read`, `catalogue.read` and `rights.raise`, nothing else. The principal holds both and may grant them to a professor.
- A Stores Manager is staff: a second factor, staff session lengths. It can be added on the People page.
- `stores.enabled` (off by default): turning it on makes the main store. Settings has a Stores card: the switch, the stores, and per store its name, its managers (name and email, so two people of one name are told apart) and its labs. The main store cannot be archived; an archived store's labs go back to it.
- Giving someone a store asks for a fresh passkey or code check, like other changes of who may do what. Everything is audited.

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format | clean |
| Integration, all 42 files | 496 passed; `apps/api/test/stores.int.test.ts`: off until turned on, the main store made once, only the principal sets up, a Stores Manager sees the stores but not who manages them and not people, sessions, records or the set-up, a duplicate name refused, only someone who may keep stores can be given one, a lab's store and an archived store's labs, the main store kept in use, another college not found |
| Unit | 210 passed |
| Browser, `e2e/stores.spec.ts` and `e2e/settings.spec.ts`, phone and laptop | 4 passed, with the accessibility check on the card and its sheet; the Stores Manager signs in with a passkey and sees their store as theirs |

**Found while testing:** a college made before this change had no Stores Manager role, so nobody could be added as one there. The migration now adds the role to every college; it is the slice's own migration and has not run anywhere but this PC.

**Not checked:** on dev, after the deploy. There is no Stores screen yet: it comes with the register (21c).

**Review of 21b, round 1: FAIL, fixed.** (1) A manager who was blocked, or whose grant ended, could not be taken off a store: the server checked everyone in the new list, and the sheet had no switch for them. Now only people newly given the store are checked, and the sheet lists such a manager with a switch to take them off. (2) Giving a lab to a store read the store without a lock, so an archive at the same moment could leave a lab on an archived store; the read now holds the store (`for share`). (3) A Stores Manager could be added with a batch, as batch faculty: refused, by the form and by the import. (4) The spec promised a professor could keep stores with the principal's grant, but the People sheet had no switch: it now has "Keep stores" and "See the stores". Tests added: a blocked manager removed and not given a store again, a professor given the grant appears, is given a store and sees it as theirs, a student refused the grant, a Stores Manager with a batch refused.
