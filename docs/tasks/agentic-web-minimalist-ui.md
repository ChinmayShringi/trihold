# agentic-web-minimalist-ui

Minimalist CSS and head metadata for the booking cards, the planner and the three partner
sites. No logic changed. Branch `grok/agentic-web-minimalist-ui`, rebased onto `d54d82a`
after the changed-time cards (PR 6) were merged.

## Done

- One palette across `ui/`, `sites/planner/` and the three partner sites: `#fafafa`
  canvas, `#ffffff` cards with `1px` `#e4e4e7` hairline edges and `8px` radius,
  `#09090b` text, `#52525b` secondary text, sans headings, monospace figures.
- Removed the warm desk background, the paper card colour, the serif headings, the
  `2px` ink borders on decorative boxes and the hard offset shadows.
- `ui/components.mjs` holds the card and counter styles inside shadow roots, which page
  CSS cannot reach except through custom properties. Colours and fonts come from the
  custom properties in `ui/styles.css`. Three decorative details are set in
  `ui/components.mjs` itself: the dashed stub divider became a `1px` `#e4e4e7` line,
  the counter lost its `3px` border and hard shadow for a `1px` hairline, and the card
  radius is `8px`. The change is CSS text only.
- Each state keeps its own border style (solid, dashed, double, dotted, ridge), mark and
  word. State borders and marks are `#09090b`, at least 18:1 against the card fill.
- The earlier time on a changed card (`previous-slot`) is `#52525b`, tabular figures,
  struck through with a `#71717a` line. It is 7.45:1 on the held fill.
- Control edges that show a field or a button (`#request`, selects, secondary buttons,
  partner Cancel buttons, phone approval rows, partner frames) are `#71717a`, 4.83:1 on
  white.
- On a phone, the planner and partner pages now have `20px` side padding (was `12px`),
  so at least 5 percent of the width is spare on each side.
- On a laptop, the planner's vertical gap is `4px` instead of `8px`. The sans card
  titles wrap onto one more line than the old serif titles, which made the cards about
  `23px` taller.
- Head metadata on `ui/index.html`, the planner and the three partner pages: a
  description, `theme-color`, and Open Graph and Twitter tags that use the current
  names. No JSON-LD, no canonical link, no `robots.txt`, no `sitemap.xml`. No rename.
- Refreshed the screenshots in `ui/screenshots/` and `sites/planner/screenshots/`.

## Measurements (headless Chrome on Linux)

| Page and state | Viewport | scrollWidth | Content left inset | Cards and counter bottom |
|---|---|---|---|---|
| Planner, confirm card open | 1280x800 | 1265 (15 px scrollbar) | 80 px main, 92.5 px content | 740 |
| Planner, later-time question | 1280x800 | 1265 | 80 px | 740 |
| Planner, confirm card open | 390x844 | 390 | 20 px | 1347 (Approve bottom 702) |
| ui replay, held | 1280x800 | 1280 | 92.5 px | 728 |
| ui replay, changed time | 390x844 | 390 | 20 px | 683 |

Before this change, on `7aab9a2`, the planner confirm card ended at 749 px at 1280x800.

## Tests

- `node --test ui/*.test.mjs`: 27 tests, 27 pass.
- `node --test coordinator/*.test.mjs`: 54 tests, 54 pass.
- `node sites/e2e.test.mjs`: 72 checks, 72 pass.
- No test file changed.

## Next

- Claude reviews on macOS, where system fonts differ.

## Blocked

- Nothing.

## What only the user can do

- Review and merge the draft pull request.
- Approve or reject a product rename. The current names stay until then.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (poteto mode) | Minimalist CSS, head metadata, screenshots and measurements. Prompt: "Apply all Taste Studio minimalist CSS and SEO changes", plus Claude's rules on 3:1 state contrast and no robots, sitemap or canonical before hosting. |
