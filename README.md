# Trihold

Some plans are useless unless every part happens. A clinic visit without the sign language
interpreter is a wasted trip, and so is an interpreter without the ride that gets you there.

Trihold asks three separate websites to **hold** a time, and books only when all of them are held and
you say yes. If one cancels, ordinary code releases the others, and Trihold looks for a later time that
suits everyone.

The clinic, the interpreter agency and the ride service are made up, and so are their calendars.
Nothing is booked for real.

## Try it

Open <https://chinmayshringi.github.io/trihold/>. It needs no account and no key.

Or run it on your own computer. It needs [Node](https://nodejs.org) 22 or newer and nothing else:

```sh
node sites/serve.mjs paths
```

Then open <http://127.0.0.1:8100/planner/>.

1. Press **Plan**. A card shows which sites Trihold wants to contact, their addresses and why.
   Nothing has been sent yet.
2. Press **Approve**. All three are held for five minutes. Held is not booked.
3. Open **Partner pages** and cancel the interpreter. The clinic and the ride are released by
   themselves: 0 booked, 0 stranded.
4. Approve the search for a later time, then approve the bookings. They are confirmed one at a time,
   hardest to replace first.

Or ask for something else, such as `Clinic visit and interpreter after 1 pm, no ride`.

No AI key is needed for any of this. With a key, the assistant on the page can fill in a request for
you and explain a result. It cannot approve.

## How it works

Each partner is its own agentic website, with its own page, agent and manifest. The planner opens a
partner's page in a frame only after you approve. The two then exchange messages, and each checks the
web address the other one speaks from.

| Step | Who decides |
|---|---|
| Read the request: which services, which day, which time | Plain code, in `sites/planner/request.js` |
| Contact the partners | You |
| Hold every part, or release them all | Plain code, in `coordinator/` |
| Find a later time that suits everyone | Plain code, after you say yes |
| Confirm the bookings | You, then plain code, one at a time |
| Explain what happened | The AI model, if you gave a key |

When an answer gets lost, nobody can tell a failed booking from one that happened. Trihold then shows
that partner as **unknown** and never calls the plan complete.

## Use it in your own site

`coordinator/index.mjs` holds, confirms and releases. It is one file with no dependencies. Give it your
partners and a function that asks the visitor:

```js
import { coordinate } from "./index.mjs";

const all = await coordinate([partner("clinic"), partner("interpreter")], {
  confirmOrder: ["interpreter", "clinic"], // hardest to replace first
  beforeConfirm: visitorSaysYes, // nothing is booked before this returns true
});
console.log(all.outcome + ": " + all.booked + " booked, " + all.stranded + " stranded");
```

A partner needs three functions: `hold`, `confirm` and `release`. The top of `coordinator/index.mjs`
lists every answer they may give. `node coordinator/example.mjs` runs two partners that answer from
memory, first when both agree and then when the interpreter cancels:

```
confirmed: 2 booked, 0 stranded
released: 0 booked, 0 stranded
```

`coordinator/later-time.mjs` finds the earliest later time that suits all of them.

## Tests

```sh
node --test 'coordinator/*.test.mjs' 'ui/*.test.mjs' 'scripts/*.test.mjs' 'sites/request.test.mjs' 'video/*.test.mjs'
node sites/e2e.test.mjs
```

Both lines need Chrome. The first includes 3,000 random plans. Their messages are slow, lost or out of
order, and their partners refuse, cancel, fail or let a hold expire. Every plan must end and report
exactly what the partners booked. The second opens the real pages and plays whole plans, on a laptop
and a phone screen.

## What it does not do

- Book anything real. A real clinic, agency or ride service would need a site that can hold a time.
- Make three bookings happen at the same instant. No code can promise that across three sites.
- Use a server of its own. It runs in your browser, and an AI key goes only to the model router you pick.

## Credit

Built for the Open Agentic Web Challenge by Chinmay Shringi with two AI coding tools, Claude Code and
Grok Bot. They wrote the code and the tests, and each checked the other's work. `docs/AI_LOG.md` lists
what each one did.

The assistant in `sites/*/runtime/` is the runtime from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) at commit `183e406`,
unchanged, under the Apache License 2.0. The rest of this repository has the same licence: see `LICENSE`.
