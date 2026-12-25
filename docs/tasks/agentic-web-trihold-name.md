# agentic-web-trihold-name

Show the product name Trihold on the planner and the booking cards page, and fix the
partner hold table inside the planner's partner frames on a phone. Branch
`grok/agentic-web-trihold-name` from `main` at `47c68a4`. No logic changed.

## Done

- `sites/planner/index.html`: title, `og:title` and `twitter:title` are
  `Trihold: Synthetic planner`, the heading is `Trihold planner`, and the three
  descriptions start with `Trihold.` and keep `Synthetic demo.`.
- `ui/index.html`: title, `og:title` and `twitter:title` are
  `Trihold: One visit, three bookings, all or none`, the eyebrow is `TRIHOLD`, the
  heading stays `One visit, three bookings, all or none`, and the descriptions start
  with `Trihold.`.
- Internal ids and channels (`all_or_none_planner`, `"all-or-none"`), file names, saved
  evidence, `README.md`, `BRIEF.md`, `STATUS.md`, `docs/AI_LOG.md` and `coordinator/`
  are unchanged. No `robots.txt`, `sitemap.xml`, canonical link or JSON-LD.
- Partner phone CSS, only inside `@media (max-width: 600px)` in the clinic, interpreter
  and ride `styles.css`: `th, td` use `overflow-wrap: normal; word-break: normal`
  instead of `overflow-wrap: anywhere`, so `STATE` and `EXPIRES` no longer break
  mid-word. Each hold row is a compact card: `12px` type, `4px` spacing, the four
  values stacked on the left and the `Cancel this hold` button on the right
  (`min-height: 32px; padding: 4px 10px`). The heading and intro above the table are
  smaller on a phone, because the table used to start at about 200 to 229 px inside the
  258 px frame.
- `sites/e2e.test.mjs` has 12 new checks: the Trihold name, kept `Synthetic demo.`,
  unchanged internal ids, no hosted metadata files, and at 390x844 on each partner
  frame that no header or cell word breaks across lines and that the held row and its
  Cancel button are inside the 258 px frame. The checks use containment and upper
  bounds, not exact pixel heights.

## Measurements (headless Chrome on Linux, 390x844, partner frame 258 px tall)

| Partner | Cancel button bottom before | Cancel button bottom after | Held row bottom after |
|---|---|---|---|
| interpreter | 352 | 178 | 202 |
| ride | 352 | 178 | 202 |
| clinic | 324 | 178 | 202 |

## Tests

- `node --test ui/*.test.mjs`: 27 tests, 27 pass.
- `node --test coordinator/*.test.mjs`: 54 tests, 54 pass.
- `node sites/e2e.test.mjs`: 84 checks, 84 pass.

## Next

- Taste Studio exact-commit visual sign-off, then Claude reviews on macOS.

## Blocked
