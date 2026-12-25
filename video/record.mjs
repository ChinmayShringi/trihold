// Records Trihold demo shots 2 to 7 and the three entry-page stills into video/.
// Shot 1 is not recorded here: it is filmed on the public address, with the browser bar.
// Usage: node video/record.mjs [--base-url <url>] [--out <folder>]
//   --base-url  the public copy's address, default http://127.0.0.1:8300/trihold/. BASE_URL also
//               sets it; the option wins. A name that resolves to this machine gets a fresh build
//               served below /trihold/ on its port. Any other address is recorded as it is served.
//   --out       where the shots and stills go, default video/.
//
// Linux only. It needs Xvfb, xdotool and ffmpeg with x11grab. It opens the planner in headed Chrome
// in kiosk mode on its own 1920x1080 display at device scale factor 1.5: a 1280x720 viewport, drawn
// sharp at 1920x1080. Nothing is injected into the page: no CSS, zoom or transform. Scripts read the
// page and scroll it, and the real pointer moves and clicks. Any console error or page error stops
// the run. So does the "API key required" badge inside the viewport in any drawn frame of a shot or
// in a still, and so does 127.0.0.1 there when the address is another one.
import { spawn, spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildPublic } from "../scripts/build-public.mjs";
import { BADGE, LOOPBACK, offending, visibleTexts, watchViewport } from "./viewport.mjs";

const { values: options } = parseArgs({ options: { "base-url": { type: "string" }, out: { type: "string" } } });
const OUT = path.resolve(options.out ?? import.meta.dirname);
mkdirSync(OUT, { recursive: true });
const WIDTH = 1920;
const HEIGHT = 1080;
const SCALE = 1.5;
const VIEW_W = WIDTH / SCALE;
const VIEW_H = HEIGHT / SCALE;
const DISPLAY = process.env.RECORD_DISPLAY ?? ":99";
const CDP_PORT = 9399;
const BASE = new globalThis.URL(options["base-url"] ?? process.env.BASE_URL ?? "http://127.0.0.1:8300/trihold/");
if (!BASE.pathname.endsWith("/")) BASE.pathname += "/";
const URL = new globalThis.URL("planner/", BASE).href;
const LOCAL = (await lookup(BASE.hostname.replace(/^\[|\]$/g, ""), { all: true })).some((a) => ["127.0.0.1", "::1"].includes(a.address));
const NEEDLES = [BADGE, LOOPBACK, BASE.host];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
process.on("exit", () => { for (const child of children.reverse()) child.kill(); });

function start(command, args, options = {}) {
  const child = spawn(command, args, { stdio: "ignore", ...options });
  children.push(child);
  return child;
}

function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return existsSync(mac) ? mac : "google-chrome";
}

const env = { ...process.env, DISPLAY };
start("Xvfb", [DISPLAY, "-screen", "0", `${WIDTH}x${HEIGHT}x24`, "-nolisten", "tcp"]);
await sleep(1000);

if (LOCAL) {
  if (BASE.pathname !== "/trihold/" || !BASE.port) throw new Error("a local address must be http://<host>:<port>/trihold/, not " + BASE.href);
  const site = await buildPublic(mkdtempSync(path.join(tmpdir(), "trihold-record-")));
  const server = start(process.execPath, [path.join(import.meta.dirname, "..", "sites", "serve.mjs"), "public", site, BASE.port], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ready, reject) => {
    server.stdout.once("data", ready);
    server.once("exit", (code) => reject(new Error("the server did not start, is port " + BASE.port + " in use? exit " + code)));
  });
}
console.log("recording " + URL + (LOCAL ? " from a fresh local build" : " as it is served"));

