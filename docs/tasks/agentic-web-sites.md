# Task: agentic-web-sites

Scope: `sites/` and this file. Branch: `grok/agentic-web-sites`. Base: `main` at
`b82aa5b`, which includes `coordinator/` and `ui/`.

## Done

Built the planner and the three partner sites from "How partners connect" in `BRIEF.md`.
All partner data is synthetic and labelled so.

- `sites/planner/`: the planner. Pressing Plan shows a contact card that names each
  partner's address, purpose and slot. No partner frame is created and no partner request
  is sent until Approve is pressed. After approval it loads one hidden iframe per partner
  and runs the sequence with `coordinate()` imported unchanged from
  `/coordinator/index.mjs`. Before the first confirm it asks again with the same details,
  through the coordinator's `beforeConfirm`, and only Approve counts as yes. Every
  coordinator event goes to `window.bookingBoard.applyEvent(event)`, with no second
  argument. The cards and counter come from `ui/replay.mjs`, loaded unchanged.
- `sites/planner/partners.json`: the one list of partner addresses. `paths` holds the
  base paths of one address, `origins` holds the separate addresses, picked with
  `?layout=origins`. `confirmOrder` is interpreter, ride, clinic.
- `sites/clinic/`, `sites/interpreter/`, `sites/ride/`: partner sites. Holds live in the
  frame's memory only, with no `localStorage` or `sessionStorage`. Each hold gets a
  `setTimeout` that expires it, and `expiresAt` is the number `Date.now() + holdMs`.
  A release of a confirmed hold answers `{ status: "failed", reason: "already confirmed" }`,
  never `released`. A release of a hold that already expired or was cancelled answers
  `released`, because nothing is held any more. Repeated requests with the same
  idempotency key get the earlier answer. A partner can cancel a hold before its confirm,
  with the "Cancel this hold" button, and tells the planner with a later `refused` reply.
  Each partner answers only messages whose `event.source` is its parent and whose
  `event.origin` is on its own list, `planners.json`. The planner checks `event.origin`
  and `event.source` on every reply.
- Each site has its own `agent-manifest.json`, network and assistant, built with the
  organizers' agentify-website skill. The runtime in each `runtime/` folder is copied
  unchanged from `cognizant-ai-labs/agentic-web` at `183e406` (Apache-2.0, license kept
  in `runtime/LICENSE.txt`). The assistant only reads `get_site_state` and explains. It
  cannot hold, confirm or release, and its network calls no partner network.
- `sites/serve.mjs`: local static server. `paths` serves the four sites on base paths of
  one address. `site <name>` serves one site at the root of its own address. Planner
  addresses also serve `/coordinator/` and `/ui/`. It sends
  `Access-Control-Allow-Origin: *`, which the check requires for the manifest and network.
- `sites/e2e.test.mjs`: end-to-end tests in headless Chrome over DevTools. Chrome is found
  from `CHROME`, then the macOS app path, then `google-chrome`, per AGENTS.md rule 9.
- `sites/evidence/`: raw output of the end-to-end tests and of `check_site.mjs`.

Frames stay loaded after a plan ends, so the final partner states stay visible. The next
plan removes them before it asks for contact approval again.

## Test

```shell
node sites/serve.mjs paths 8100
node sites/serve.mjs site planner 8110
node sites/serve.mjs site clinic 8111
node sites/serve.mjs site interpreter 8112
node sites/serve.mjs site ride 8113
node sites/e2e.test.mjs
```

`23 checks, 23 pass, 0 fail`, exit code 0. Log: `sites/evidence/e2e.txt`. Covered, on
base paths and on separate origins unless noted:

- no partner frame on load, none while the contact card waits, none after declining contact
- the contact card names address, purpose and slot for each of the three partners
- after approval, three frames load and all three partners are held before the confirm card
- approving the confirm books all three, interpreter first, 3 booked, 0 stranded
- declining the confirm releases every hold, outcome `declined`
- the interpreter cancels while the confirm card waits: the other two release, outcome
  `released`, 0 booked, 0 stranded
- with `holdMs=2500`, all holds expire by themselves and the plan ends `released`,
  0 booked, 0 stranded
- release of a confirmed hold answers `failed`, not `released`
- a partner ignores a request from an address that is not on its planner list
- no `localStorage` in the planner, and no `localStorage` or `sessionStorage` in partner frames
- the booking board shows three held cards with a countdown ("5:00 left"), then three
  confirmed, and each `held` event carries a numeric `expiresAt`

