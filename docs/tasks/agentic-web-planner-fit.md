# agentic-web-planner-fit

Layout only for the planner page. No logic changed, and `planner.js` is unchanged: the
approval card keeps its table rows, and CSS turns each row into a stacked block on a phone.

## Done

- The raw log sits in a closed `details` element. The `pre` scrolls inside its own box
  (`overflow: auto`), so long event lines no longer widen the page.
- On a phone, `ui/styles.css` gives the booking cards `order: 1` and the counter
  `order: 2`, which put them after the assistant. The planner stylesheet now loads after
  `ui/styles.css` and gives the result and the log `order: 3` and the assistant
  `order: 4`, so the cards and the counter come before the assistant.
- On a phone, each partner row in the approval card is a short dashed block, and Approve
  and Decline stay on the first screen.
- On 1280x800, the request box, the open confirm card with its buttons, the three booking
  cards and the counter fit on one screen.
- The request box and the approval card use the paper ticket look of `ui/`: paper
  background, ink border and a hard shadow.
- `sites/e2e.test.mjs` has 14 new layout checks: 1280x800 and 390x844, each in normal and
  reduced motion.

## Measurements (headless Chrome on Linux, confirm card open)

| Viewport | Motion | scrollWidth | Approve/Decline bottom | Cards and counter bottom |
|---|---|---|---|---|
| 1280x800 | normal | 1280 | 433 | 749 |
| 1280x800 | reduced | 1280 | 433 | 749 |
| 390x844 | normal | 390 | 686 | 1336 (assistant top 1393) |
| 390x844 | reduced | 390 | 686 | 1336 (assistant top 1393) |

With the log open after the plan ends, scrollWidth is 1280 on desktop and 390 on the phone.
The end-to-end test reads 1265 on desktop because its Chrome window shows a 15 px scrollbar.

## Tests

- `node sites/e2e.test.mjs`: 46 checks, 46 pass (the 32 existing checks plus 14 new).
- `node --test coordinator/*.test.mjs`: 43 pass.
- `node --test ui/*.test.mjs`: 18 pass.
- Ports 8100 to 8113 were in use by another checkout on this machine, so the end-to-end
  test ran in a private network namespace (`unshare -rn`) with a Chrome wrapper that adds
  `--no-sandbox`. The test file itself is unchanged in how it starts servers and Chrome.

## Screenshots

In `sites/planner/screenshots/`: `confirm-desktop.png`, `confirm-phone.png`,
`booked-desktop.png`, `booked-phone.png`, `log-open-desktop.png`, `log-open-phone.png`.

## Next

- Claude reviews on macOS, where system fonts are wider.

## Blocked

- Nothing.

## What only the user can do

- Review and merge the draft pull request.
- Run the tests on macOS.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (poteto mode) | Planner layout fix, layout checks and screenshots. Prompt: "Layout only, no logic changes. The page must never be wider than the screen... add width checks for both sizes." |
