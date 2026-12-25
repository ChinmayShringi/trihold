# Task: agentic-web-spike

Scope: `sites/`. Branch: `grok/agentic-web-spike`.

## Done

- Part 1 of the first test, run on an untouched copy of the organizers' example
  (`cognizant-ai-labs/agentic-web` at `183e406`, `examples/guesthouse_agentified`):
  **not passed on this machine**.
  `node conformance/check_site.mjs http://127.0.0.1:8080/ --local-site` exited 1.
  Every file and page criterion passed or warned (S2, http on loopback). The result was
  FAIL only because the check's one real model request to Otari got no answer:
  `net::ERR_TUNNEL_CONNECTION_FAILED`. On this machine the resolver returns
  `198.18.128.10` for `api.otari.ai`, a benchmark-range address that the check's guard
  proxy refuses. With `--scripted-only` the same site passes (exit 0). Log:
  `sites/first-test/evidence/part1-check_site.txt`.
- Part 2 of the first test, three holds plus three confirms with partners on separate
  base paths of one origin: **passed with a same-origin frame channel; the reference
  runtime bridge opened a window per write**.
  - Reference runtime bridge: the planner opened 6 partner windows and needed 6 "Open
    action site" clicks, one per write, in serial and in parallel order. All three
    confirms then answered "no hold for this slot", because each partner window starts
    a fresh in-memory store. Without a user gesture no window opened and the sequence
    never finished.
  - Same-origin hidden iframes with `postMessage`: 0 partner windows, 0 clicks, and all
    three holds and all three confirms succeeded, in serial and in parallel order.
  - Logs: `sites/first-test/evidence/part2-*.txt`.

## Next

- Stopped before building the four sites, because part 1 did not pass and AGENTS.md
  says a failed first test means stop and report.
- If part 1 is accepted, build the four sites in `sites/` on the same-origin frame
  channel, and import the sequence logic from `coordinator/` (not landed yet; use a
  small stub until it does).

## Blocked

- Part 1 needs a rerun where `api.otari.ai` resolves to a public address, or a
  decision that the scripted pass is enough.

## Needs the user

- Rerun part 1 from a network where public hosts resolve to public addresses, or say
  whether the `--scripted-only` PASS counts.
- Decide whether partner writes over same-origin frames meet the MVP spec. The
  reference bridge refuses writes outside a top-level partner window.

## AI tools

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot | Ran both parts of the first test and wrote the window spike under `sites/first-test/`. Task: run both parts of the first test, record the evidence, build the four sites only if both pass. |
