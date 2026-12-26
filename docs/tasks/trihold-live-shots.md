# Task: record shots 2 to 7 and the stills on the public address

Scope: `video/shot-02.mp4` to `video/shot-07.mp4`, `video/still-*.png`. No code changed. Shot 1 not touched.

**Done**
- `node video/record.mjs --base-url https://chinmayshringi.github.io/trihold/` on `main` at `1c91e20`: exit 0,
  0 console or page errors, result `confirmed: 3 booked, 0 stranded`.
- Frames checked per shot: 2: 867, 3: 980, 4: 1224, 5: 864, 6: 1040, 7: 738. None with the
  "API key required" badge or 127.0.0.1 in view, and none in the three stills.
- Shots 2, 3, 5 and 6 and still 1 show `https://chinmayshringi.github.io/trihold/interpreter/`, `.../ride/`
  and `.../clinic/`. The Shot 7 log shows `loaded frame for <partner> at https://chinmayshringi.github.io`,
  the origin only, as the planner writes it.
- `still-03-later-slot-booked.png` came out byte for byte the same as before: it shows no address.
- All clips are 1920x1080 h264 at 30 fps; ffmpeg blackdetect finds no black segment.

**Tests** (Linux, this branch)
- Unit: 131 tests, 130 pass. `video/viewport.test.mjs` fails in its teardown in 2 of 5 runs with
  `ENOTEMPTY` removing the Chrome profile folder. That file has the same code on `main`.
- `node sites/e2e.test.mjs`: 114 checks, 114 pass.
- `PUBLIC_COPY=1 node sites/e2e.test.mjs`: 98 checks, 96 pass. The 2 failures are the 1280x800 fit checks,
  already failing on `main`.

**Only the user can do**
- Record shot 1 on the public address, and publish the video.

**AI tools**
- Grok Bot (Claude Opus) ran the recording and the checks. Prompt: record shots 2 to 7 and the stills
  against the live public URL, confirm the frame guard passes, and commit only the recordings.
