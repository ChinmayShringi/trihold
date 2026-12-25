# Task: agentic-web-ui

Branch `grok/agentic-web-ui`, from `main` at 5828448. Draft pull request into `main`.

## Done

- `ui/index.html` and `ui/styles.css`: a page styled as three paper tickets on a desk,
  with a stamped counter.
- `ui/components.mjs`: `<booking-card>` and `<booking-counter>`, plain custom elements
  with shadow DOM.
- `ui/model.mjs`: turns coordinator `onEvent` events into card and counter state. Each
  event is `{ at, partner, event, state?, detail? }`. A card follows the `state` field,
  not the event name, because a `released` event for one hold arrives while the partner
  is still `held`.
- Card looks: free, held with a countdown, confirmed, released, unknown. Coordinator
  states map onto them: pending is free; cancelled, expired and refused use the released
  look; silent uses the unknown look. Each keeps its own label (Cancelled, Hold expired,
  Refused, No answer).
- Colour is never the only signal. Each look has its own border style (solid, dashed,
  double, dotted, ridged), its own mark (open circle, clock, check in a square, return
  arrow in a diamond, warning triangle) and a text label on the stub and in the body.
  Released cards also strike through the name and slot.
- Counter: same rule as the coordinator result. Booked counts confirmed partners;
  stranded counts partners still held or unknown. It prints "N booked, N stranded".
- `ui/record-sample.mjs` runs `coordinator/` with mock partners and a manual clock and
  writes `ui/sample-events.mjs`. Demo moment: all three held, the interpreter cancels
  while waiting for approval, the other two release, counter "0 booked, 0 stranded";
  then a later time, all three confirmed, "3 booked, 0 stranded". A second sample shows
  an unanswered confirm ending unknown.
- `ui/replay.mjs`: Play, Next event, Restart, sample picker. Keyboard: Tab, Enter or
  Space on a control, Right arrow or N for the next event, R to restart. Live use:
  `window.bookingBoard.applyEvent(event, expiresAt)`.
- Countdown: `onEvent` does not carry `expiresAt`, so the hold end times are recorded
  beside the events in the sample. A live caller passes them as the second argument.
  Without them a held card shows "Held" and no countdown.
- Phone layout (under 860px) puts the cards and counter first, so at 390x844 they are on
  the first screen. Reduced motion turns off transitions.
- Screenshots in `ui/screenshots/`: each state, keyboard focus and reduced motion, at
  390px and 1280px, written by `ui/screenshots.mjs`.

## Test

```
node --test ui/model.test.mjs ui/browser.test.mjs
```

17 tests, 17 pass, 0 fail, exit code 0. The browser tests start headless Chrome over the
DevTools protocol with no dependencies, and find Chrome from `CHROME`, then the macOS app
path, then `google-chrome`. They ran on Linux only.

`node --test coordinator/*.test.mjs`: 36 tests, 36 pass.

First test from `BRIEF.md`, rerun before building: `drive_reference.mjs` on the
same-origin spike, serial with gesture, reported "windows opened by the planner: 0".

## Next

- Review of the draft pull request.
- The sites task can feed live coordinator events to `window.bookingBoard.applyEvent`.

## Blocked

- Nothing.

## What only the user can do

- Review and merge the draft pull request.
- Check the page on a real phone and on macOS, and with a screen reader.
- Register, host the site on https, record the video, submit.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (poteto mode) | Built `ui/` and its tests. Prompt: "Build the three booking cards and the counter as plain web components driven by events: free, held with a countdown, confirmed, released and unknown. Include a replay of the demo moment from a sample event list. Colour must not be the only signal." |
