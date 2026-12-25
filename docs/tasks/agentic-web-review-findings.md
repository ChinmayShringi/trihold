# Task: fix what the review of the public copy found

**Why**
A review ran the public copy on an imitation of GitHub Pages, and tried to misuse the page and the
script that builds it.

**Done**
- One press answers one question. Before, the second half of a double click or a double tap on "Look for
  a later time?" also answered "Confirm these bookings at the new time?", and all three were booked. An
  Enter key held down did the same. A question now takes no answer in its first half second, and a held
  key counts once.
- The public start page names the planner's manifest, so another agent finds it from the short address.
  Before, the organizers' check failed there.
- No page makes the browser ask for an icon that does not exist. That was an error in the console on
  every first visit.
- `?layout=origins`, the switch for the local test addresses, no longer breaks the public planner.
- The words about who a partner answers are exact now, see `agentic-web-public-copy.md`. A partner
  compares web addresses, not folders, so nothing else should be published on the same address.
- `scripts/build-public.mjs` publishes only files that git knows, and names a new one that it leaves
  out. Before, a private note or a `.env` in a site folder was published without a word.
- It replaces only the files it makes. Before, a second build into the folder of a public repository
  deleted its `.git`, README and LICENSE.
- It builds and checks the new copy beside the old one. Before, a build that failed had already deleted
  the old copy.
- Its link check finds a wrong upper or lower case, which works on a Mac and not on GitHub Pages, and
  wrong addresses in the settings files.

**Decided on the way**
- The planner does not use the browser's click counter (`event.detail`). Some people need a slow double
  click speed. Their next presses on the same spot would count as the second or third click of a series,
  and be ignored.
- A folder that holds only `.git` counts as empty, so the first build into a new repository works.
- The buttons look the same during that half second. A script that presses one, for example to record the
  video, first waits for `#approval[data-ready="true"]`.

**Checked on macOS, Dec 25, 2026**
- Each fix in the code has a check that failed before it. The corrected words about who a partner
  answers have none.
- Browser checks: 114 of 114 locally, 98 of 98 on the public copy.
- Other tests: 124 of 124.
- The organizers' `check_site.mjs` passes on the public start page and on all four sites, without the
  one real model request, which needs a key.

**Not checked**
- Firefox, a real phone, and the real GitHub Pages. Safari itself neither, only the engine it uses: there
  the story runs to its end, and two quick presses answer one question (a script outside this repo).
- The link check still does not read style sheets, the organizers' runtime, or addresses that code puts
  together. None of them is broken today.

**Only the user can do**
- Choose an address for the public copy where nothing else is published.

**AI tools**
- Claude Code (Opus) did the review and these fixes. Key prompts: review the public copy, be adversarial
  and run things; then make the fixes, each with a test that fails first.
