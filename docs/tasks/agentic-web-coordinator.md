# Task: agentic-web-coordinator

Scope: `coordinator/`. Build step 4 of BRIEF.md as a standalone dependency-free
JavaScript module: hold, confirm, release, expiry, retry, and an unknown state when a
confirm fails after a good hold. Test partner refusal, silence, late replies and
duplicate replies.

## First test (AGENTS.md rule 1)

`conformance/` is not in this repo, so `node conformance/check_site.mjs` in the repo
root fails with MODULE_NOT_FOUND.

Run outside the repo on an untouched copy of the organizers' example
(`cognizant-ai-labs/agentic-web` at 183e406, `examples/guesthouse_agentified`):
every file and page criterion passed or warned, and the result was FAIL only because
the check's one real model request to Otari got no answer
(`net::ERR_TUNNEL_CONNECTION_FAILED`). Claude's review of PR #1 says building this
module was fine, since it does not depend on the sites.

## Done

- `coordinator/index.mjs`: `coordinate(partners, options)` holds every partner, asks
  the user, confirms one partner at a time, and releases the rest when one drops out.
- Review fixes on PR #1:
  1. A partner that replies `refused` after being held, and before its confirm is
     sent, cancels. The plan stops and the other holds are released, including while
     `beforeConfirm` is waiting. Approval runs in a microtask so a cancel in the same
     turn as the last hold is seen first.
  2. Every plan ends. Only a valid reply stops an attempt timer, so an invalid reply is
     retried and then given up on. A pending partner that times out after a stop is
     marked silent. A release that replies `failed` or never answers is retried, then
     ends `unknown`.
  3. No new hold request after a stop, after an earlier hold attempt was answered, or
     for a partner not yet asked when the plan stopped.
  4. Confirms run one at a time in `confirmOrder` (default: given order). If the first
     confirm clearly fails, every hold is released. If a confirm goes unanswered or a
     later confirm fails, confirming stops and partners not yet asked are released.
     The result lists `bookedIds` and `unknownIds`.
  5. `beforeConfirm(plan)` is awaited before the first confirm. `false` declines and
     releases all holds (outcome `declined`). Holds that expire or are cancelled while
     it waits stop the plan. `expiryMarginMs` stops a confirm when a hold expires
     within the margin.
  6. `onEvent(event)` is called for every event as it happens, with the partner's
     current `state`.
- Partner states: pending, held, refused, cancelled, silent, expired, confirmed,
  released, unknown.
- Plan outcomes: confirmed, released, declined, unknown.

## Test

```
node --test coordinator/*.test.mjs
```

31 tests, 31 pass, 0 fail, exit code 0.

## Next

- Claude re-reviews PR #1. The sites and UI import this module; the adapter and options
  are described at the top of `coordinator/index.mjs`.

## Blocked

- Nothing for this module.

## Needs the user

- Publishing, deploying and submitting stay with the user.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot | Built `coordinator/` and its tests. Prompt: "Build step 4 as a standalone dependency-free JavaScript module: hold, confirm, release, expiry, retry, and an unknown state when a confirm fails after a good hold. Test partner refusal, silence, late replies and duplicate replies." |
| 2026-12-24 | Grok Bot | Fixed Claude's review of PR #1: cancel after hold, plans that never finish, hold retries after a stop, confirm order, `beforeConfirm`, and `onEvent`. |
