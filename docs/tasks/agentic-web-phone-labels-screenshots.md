# agentic-web-phone-labels-screenshots

Phone labels on the partner hold cards, and fresh planner screenshots. Follows the two
non-urgent notes from the review of pull request 8. Branch
`grok/agentic-web-phone-labels-screenshots` from `main` at `740e22d`. No logic changed.

## Done

- Partner phone CSS, only inside `@media (max-width: 600px)` in the clinic, interpreter
  and ride `styles.css`:
  - The header row is hidden (`#holds thead { display: none; }`).
  - Each value has its own label on the left, from `td:nth-child(1..4)::before`:
    `Hold`, `Slot`, `State`, `Expires`, with `display: inline-block; width: 58px;
    font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
    color: #52525B;`.
  - Value text is `13px` with `line-height: 1.35` (was `12px`).
  - Two small spacing changes keep each value on one line beside its label. With the
    58 px label, the value column was about 110 px wide, so `2027-01-12 10:00` wrapped
    and `interpreter-hold-1` broke after a hyphen, and the wrapped part fell under the
    label. On a phone, `main` now has `8px` side padding (was `20px`), and the
    `Cancel this hold` button has `4px 6px` padding (was `4px 10px`). The slot value
    then has about 17 px to spare on Linux.
  - Desktop (601 px and wider) is unchanged.
- `sites/e2e.test.mjs`: the phone check that expected 4 visible header cells now checks
  that `thead` is hidden. A new check on each partner frame at 390x844 checks that each
  of the four values has its label (`Hold`, `Slot`, `State`, `Expires`) and that the
  value starts to the right of the label on the same line. The checks for no mid-word
  breaks and for the held row and its Cancel button inside the 258 px frame stay.
- Retook the six pictures in `sites/planner/screenshots/` (`confirm`, `booked`,
  `log-open`, desktop 1280x800 and phone 390x844). They now show `Trihold planner`.
- `STATUS.md`, `docs/AI_LOG.md`, `README.md`, `BRIEF.md` and `coordinator/` are
  unchanged.

## Measurements (headless Chrome on Linux, 390x844, partner frame 258 px tall)

| Partner | Cancel button bottom | Held row bottom |
|---|---|---|
| interpreter | 143.6 | 172.7 |
| ride | 143.6 | 172.7 |
| clinic | 143.6 | 172.7 |

## Tests

- `node --test ui/*.test.mjs`: 27 tests, 27 pass.
- `node --test coordinator/*.test.mjs`: 54 tests, 54 pass.
- `node sites/e2e.test.mjs`: 87 checks, 87 pass.

## Next

- Taste Studio exact-commit visual sign-off, then Claude reviews on macOS.

## Blocked

- Nothing.

## What only the user can do

- Review and merge the draft pull request.
- Run the tests on macOS.

## AI tools and prompts

| Date | Tool | Task |
|---|---|---|
| 2026-12-24 | Grok Bot | Phone labels on partner hold cards, test update and planner screenshots. Prompt: "Pair each value with an inline left label on the phone partner card, and retake the planner screenshots from current main." |
