// Drives the reference-runtime window spike in headless Chrome over the DevTools protocol.
// Counts every browser window (page target) Chrome creates while the planner runs three
// holds and three confirms, and clicks each "Open action site" button as a visitor would.
// Usage: node sites/first-test/drive_reference.mjs <planner url> <serial|parallel> [gesture] [wait seconds]
// It also works for the same-origin planner, which never shows an Open button.
//   gesture: "gesture" (default) gives each Open click a user gesture; "nogesture" does not.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const [url, mode = "serial", gesture = "gesture", waitSeconds = "90"] = process.argv.slice(2);
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(path.join(tmpdir(), "spike-chrome-"));
const chrome = spawn("google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function version() {
  for (let i = 0; i < 50; i++) {
    try { return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); }
  }
  throw new Error("Chrome did not start");
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.onmessage = (m) => { const d = JSON.parse(m.data);
      if (d.id && this.pending.has(d.id)) { const p = this.pending.get(d.id); this.pending.delete(d.id); d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result); }
      else if (d.method) this.events.push(d); };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

const v = await version();
const ws = new WebSocket(v.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
const cdp = new Cdp(ws);
await cdp.send("Target.setDiscoverTargets", { discover: true });
const { targetId } = await cdp.send("Target.createTarget", { url });
const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
await cdp.send("Runtime.enable", {}, sessionId);

async function evaluate(expression, sid = sessionId) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + JSON.stringify(r.exceptionDetails.exception?.description));
  return r.result.value;
}

for (let i = 0; i < 100; i++) {
  const ready = await evaluate("window.__spike ? window.__spike.ready : null");
  if (ready !== null) { console.log("partners loaded:", ready); break; }
  await sleep(200);
}
console.log(await evaluate("document.getElementById('log').textContent"));

const targetsBefore = (await cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page").length;
await evaluate(`window.__spike.results = null; window.__spike.runSequence(${JSON.stringify(mode)}).then((r) => { window.__spike.results = r; }); true`);

const windows = [];
let clicks = 0;
const clicked = new Set();
const deadline = Date.now() + Number(waitSeconds) * 1000;
let results = null;
while (Date.now() < deadline) {
  for (const e of cdp.events) {
    if (e.method === "Target.targetCreated" && e.params.targetInfo.type === "page" && e.params.targetInfo.targetId !== targetId) {
      if (!windows.some((w) => w.id === e.params.targetInfo.targetId)) windows.push({ id: e.params.targetInfo.targetId, url: e.params.targetInfo.url, opener: e.params.targetInfo.openerId || null, afterClicks: clicks });
    }
  }
  // A dialog with "Open action site" waits for the visitor. Click it with a trusted click.
  const hasButton = await evaluate("!![...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Open action site')");
  if (hasButton) {
    const box = await evaluate("(() => { const b = [...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Open action site'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    if (gesture === "gesture") {
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 }, sessionId);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 }, sessionId);
    } else {
      await evaluate("[...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Open action site').click()");
    }
    clicks++;
    await sleep(1500);
  }
  results = await evaluate("window.__spike.results");
  if (results) break;
  await sleep(300);
}
await sleep(1000);
for (const e of cdp.events) {
  if (e.method === "Target.targetCreated" && e.params.targetInfo.type === "page" && e.params.targetInfo.targetId !== targetId) {
    if (!windows.some((w) => w.id === e.params.targetInfo.targetId)) windows.push({ id: e.params.targetInfo.targetId, url: e.params.targetInfo.url, opener: e.params.targetInfo.openerId || null, afterClicks: clicks });
  }
}
const targetsAfter = (await cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");
console.log("mode:", mode, "open clicks:", gesture);
console.log("planner log:");
console.log(await evaluate("document.getElementById('log').textContent"));
console.log("results:", JSON.stringify(results));
console.log("Open action site clicks:", clicks);
console.log("partner windows opened (new page targets):", windows.length);
for (const w of windows) console.log("  window", JSON.stringify(w), w.opener === targetId ? "(opened by the planner)" : "(not opened by the planner)");
console.log("windows opened by the planner:", windows.filter((w) => w.opener === targetId).length);
console.log("page targets before:", targetsBefore, "open at end:", targetsAfter.length);
chrome.kill();
process.exit(0);