start(chromeBinary(), [
  "--kiosk", `--app=${URL}`, `--force-device-scale-factor=${SCALE}`, `--window-size=${WIDTH},${HEIGHT}`, "--window-position=0,0",
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${mkdtempSync(path.join(tmpdir(), "trihold-chrome-"))}`,
  "--no-first-run", "--no-default-browser-check", "--disable-session-crashed-bubble", "--password-store=basic",
], { env });

async function pageSocket() {
  for (let i = 0; i < 100; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = targets.find((t) => t.type === "page" && t.url.startsWith(URL));
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Chrome did not open the planner");
}

const ws = new WebSocket(await pageSocket());
await new Promise((r) => { ws.onopen = r; });
let lastId = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.method === "Runtime.exceptionThrown") errors.push("page error: " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
  if (d.method === "Runtime.consoleAPICalled" && ["error", "assert"].includes(d.params.type)) errors.push("console " + d.params.type + ": " + d.params.args.map((a) => a.value ?? a.description).join(" "));
  if (d.method === "Log.entryAdded" && d.params.entry.level === "error") errors.push("log error: " + d.params.entry.text + (d.params.entry.url ? " " + d.params.entry.url : ""));
  if (!d.id || !pending.has(d.id)) return;
  const p = pending.get(d.id);
  pending.delete(d.id);
  d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result);
};
function send(method, params = {}) {
  const id = ++lastId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description || ""));
  return r.result.value;
}
async function waitFor(expression, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(expression)) return;
    await sleep(50);
  }
  throw new Error("timed out waiting for " + expression);
}

// Reload once the listeners are on, so errors while the page loads are counted too.
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Page.reload", { ignoreCache: true });
await sleep(500);
await waitFor("document.readyState === 'complete' && !!window.__planner && !!customElements.get('booking-card')");
// With no window manager, Chrome's kiosk window comes up one pixel short in each direction.
const windowId = String(spawnSync("xdotool", ["search", "--onlyvisible", "--class", "chrome"], { env }).stdout).trim().split("\n").pop();
spawnSync("xdotool", ["windowsize", windowId, String(WIDTH), String(HEIGHT), "windowmove", windowId, "0", "0"], { env });
await sleep(1500);
const view = await evaluate(`({ w: innerWidth, h: innerHeight, x: screenX, y: screenY, dpr: devicePixelRatio,
  zoom: visualViewport.scale, outer: outerWidth + "x" + outerHeight })`);
console.log("viewport " + JSON.stringify(view));
if (view.w !== VIEW_W || view.h !== VIEW_H || view.x !== 0 || view.y !== 0 || view.dpr !== SCALE || view.zoom !== 1) {
  throw new Error("the page is not a 1280x720 viewport at 0,0, scale 1.5 and zoom 1.0: " + JSON.stringify(view));
}
await evaluate(`(${watchViewport})(${JSON.stringify(NEEDLES)}, ${visibleTexts})`);

// Stops the run when `hits` hold what may not be shown. Otherwise says where the address showed.
function check(label, hits) {
  const bad = offending(label, hits, BASE.hostname);
  if (bad.length) {
    for (const line of bad) console.error("FAIL " + line);
    process.exit(1);
  }
  const shown = [...new Set(hits.filter((h) => h.needle === BASE.host).map((h) => h.text))];
  console.log(label + ": no badge" + (BASE.hostname === LOOPBACK ? "" : " and no 127.0.0.1") + " in the viewport; " + BASE.host + " shown "
    + (shown.length ? "in " + shown.length + " elements: " + shown.map((t) => JSON.stringify(t)).join(", ") : "nowhere"));
}

// The viewport fills the display, so a screen pixel is a page pixel times SCALE.
const xdo = (...args) => {
  const r = spawnSync("xdotool", args, { env });
  if (r.status !== 0) throw new Error("xdotool " + args.join(" ") + " failed: " + r.stderr);
};
let pointer = { x: WIDTH - 40, y: HEIGHT - 40 };
xdo("mousemove", String(pointer.x), String(pointer.y));
async function glide(x, y, ms = 450) {
  const steps = Math.max(1, Math.round(ms / 15));
  const from = pointer;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    xdo("mousemove", String(Math.round(from.x + (x - from.x) * e)), String(Math.round(from.y + (y - from.y) * e)));
    await sleep(15);
  }
  pointer = { x, y };
}

// `find` is an expression for the element; inside a partner frame, give the partner id too.
async function centre(find, partner = null) {
  const box = await evaluate(`(() => {
    const frame = ${partner ? `document.querySelector('iframe[data-partner="${partner}"]')` : "null"};
    const doc = frame ? frame.contentDocument : document;
    const el = (${find})(doc);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const f = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: Math.round(f.left + r.left + r.width / 2), y: Math.round(f.top + r.top + r.height / 2) };
  })()`);
  if (!box) throw new Error("not on the page: " + find);
  if (box.x < 0 || box.y < 0 || box.x >= VIEW_W || box.y >= VIEW_H) throw new Error("off screen: " + find + " " + JSON.stringify(box));
  return box;
}
async function click(find, partner = null) {
  const { x, y } = await centre(find, partner);
  await glide(Math.round(x * SCALE), Math.round(y * SCALE));
  await sleep(150);
  xdo("click", "1");
}

// The planner ignores a press in a question's first half second. data-ready says when it counts.
// An answer hides the question until the next one, which lifts everything below it, so first scroll up
// as far as it takes to keep the assistant's badge below the frame.
async function answer(title, button) {
  await waitFor(`document.getElementById("approval").dataset.ready === "true" && document.getElementById("approval-title").textContent === ${JSON.stringify(title)}`);
  await scrollTo(`(() => {
    const top = (s) => document.querySelector(s).getBoundingClientRect().top;
    const lift = top('#cards') - top('#approval');
    return document.querySelector('.ns-llmbadge') ? Math.min(scrollY, top('.ns-llmbadge') + scrollY - lift - ${VIEW_H} - 12) : scrollY;
  })()`);
  await settled();
  await click(`(d) => d.getElementById("${button}")`);
  await waitFor(`document.getElementById("approval").hidden || document.getElementById("approval-title").textContent !== ${JSON.stringify(title)}`, 5000);
}

const scrollTo = (expression, behavior = "smooth") => evaluate(`(() => {
  const top = Math.max(0, Math.round(${expression}));
  scrollTo({ top, behavior: "${behavior}" });
  return top;
})()`);
const cardsTop = "document.getElementById('cards').getBoundingClientRect().top + scrollY - 8";
// At 720 px an open question pushes the counter below the fold. Scroll to the first block start that
// shows the counter, so no line is cut at the top, and never past the top of the question.
const questionTop = `(() => {
  const top = (el) => el.getBoundingClientRect().top + scrollY - 8;
  const needed = document.querySelector('booking-counter').getBoundingClientRect().bottom + scrollY - ${VIEW_H} + 12;
  const starts = [0, ...['.intro', '.request-box', '#approval'].map((s) => top(document.querySelector(s)))];
  return starts.find((y) => y >= needed) ?? starts.at(-1);
})()`;
const settled = async () => { let y; do { y = await evaluate("scrollY"); await sleep(120); } while (y !== await evaluate("scrollY")); };

function capture(args) {
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "x11grab", "-video_size", `${WIDTH}x${HEIGHT}`, ...args], { env });
  if (r.status !== 0) throw new Error("ffmpeg failed: " + r.stderr);
}
async function still(name) {
  check(name, await evaluate(`(${visibleTexts})(${JSON.stringify(NEEDLES)})`));
  const file = path.join(OUT, name);
  capture(["-draw_mouse", "0", "-i", DISPLAY + "+0,0", "-frames:v", "1", file]);
  console.log("still " + name + " " + statSync(file).size + " bytes");
}

// Records for `seconds`. `at(ms)` waits until that time after the first frame.
async function shot(number, seconds, script) {
  const file = path.join(OUT, `shot-0${number}.mp4`);
  await evaluate("__viewportWatch.reset()");
  const ffmpeg = spawn("ffmpeg", ["-y", "-f", "x11grab", "-draw_mouse", "1", "-framerate", "30", "-video_size", `${WIDTH}x${HEIGHT}`,
    "-i", DISPLAY + "+0,0", "-t", String(seconds), "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "23",
    "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], { env, stdio: ["ignore", "ignore", "pipe"] });
  children.push(ffmpeg);
  const done = new Promise((resolve, reject) => ffmpeg.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg exit " + code)))));
  await new Promise((r) => ffmpeg.stderr.on("data", (d) => { if (String(d).includes("frame=")) r(); }));
  const t0 = Date.now();
  const at = async (ms) => { const wait = t0 + ms - Date.now(); if (wait > 0) await sleep(wait); };
  await script(at);
  await done;
  const watched = await evaluate("({ frames: __viewportWatch.frames, hits: [...__viewportWatch.hits.values()] })");
  if (!watched.frames) throw new Error("shot " + number + ": no frame of the page was checked");
  check(`shot ${number} (${watched.frames} frames checked)`, watched.hits);
  console.log("shot " + number + " " + statSync(file).size + " bytes");
}

const title = "document.getElementById('approval-title').textContent";
const counter = "['.booked', '.stranded'].map((s) => document.querySelector('booking-counter').shadowRoot.querySelector(s).textContent).join()";

// Shot 2: Plan, the pre-contact card, Approve, three holds and the confirm question.
await shot(2, 14, async (at) => {
  await at(1500);
  await click("(d) => d.getElementById('start')");
  await waitFor(`${title} === "Contact these partners?"`);
  await glide(WIDTH - 40, HEIGHT - 40, 600);
  await at(3500);
  await scrollTo(questionTop);
  await at(8000);
  await answer("Contact these partners?", "approve");
  await waitFor(`${title} === "Confirm these bookings?" && !document.getElementById("approval").hidden`);
  await glide(WIDTH - 40, HEIGHT - 40, 600);
  await scrollTo(questionTop);
  await settled();
});
await still("still-01-held-confirm.png");

// Shot 3: the held plan, then Partner pages opened and the three partner frames with their expiry.
await shot(3, 16, async (at) => {
  await at(4000);
  await scrollTo("document.querySelector('details.partner-pages').getBoundingClientRect().top + scrollY - " + (VIEW_H - 80));
  await settled();
  await click("(d) => d.querySelector('details.partner-pages summary')");
  await waitFor("document.querySelector('details.partner-pages').open");
  await at(6500);
  await scrollTo(cardsTop);
  await glide(WIDTH - 40, HEIGHT - 40, 600);
});

// Shot 4: the interpreter cancels its hold; the others are released and nothing is stranded.
await shot(4, 20, async (at) => {
  await at(2500);
  const cancel = "(d) => [...d.querySelectorAll('button')].find((b) => b.textContent === 'Cancel this hold')";
  await click(cancel, "interpreter");
  await waitFor(`${title} === "Look for a later time?" && !document.getElementById("approval").hidden`);
  await scrollTo(cardsTop, "instant");
  await waitFor(`${counter} === "0,0"`);
  await glide(WIDTH - 40, HEIGHT - 40, 600);
});
await settled();
await still("still-02-partner-cancel-zero-stranded.png");

// Shot 5: Approve the search; the later time is held and shown beside the struck-out old one.
await scrollTo(questionTop, "instant");
await settled();
await shot(5, 14, async (at) => {
  await at(3000);
  await answer("Look for a later time?", "approve");
  await waitFor(`${title} === "Confirm these bookings at the new time?" && !document.getElementById("approval").hidden`);
  await glide(WIDTH - 40, HEIGHT - 40, 600);
  await scrollTo(questionTop);
});

// Shot 6: Approve the bookings at the new time; all three are confirmed.
await shot(6, 17, async (at) => {
  await at(2400);
  await answer("Confirm these bookings at the new time?", "approve");
  await waitFor(`${counter} === "3,0"`);
  await glide(WIDTH - 40, HEIGHT - 40, 600);
  await at(5000);
  await scrollTo("0");
  await settled();
});
await still("still-03-later-slot-booked.png");

// Shot 7: the raw event log, then back to the top and the three booked cards. The assistant below the
// log shows the "API key required" badge, so the log stops at the lower edge of the frame, and it is
// closed from where it was opened: closing it lower down would lift the badge into view.
const logOpener = "document.querySelector('details.log').getBoundingClientRect().top + scrollY - " + (VIEW_H - 80);
await shot(7, 12, async (at) => {
  await at(800);
  await scrollTo(logOpener);
  await settled();
  await click("(d) => d.querySelector('details.log summary')");
  await waitFor("document.querySelector('details.log').open");
  await scrollTo("document.querySelector('details.log').getBoundingClientRect().bottom + scrollY - " + (VIEW_H - 8));
  await settled();
  await glide(WIDTH - 40, HEIGHT - 40, 500);
  await at(4500);
  await evaluate("document.getElementById('log').scrollTo({ top: document.getElementById('log').scrollHeight, behavior: 'smooth' })");
  await at(7000);
  await scrollTo(logOpener);
  await settled();
  await click("(d) => d.querySelector('details.log summary')");
  await scrollTo("0");
  await glide(WIDTH - 40, HEIGHT - 40, 600);
});

console.log("result " + await evaluate("document.getElementById('result').textContent") + "; counter " + await evaluate(counter));
console.log(errors.length + " console or page errors");
for (const error of errors) console.log("  " + error);
process.exit(errors.length ? 1 : 0);