`node --test coordinator/*.test.mjs`: 43 tests, 43 pass.
`node --test ui/model.test.mjs ui/browser.test.mjs`: 17 tests, 17 pass.

## check_site.mjs

Run from an unmodified clone of `cognizant-ai-labs/agentic-web` at `183e406`
(`git status --short` printed nothing), served by `sites/serve.mjs`. Node v24.22.3,
Google Chrome 157.0.8103.78. On this machine `api.otari.ai` resolves to `198.18.128.10`,
which the check's guard proxy refuses, so the standard run cannot complete its one real
model request. `CONFORMANCE_OTARI_API_KEY` was not set.

Base paths, `http://127.0.0.1:8100/<site>/`:

| Site | Standard | `--scripted-only` |
|---|---|---|
| planner | exit 1, FAIL only because the real model request got no answer | exit 0, PASS |
| clinic | exit 1, FAIL only because the real model request got no answer | exit 0, PASS |
| interpreter | exit 1, FAIL only because the real model request got no answer | exit 0, PASS |
| ride | exit 1, FAIL only because the real model request got no answer | exit 0, PASS |

Standard result line, the same for all four: "Result: FAIL. Nothing failed, but the check
couldn't make its one real model request: Otari didn't answer after 3 tries (its CORS
preflight got no answer: net::ERR_TUNNEL_CONNECTION_FAILED)." Every file and page
criterion passed, except S2 (http on loopback, a warning) and P2 and P4, which are INFO:
P4 because no action the assistant can call is marked irreversible.

Separate addresses, `--scripted-only`: planner on 8110, clinic on 8111, interpreter on
8112, ride on 8113. All four exit 0, PASS.

Commands:

```shell
node conformance/check_site.mjs http://127.0.0.1:8100/<site>/ --local-site
node conformance/check_site.mjs http://127.0.0.1:8100/<site>/ --local-site --scripted-only
node conformance/check_site.mjs http://127.0.0.1:<port>/ --local-site --scripted-only
```

Logs: `sites/evidence/<site>-standard.txt`, `sites/evidence/<site>-scripted-only.txt`,
`sites/evidence/<site>-origins-scripted-only.txt`, `sites/evidence/exits.txt`.

## Review on macOS (Claude, 2026-12-24)

- The standard check now passes on all four sites: "Result: PASS", exit 0. It skipped the
  one real model request, because `CONFORMANCE_OTARI_API_KEY` was not set. So no run has
  shown yet that a real model accepts the page's request. `sites/evidence/<site>-standard.txt`
  and `exits.txt` hold these runs. The table above describes the earlier Linux runs.
- `sites/e2e.test.mjs` starts its own servers and has 32 checks, all passing.
- Fixed: Plan could start a second plan during the first and drop its bookings. The confirm
  question stayed on screen after a partner cancelled. The board's replay keys blocked the
  space bar and other letters in the request box and could show sample bookings, and so
  could the address. The cards showed the sample's times instead of the plan's.
- Open: the page layout. On a phone the page is 1272 px wide because of the raw log.

## Failed or not done

- The standard `check_site.mjs` run does not PASS on this machine, for the network reason
  above. The same happened for the organizers' example in the first test.
- The tests ran on Linux only, not on macOS.
- The planner's request text is not read by a model. The plan uses the fixed slots in
  `partners.json`. Finding a later time after a failure, as in the demo moment, is not built.
- The copied runtime files contain em dash characters from the upstream source. They were
  left unchanged.
- Partner addresses and planner allow lists name local test addresses. Hosting needs the
  published addresses in `sites/planner/partners.json` and each `planners.json`.

## What only the user can do

- Review and merge the draft pull request.
- Run the tests and `check_site.mjs` on macOS, and rerun the standard check where
  `api.otari.ai` resolves to a public address, or provide a model key.
- Put the published https addresses in the partner list and the planner allow lists.
- Host the sites on https, with `coordinator/` and `ui/` served next to the planner.
- Register, record the video, submit.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (poteto mode) | Built the planner and three partner sites, the server, the end-to-end tests, and ran `check_site.mjs`. Prompt: "Build the planner and the three partner sites from 'How partners connect' in BRIEF.md. Load no partner frame before the user approves. Run check_site.mjs on all four sites and record the output. Import the sequence logic from coordinator/." |
