# First-test evidence

Raw output, saved as printed. Nothing here is edited by hand.

## Part 1: conformance check on the organizers' example

Organizers' repo `cognizant-ai-labs/agentic-web` at commit
`183e40635453609d9cd9cde841c3d2017bf65131`, cloned fresh and not modified
(`git status --short` printed nothing). `examples/guesthouse_agentified` was served
unchanged with the organizers' own server:

```shell
node skills/agentify-website/scripts/serve_site.mjs examples/guesthouse_agentified --port 8080
node conformance/check_site.mjs http://127.0.0.1:8080/ --local-site
```

- `part1-check_site.txt`: the command above. Exit code 1.
- `part1-check_site-scripted-only.txt`: the same with `--scripted-only`, for diagnosis
  only. Exit code 0.

Environment: Node v24.22.3, Google Chrome 157.0.8103.78. On this machine the system
resolver answers `api.otari.ai` with `198.18.128.10`, inside `198.18.0.0/15`, which
`conformance/address_rules.mjs` lists as a benchmark range and the check's guard proxy
refuses. `curl` reaches Otari directly (HTTP 401 without a key).

## Part 2: partner windows

```shell
node sites/first-test/serve.mjs sites/first-test/reference 8090
node sites/first-test/serve.mjs sites/first-test/same-origin 8091
node sites/first-test/drive_reference.mjs http://127.0.0.1:8090/planner/ serial gesture
node sites/first-test/drive_reference.mjs http://127.0.0.1:8090/planner/ parallel gesture
node sites/first-test/drive_reference.mjs http://127.0.0.1:8090/planner/ serial nogesture
node sites/first-test/drive_reference.mjs http://127.0.0.1:8091/planner/ serial gesture 20
node sites/first-test/drive_reference.mjs http://127.0.0.1:8091/planner/ parallel gesture 20
```

"windows opened by the planner" counts page targets whose opener is the planner tab.
The one `about:blank` target with no opener is Chrome's own startup tab.
