# First test

Spike for the two parts of the first test, run before anything else was built. All partner data is synthetic.
Raw output is in `evidence/`, and the verdict is in `docs/tasks/agentic-web-spike.md`.

## Layout

- `reference/`: planner plus clinic, interpreter and ride partners on separate base
  paths of one origin. Partner writes (`hold`, `confirm`, `release`) go through the
  organizers' reference runtime action bridge, copied unchanged from
  `cognizant-ai-labs/agentic-web` at `183e406` (Apache-2.0, license kept in
  `reference/runtime/LICENSE.txt`). The only edit is the script path in each copy of
  `bridge/action-bridge.html`, changed to `/runtime/action-bridge.js` so one runtime
  copy serves all three partners.
- `same-origin/`: the same four base paths. Each partner loads once in a hidden iframe
  on the planner's origin, and hold, confirm and release go over `postMessage`.
  Holds are kept in `localStorage`, which pages on one origin share.
- `serve.mjs`: static server for one folder on one loopback origin.
- `drive_reference.mjs`: opens a planner in headless Chrome over DevTools, runs three
  holds and three confirms, clicks each "Open action site" button, and counts the
  windows the planner opened.

## Run

```shell
node sites/first-test/serve.mjs sites/first-test/reference 8090
node sites/first-test/drive_reference.mjs http://127.0.0.1:8090/planner/ serial gesture

node sites/first-test/serve.mjs sites/first-test/same-origin 8091
node sites/first-test/drive_reference.mjs http://127.0.0.1:8091/planner/ serial gesture 20
```
