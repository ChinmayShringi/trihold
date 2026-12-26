# AI use log

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Claude Code | Research and build brief |
| 2026-12-24 | Grok Bot | Ran the first test and wrote the window spike in `sites/first-test/` |
| 2026-12-24 | Claude | Reran the site check, repeated the no-window test, tried partners on separate addresses, wrote the partner design |
| 2026-12-24 | Grok Bot | Built `coordinator/` and its tests |
| 2026-12-24 | Claude | Reviewed `coordinator/`, fixed approval and cancelling during a booking, added the random plan test |
| 2026-12-24 | Grok Bot | Built `ui/` from the task prompt in `docs/tasks/agentic-web-ui.md` |
| 2026-12-24 | Claude | Reviewed `ui/`, fixed the counter, the live countdown and a missing expiry event, added the test that compares cards with the coordinator |
| 2026-12-24 | Grok Bot | Built the planner and three partner sites from the task prompt in `docs/tasks/agentic-web-sites.md` |
| 2026-12-24 | Claude | Reviewed the sites on macOS, fixed a second plan dropping the first one's bookings, a stale confirm question and sample bookings on the live page, and reran the organizers' check |
| 2026-12-24 | Grok Bot | Planner layout for a laptop and a phone, from `docs/tasks/agentic-web-planner-fit.md` |
| 2026-12-24 | Claude | Reviewed the layout on macOS and corrected a test that needed all holds to expire at the same instant |
| 2026-12-24 | Claude Code | Built the later-time search and connected it to the planner: `coordinator/later-time.mjs`, open times on each partner site, a new question before looking, and the end-to-end checks for it. Asked for by the user with "Build it", after the plan in `BRIEF.md` |
| 2026-12-24 | Grok Bot | Showed a changed time on the cards, from `docs/tasks/agentic-web-later-time-ui.md` |
| 2026-12-24 | Claude Code | Reviewed the changed-time cards on macOS and added the end-to-end check that joins them to the planner |
| 2026-12-24 | Grok Bot | New look for the cards, the planner and the partner pages, from `docs/tasks/agentic-web-minimalist-ui.md` |
| 2026-12-24 | Claude Code | Reviewed the new look on macOS by running a whole plan, with a cancelled partner and a later time |
| 2026-12-24 | Grok Bot | Showed the name Trihold, chosen by Taste Studio, and fitted the partner pages on a phone, from `docs/tasks/agentic-web-trihold-name.md` |
| 2026-12-24 | Grok Bot | Put a label beside each value on the partner pages on a phone and retook the planner pictures, from `docs/tasks/agentic-web-phone-labels-screenshots.md` |
| 2026-12-25 | Claude Code | Public copy for any address, from `docs/tasks/agentic-web-public-copy.md` |
| 2026-12-25 | Grok Bot | Cards and counter for plans with one or two services, from `docs/tasks/trihold-partial-plans.md` |
| 2026-12-25 | Claude Code | Made the request box decide the plan, gave the assistant one action that only fills in a request, stopped a timer that outlived a plan, and wrote the README and the example, from `docs/tasks/agentic-web-request-decides.md` |
| 2026-12-25 | Claude Code | Fixed what a second review found: double answers, unsafe builds and one untrue sentence, from `docs/tasks/agentic-web-review-findings.md` |
| 2026-12-25 | Grok Bot | The recording takes any address and checks every frame, from `docs/tasks/trihold-record-base-url.md`; reviewed and tested on macOS by Claude Code |
| 2026-12-26 | Grok Bot | Recorded shots 2 to 7 on the public address, from `docs/tasks/trihold-live-shots.md`; frames checked by Claude Code |
| 2026-12-26 | Claude Code | Published the four sites on GitHub Pages and added the address to the README |
