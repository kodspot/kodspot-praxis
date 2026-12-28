# ADR-0033: What the practicals used, when something changes after the fact

Status: Accepted (Claude, 25 Dec 2026, from the whole-project audit of 24 Dec 2026; for Kishan to overrule)

## Context

Phase 21d records a team's usage when one of its sheets is submitted: the middle value of the team's submitted sheets per ingredient, posted as the difference from what is already recorded, so the register only grows. The audit of 24 Dec 2026 found that several things happen after that first count and were not followed, or were followed twice:

- Usage arrives when sheets are submitted, days after the food left the store. A count of the shelf in between already set the stock to what was there, and the late `used` entry took the food out a second time (A7).
- A cancelled practical kept its usage, and its sheets could still be changed and submitted (A15).
- Switching the Stores off and on moved the first counted day to that day: later sheets of earlier practicals, and sheets submitted while off, were never counted (A16).
- Erasing a student deletes their sheets, so the next count of their team worked its usage out without them and gave their share back "today"; a new team could take an emptied team's number and net against its usage (A17).
- A practical moved to another lab kept taking every later team from the first lab's store (A18).
- A store archived under a running practical kept receiving its new teams, unseen (A75).
- The count read an ingredient's unit kind before holding it, unlike the register's own entries (A76).
- A sheet returned for correction stayed counted until resubmitted, so a slip stayed if it never was (A54).
- Setting a weight ("1 piece is 100 g") counted up to 120 days of teams inside one request (A74).

## Decision

The register stays append-only and "the stock is the sum of the entries" stays true. The rules:

1. **A count of the shelf takes in what left before it (A7).** When a practical's usage changes, and a person counted that ingredient's shelf in that store at or after the practical's start (a count not undone), the `used` entry is written as before and, in the same transaction, the count's share of it: a `count` entry of the opposite quantity and value, made by no person, naming the practical, the dish and the team, its reason naming the count's day. The stock and its value stay as the count left them; what the practical used (its `used` entries) is still whole. The share follows the sheets like usage: it is not undone by hand. The practical's start, not its day, decides: a morning count before an afternoon practical does not take in that practical.
2. **A practical cancelled before its start used nothing (A15).** Cancelling it counts every team of it again with no usage: what its sheets took goes back (rule 1 applies). One cancelled once it had started (its cancellation in the status history is at or after its start) was cooked: its usage stays, and a later count or recount keeps it (review of the audit fixes, 28 Dec 2026). Either way its sheets stay as they were: read, never changed, submitted or given photos.
3. **The first counted day is the day the stores were first turned on, and stays (A16).** What the practicals use is counted whether the Stores are switched on or off; the switch shows or hides the Stores. Turning them off and on again misses nothing and needs no catch-up.
4. **An erased student's team keeps what was recorded (A17).** The erasure marks each team whose usage the stores counted with one of the person's sheets (`kept_team_usage`: the practical, the dish and the team number, never the person). A count of a kept team changes nothing; no one joins it or leaves it; no new team takes a number that ever drew from the stores.
5. **A practical moved to another lab draws from that lab's store (A18).** Changing a practical's lab counts every team of it again into the new lab's store, giving back to the old one (rule 1 applies to each store). A lab given another store still does not move past usage.
6. **No new team draws from an archived store (A75).** A team that drew from a store archived since keeps it (the food came from there); a new team of the practical takes its lab's store now, else the main store.
7. **The unit kinds are held before they are read (A76).** A count takes a key-share lock on every ingredient involved after the store locks, as the register's entries do.
8. **A returned sheet counts again only when submitted again (A54).** Returning it counts its team without it. A cancelled practical's sheet is not returned: its student could not correct it.
9. **A weight counts the waiting sheets in rounds (A74).** Each save counts about 200 teams, whole practicals' days, the newest first, and says how many wait; where it stopped is kept on the weight (`ingredient_conversions.pending_before`), so the next save of the same weight goes on, and "Not counted yet" lists it until done. 60 saves an hour per sign-in.

`stores:recount` follows the same rules: it counts every team of a submitted sheet and every team that drew, writes only differences (and their counts' shares), and says per ingredient how the usage and the stock change.

## Alternatives considered

- A flag on the late `used` entry that stock sums ignore (A7): every sum of the register (stock, value, the estimate, the functions' view, the recount) would need the flag, and one missed would be wrong. Rejected for the count's share, which keeps "the stock is the sum".
- Dating usage by the practical's day: the register's order is its weighted average; entries written in the past would change values already used.
- Resyncing every team when the Stores are turned back on (A16): an unbounded catch-up in a request. Counting while off needs none.
- Counting an erased student's team again inside the erasure (A17): it would give their share back to the stock, though the food was used. The worker also cannot run the API's count.
- Refusing a lab change once a practical has drawn (A18): a practical moved on the day could not be corrected.
- A job for the weight's count (A74): the worker cannot run the API's count, and running jobs in the API was ruled out in ADR-0014.

## Consequences

- Food given out before a practical's start, with the shelf counted between that and the start, is still taken twice; a later count puts it right.
- A kept team's later corrections (a teammate's resubmission, a weight for their pieces) no longer reach the stock; a count puts it right. Teams emptied by erasure before this change were not marked.
- A practical cancelled after its start by mistake for one never held (a duplicate) keeps its usage; a count of the shelf puts the stock right.
- A sheet already returned when its practical is cancelled after its start stays uncounted; a count puts the stock right.
- What a practical cancelled before its start, a returned sheet or a moved lab gives back appears in the register on the day of the change, with the count's share where the shelf was counted since.
- The register can hold `count` entries made by no person; the history shows them with their practical and reason.
