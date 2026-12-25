# Task: Trihold demo video shots 2 to 7 and stills

**Why**
The shots on `grok/trihold-video-shots` were 1280x720, came from PR #10, and needed display changes in the
recording browser. The layout fixes are now in the app, so the shots are recorded again from `main` with
PR #13. They show a 1280x720 page at device scale factor 1.5: sharp 1920x1080 frames with the interface
50% larger, close to what a phone or a small window shows.

**Done**
- `video/record.mjs` records shots 2 to 7 and the three stills from `main` at `c3e7a67` (PR #13, the same
  tree as `672a4eb`). It builds the public copy, serves it at `http://127.0.0.1:8300/trihold/planner/`, and
  opens it in headed Chrome in kiosk mode on its own 1920x1080 Xvfb display with
  `--force-device-scale-factor=1.5`. It checks that the page is a 1280x720 viewport at scale 1.5 and zoom
  1.0, and stops if not.
- Nothing is injected into the page: no zoom, transform or CSS, and no app code changed. The script reads
  the page and scrolls it. While a question is open it scrolls to the first block that shows the counter,
  so no line is cut at the top. The real pointer moves and clicks (xdotool), and is drawn in the shots and
  hidden in the stills.
- It counts console errors, page errors and failed loads from the first load on, and fails if any happen.
  The recorded run had none.
- Before each Approve it waits for `#approval[data-ready="true"]` and the expected question, then checks
  that the question was answered.
- ffmpeg x11grab, H.264, yuv420p, 30 fps, CRF 23, `+faststart`, no audio.
- Shot 1 is not recorded. It is filmed on the public address, with the browser bar, after `main` merges.

| File | Resolution | Duration (s) | Bytes |
|---|---|---|---|
| video/shot-02.mp4 | 1920x1080 | 14.0 | 707736 |
| video/shot-03.mp4 | 1920x1080 | 16.0 | 846490 |
| video/shot-04.mp4 | 1920x1080 | 20.0 | 647546 |
| video/shot-05.mp4 | 1920x1080 | 14.0 | 946389 |
| video/shot-06.mp4 | 1920x1080 | 17.0 | 803446 |
| video/shot-07.mp4 | 1920x1080 | 12.0 | 1703840 |
| video/still-01-held-confirm.png | 1920x1080 | | 135220 |
| video/still-02-partner-cancel-zero-stranded.png | 1920x1080 | | 143886 |
| video/still-03-later-slot-booked.png | 1920x1080 | | 147873 |

Shots 2 to 7 last 93 s, which leaves 15 s for shot 1.

**Shot contents**
- Shot 2: Plan, then `Contact these partners?` with the three addresses. Approve; the three cards are held
  and `Confirm these bookings?` appears. Still 1 is its last frame, without the pointer: the question, the
  three held cards and `3 on hold`.
- Shot 3: the held plan, then `Partner pages` opens and the page scrolls to the cards, the counter and the
  three partner frames with their expiry time.
- Shot 4: `Cancel this hold` on the interpreter. The clinic and the ride are released: 0 booked, 0 stranded.
  Still 2 is its last frame, without the pointer.
- Shot 5: Approve `Look for a later time?`. The cards show the new time beside the struck-out old one.
- Shot 6: Approve `Confirm these bookings at the new time?`. All three confirmed: 3 booked, 0 stranded.
  It ends at the top of the page, as still 3.
- Shot 7: the raw event log opens and scrolls from the holds and the cancel to the confirms, then closes,
  and the shot ends at the top on the three booked cards.

**Not checked**
- The script runs on Linux only (Xvfb, xdotool, x11grab). It has not been run on macOS.

**Only the user can do**
- Record shot 1 on the public address, and the voice.

**AI tools**
- Grok Bot (Claude Opus) wrote `video/record.mjs` and recorded the shots. Prompts: re-record shots 2 to 7
  and the three stills at 1920x1080 from `672a4eb` with no display or CSS changes; then rebase onto `main`
  and record a 1280x720 viewport at device scale factor 1.5.
