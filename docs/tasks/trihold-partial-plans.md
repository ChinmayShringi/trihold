# trihold-partial-plans

Support plans with one or two services on the booking board and the planner card grid.
Branch `grok/trihold-partial-plans` from `main` at `5b4ac24`. Implementation commit
`58199fe79309b30a9d48240e264d927a5f74617f`.

Claude's half (`sites/planner/planner.js` and `sites/planner/index.html`, branch
`feat/request-decides`) sets `not-needed` on a `<booking-card>` the request leaves out
and calls `window.bookingBoard.start(ids)`. This change is only the `ui/` and
`sites/planner/styles.css` half. `planner.js`, `index.html`, `STATUS.md` and
`docs/AI_LOG.md` are unchanged.

## Done

- `ui/replay.mjs`: `window.bookingBoard.start(ids)`. With an array of service ids it
  keeps the known ids, once each. Omitted, or an array with no known id, means all three.
  It resets the model to those ids, enters live mode, sets `data-count` (`"1"`, `"2"`
  or `"3"`) on `.cards`, marks the other cards `not-needed`, and clears `not-needed`
  on the cards that are in. The default page load does not set `data-count`.
- Counter tallies (`booked`, `stranded`, `N on hold`) count only the active ids and
  skip a card marked `not-needed`. A later live reset on a pending event keeps the
  active ids.
- `ui/model.mjs`: status lines for one and two services. Three services are unchanged.
  - Two: `Both held`, `Both booked`, `One dropped out. The other hold was released.`,
    `One did not answer. Marked unknown.`
  - One: `Held`, `Booked`, `Hold released.`, `Service did not answer. Marked unknown.`
  - Other phases (nothing held yet, asking, confirming, declined) keep the existing
    wording, which does not name a number of services.
- `sites/planner/styles.css`: `booking-card[not-needed] { display: none; }`. At
  `min-width: 860px`, `data-count="2"` uses `repeat(2, minmax(0, 1fr))` and
  `data-count="1"` uses `minmax(0, 420px)`. Below 860px the grid stays one column.
  No rule targets the default three-card grid.
- `ui/partial.test.mjs`: 8 new tests for the status lines, `start(ids)` for 1, 2 and 3
  services, hidden `not-needed` cards, tallies, desktop columns, the stacked phone
  grid, and the default planner with no `data-count`. No exact pixel heights.

## Tests

- `node --test ui/*.test.mjs`: 35 tests, 35 pass (27 before, 8 new).
- `node --test coordinator/*.test.mjs`: 54 tests, 54 pass.
- `node sites/e2e.test.mjs`: 87 checks, 87 pass. Port 8100 was already used by another
  local Trihold server, so this run used a private network namespace
  (`unshare -Urn`) and a Chrome wrapper that adds `--no-sandbox`, which that namespace
  needs. The test file itself was not changed.

## Next

- Claude wires `start(ids)` and `not-needed` on `feat/request-decides`, then the two
  halves are reviewed together. Taste Studio visual check of one- and two-service plans.

## Blocked

- Nothing.

## Only the user can do

- Merge. This pull request stays a draft.

## AI tools

- Grok Bot wrote this change from Claude's contract and Taste Studio's design spec.
