# agentic-web-later-time-ui

Show a changed time on the booking cards. When `previous-slot` is set on `booking-card`
and differs from `slot`, the card shows a short "New time" label with the new time, and
the old time struck through. Otherwise the card looks as it did before.

## Done

- `ui/components.mjs`: `booking-card` observes `previous-slot`. Spaces are ignored when
  comparing it with `slot`, so an absent, empty or equal value (including padded ones)
  draws the card as before.
- When the times differ, "Slot" on the slot line becomes a bold "New time" label, and the
  old time is drawn struck through at the right end of the kind line (CLINIC, INTERPRETER,
  RIDE). It is outside the text flow of the slot lines, so the card keeps its height.
  Putting the old time inline on the slot line was rejected: the
  planner's slots ("Slot 2027-01-12 14:00, Synthetic accessible ride service") already
  fill two lines, so an inline old time would add a third line and make the card taller.
- The old time is `<span class="previous"><span class="vh">Previous time </span><del>...</del></span>`,
  so a screen reader reads it as the previous time, not as a second booking.
- The card's `role="status"` adds ". New time <slot>" when the label changes or when the
  changed time appears or changes. Countdown ticks do not rewrite it.
- A released card keeps its struck-through name and slot. The old time is not struck a
  second time by the released style, and it is not faded.
- `ui/replay.mjs`: from the second plan on, the replay sets `previous-slot` to the slot of
  the plan before, and removes it on the first plan, so Restart clears it. In live mode the
  replay does not touch `previous-slot`; the planner sets and removes it.
- 9 new checks in `ui/browser.test.mjs`. All 9 fail on `main` without the change.
- Screenshots: `ui/screenshots/changed-time-desktop.png`, `changed-time-phone.png`,
  `changed-time-released-desktop.png`, `changed-time-released-phone.png`.

## Measurements (headless Chrome on Linux)

| Page, state | Viewport | Card height before | Card height with previous-slot |
|---|---|---|---|
| Replay, held, second plan | 1280x800 | 187.28 | 187.28 |
| Replay, confirmed, second plan | 1280x800 | 173.73 | 173.73 |
| Replay, held, second plan | 390x844 | 145.47, 164.97, 145.47 | 145.47, 164.97, 145.47 |
| Planner, free, long slots set by hand | 1280x800 | 167.73 | 167.73 |
| Planner, free, long slots set by hand | 390x844 | 145.42 | 145.42 |

On the replay page at 390x844 with the changed time, the counter ends at 687.9 px, inside
844 px. `node sites/e2e.test.mjs`: cards and counter bottom 749 px at 1280x800, limit 780.

Horizontal room on the kind line at 1280x800 on the planner, interpreter card: 31 px
between "INTERPRETER" and the struck "2027-01-12 10:00".

## Tests

- `node --test ui/*.test.mjs`: 27 tests, 27 pass (18 before, 9 new).
- `node sites/e2e.test.mjs`: 70 checks, 70 pass.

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
| 2026-12-24 | Grok Bot (poteto mode) | Changed-time card, replay update, tests and screenshots. Prompt: "Show a changed time on the cards. Work only in ui/ ..." |
