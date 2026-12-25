# Task: record shots 2 to 7 on any address, with the badge and 127.0.0.1 kept out of frame

Scope: `video/record.mjs`, `video/viewport.mjs`, `video/viewport.test.mjs`. No recordings changed.

**Done**
- `--base-url <url>` or `BASE_URL` (the option wins) sets the public copy's address, default
  `http://127.0.0.1:8300/trihold/`. A name that resolves to this machine gets a fresh build served below
  `/trihold/` on its port. Any other address is recorded as it is served, with no local server.
  `--out <folder>` writes the shots and stills somewhere other than `video/`.
- `video/viewport.mjs` finds where given texts are drawn inside the viewport: the document, open shadow
  roots and same-origin frames, cut to frames and to ancestors that clip overflow. `record.mjs` runs it on
  every drawn frame of every shot, and before each still. The run exits 1, naming the shot, the element,
  its position and the time, if the "API key required" badge shows, or 127.0.0.1 shows on another address.
- Shot 7 stops the log at the lower edge of the frame and closes it from where it was opened.
- Every Approve first scrolls up just enough that the badge stays below the frame while the question is
  hidden. Without that, the committed `video/shot-02.mp4` shows the badge at 9.2 s. Shots 5 and 6 answer
  the same way; their committed files were not checked frame by frame.

**Evidence** (Linux, Chrome 157, this branch)
- `--base-url http://localhost:8300/trihold/`: exit 0. Shots 2, 5 and the Shot 7 log show
  `http://localhost:8300/trihold/...`; 745 to 1231 frames checked per shot, none with the badge or 127.0.0.1.
- Default address: exit 0. `BASE_URL=http://172.30.0.2:8400/trihold/` against a separate static server:
  exit 0, recorded as served.
- Old Shot 7 scroll put back in a copy: exit 1, `FAIL shot 7 ... "API key required" ... y 704-718, 2.71 s in`.
- Planner forced to 127.0.0.1 with a localhost base, in a copy: exit 1, `FAIL shot 2 ... "127.0.0.1" ... in td`.
- Before the Approve fix: exit 1, `FAIL shot 2 ... "API key required" ... y 595-609, 9.33 s in`.

**Not checked**
- macOS: the script still needs Xvfb, xdotool and x11grab. A real public address: not recorded.
- `PUBLIC_COPY=1 node sites/e2e.test.mjs` fails 2 of 98 checks (1280x800 fit) on `main` at `f9069b0` too.

**Only the user can do**
- Re-record the shots, if wanted, and record shot 1 on the public address.

**AI tools**
- Grok Bot (Claude Opus) wrote the change. Prompt: take a base URL, keep the "API key required" badge out
  of every frame including the Shot 7 scroll, fail on the badge or 127.0.0.1 in view, prove it under another
  hostname, and commit no recordings.
