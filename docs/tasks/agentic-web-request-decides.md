# Task: the request decides the plan

**Why**
The request box did nothing. Whatever a visitor typed, the planner booked the same three services at the
same time. An old browser check typed "n k" and still expected three bookings.

**Done**
- `sites/planner/request.js` reads the box with plain code, no model: which services, which day, which
  time. It never turns a wish around ("not on Jan 12") and never ignores a day or time it cannot read.
  It says what it did not understand, right under the box, and nobody is contacted.
- The planner contacts only the services asked for. When another time is wanted, it asks for approval
  first, reads the partners' open times and holds the earliest that suits everyone.
- Enter in the box starts a plan. Until a time is found, the cards show the time asked for.
- Grok's half: one, two or three cards, and the counter's words for them (`ui/`, `styles.css`).
- The assistant has a second action, `prepare_plan`. It writes a request into the box and presses Plan.
  The same code reads it, and the visitor approves on the same card. The assistant has no way to
  approve, hold, confirm or release.
- The coordinator kept a timer for each hold after a plan had ended. A script that used it could not
  exit for five minutes. Now a finished plan leaves none.
- The public copy keeps the hidden `.well-known` folders, where other agents look.
- `LICENSE`, a public `README.md`, and `coordinator/example.mjs`. A test keeps the README's code and
  output true.

**Checked on macOS, Dec 25, 2026**
- Browser checks: 105 of 105 locally, 88 of 88 on the public copy.
- Other tests: 117 of 117. One reads 3,000 random requests of known meaning.
- The organizers' `check_site.mjs` passes on all four sites. Its script called both assistant actions.
  The one real model request was skipped, because it needs a key.

**Not checked**
- How a real model uses `prepare_plan`. That needs a key.

**Only the user can do**
- Give a model key, make the code public, publish the site, record the voice, submit.

**AI tools**
- Claude Code (Opus) wrote this change, except the cards and the counter, which Grok Bot made.
