# Task: public copy for any web address

**Done**
- The planner could not load below a folder, such as a GitHub project page: four links started
  with `/ui/` or `/coordinator/`. They are now relative and work locally and in public.
- `scripts/build-public.mjs` makes the public copy: the four sites, the coordinator and the booking
  cards. Tests, recorded evidence and local test addresses stay out.
- Only files that git knows are published. A new file that is not added yet is named, so nobody
  wonders where it is. Outside a git checkout the script stops.
- The new copy is built and checked beside the old one. If a link is broken, has the wrong upper or
  lower case, needs the root of an address, or names a local address, the script lists it and the old
  copy stays as it was.
- It replaces only the files it makes, so the copy can live in a repository of its own: a `.git`,
  README, LICENSE or CNAME stays. It refuses a folder that is neither empty nor an earlier copy. For a
  new public repository, build into its empty folder first and add the other files afterwards.
- `PUBLIC_COPY=1 node sites/e2e.test.mjs` runs the browser checks on the public copy, below a folder.
  It has its own ports, so it can run beside the normal checks.

**Who a partner answers in public**
- Only a page that shows it in a frame, and only when that page is on the partner's own web address.
  The browser tells a partner the scheme, host and port of the sender, not the folder.
- So nothing else should be published on that address. Any other page there could ask the partners for
  times, hold them and confirm them, and could read an AI key that a visitor saved. On GitHub Pages all
  projects of one account share one address.

**Checked on macOS, Dec 25, 2026**
- Browser checks: 87 of 87 locally, 72 of 72 on the public copy. The public run has fewer checks,
  because partners on separate addresses exist only in the local setup.
- Other tests: 89 of 89, 8 of them new.
- The organizers' `check_site.mjs` passes on all four public sites, without the one real model
  request, which needs a key. It warns only that this computer uses http.

**Only the user can do**
- Decide where to publish, on an address where nothing else lives, and make the code public.
- Give a model key for the one real request.

**AI tools**
- Claude Code (Opus) wrote this change. Key prompt: make a public copy that works on any address,
  and prove it with the existing browser checks.
