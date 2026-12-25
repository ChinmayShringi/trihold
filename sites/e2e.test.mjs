// End-to-end tests for the planner and the three partner sites, in headless Chrome.
// Starts the five local servers and Chrome itself, and stops them at the end.
// Usage: node sites/e2e.test.mjs
//        PUBLIC_COPY=1 node sites/e2e.test.mjs    the same checks on the public copy, below a folder
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildPublic } from "../scripts/build-public.mjs";

// The public copy has its own ports, so both runs can go on at the same time.
const PUBLIC = Boolean(process.env.PUBLIC_COPY);
const PATHS = PUBLIC ? "http://127.0.0.1:8200/trihold/planner/" : "http://127.0.0.1:8100/planner/";
const ORIGINS = "http://127.0.0.1:8110/?layout=origins";
const LAYOUTS = PUBLIC ? [["public copy", PATHS]] : [["base paths", PATHS], ["separate origins", ORIGINS]];
const CLINIC = PUBLIC ? "http://127.0.0.1:8200/trihold/clinic/" : "http://127.0.0.1:8111/";
const STRANGER = PUBLIC ? "http://127.0.0.1:8212/" : "http://127.0.0.1:8112/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

const serve = path.join(import.meta.dirname, "serve.mjs");
async function startServers() {
  const list = PUBLIC
    ? [["public", await buildPublic(mkdtempSync(path.join(tmpdir(), "trihold-public-"))), "8200"], ["site", "interpreter", "8212"]]
    : [["paths", "8100"], ["site", "planner", "8110"], ["site", "clinic", "8111"], ["site", "interpreter", "8112"], ["site", "ride", "8113"]];
  const servers = list.map((args) => spawn(process.execPath, [serve, ...args], { stdio: ["ignore", "pipe", "inherit"] }));
  process.on("exit", () => { for (const child of servers) child.kill(); });
  await Promise.all(servers.map((server) => new Promise((ready, reject) => {
    server.stdout.once("data", ready);
    server.once("exit", (code) => reject(new Error("a server did not start, is its port in use? exit " + code)));
  })));
}

// The parts below do not depend on each other. Without an argument this file starts the
// servers and three copies of itself, each with its own Chrome and every third part.
const WORKERS = 3;
const parts = [];
const part = (run) => parts.push(run);

function runWorker(number) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [import.meta.filename, String(number)], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    let sent = null;
    child.once("message", (message) => { sent = message; });
    child.once("exit", () => resolve(sent ?? [{ name: "browser " + number + " stopped before its parts were done", ok: false }]));
  });
}

if (process.argv[2] === undefined) {
  await startServers();
  const all = (await Promise.all(Array.from({ length: WORKERS }, (_, number) => runWorker(number)))).flat();
  const failures = all.filter((r) => !r.ok);
  for (const failure of failures) console.log("FAILED: " + failure.name);
  console.log(all.length + " checks, " + (all.length - failures.length) + " pass, " + failures.length + " fail");
  process.exit(failures.length ? 1 : 0);
}
const worker = Number(process.argv[2]);

const port = (PUBLIC ? 9800 : 9500) + worker * 100 + Math.floor(Math.random() * 100);
const profile = mkdtempSync(path.join(tmpdir(), "sites-e2e-"));
// AGENTS.md rule 9: CHROME, then the macOS app path, then google-chrome.
function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return existsSync(mac) ? mac : "google-chrome";
}
const chrome = spawn(chromeBinary(), ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });

process.on("exit", () => chrome.kill());

async function version() {
  for (let i = 0; i < 50; i++) {
    try { return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); }
  }
  throw new Error("Chrome did not start");
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.contexts = new Map();
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.method === "Runtime.executionContextCreated") {
        const c = d.params.context;
        if (c.auxData && c.auxData.isDefault) this.contexts.set(d.sessionId + ":" + c.auxData.frameId, { sessionId: d.sessionId, id: c.id });
      } else if (d.method === "Runtime.executionContextsCleared") {
        for (const k of [...this.contexts.keys()]) if (k.startsWith(d.sessionId + ":")) this.contexts.delete(k);
      }
      if (d.id && this.pending.has(d.id)) {
        const p = this.pending.get(d.id);
        this.pending.delete(d.id);
        d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result);
      }
    };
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

async function open(url) {
  const { targetId } = await cdp.send("Target.createTarget", { url });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Page.enable", {}, sessionId);
  const page = {
    targetId,
    sessionId,
    async eval(expression) {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description || ""));
      return r.result.value;
    },
    async waitFor(expression, ms = 15000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await page.eval(expression)) return true;
        await sleep(100);
      }
      throw new Error("timed out waiting for " + expression);
    },
    async close() { await cdp.send("Target.closeTarget", { targetId }); },
  };
  await page.waitFor("document.readyState === 'complete' && !!window.__planner || document.readyState === 'complete' && !!window.__partner");
  return page;
}

// Partner frames share the planner's process, so they are reached through their
// execution contexts, found by the frame URL in the page's frame tree.
async function childFrames(page) {
  const { frameTree } = await cdp.send("Page.getFrameTree", {}, page.sessionId);
  return frameTree.childFrames ? frameTree.childFrames.map((f) => f.frame) : [];
}

async function partnerFrame(page, partner) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    for (const f of await childFrames(page)) {
      const ctx = cdp.contexts.get(page.sessionId + ":" + f.id);
      if (!ctx) continue;
      const r = await cdp.send("Runtime.evaluate", { expression: "window.__partner ? window.__partner.partner : null", returnByValue: true, contextId: ctx.id }, page.sessionId);
      if (r.result && r.result.value === partner) return { sessionId: page.sessionId, contextId: ctx.id };
    }
    await sleep(150);
  }
  throw new Error("no frame for " + partner);
}

async function inFrame(frame, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, contextId: frame.contextId }, frame.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description || ""));
  return r.result.value;
}

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail === undefined ? "" : ": " + JSON.stringify(detail)));
}

const framesOnPage = "document.querySelectorAll('iframe[data-partner]').length";
const cardShown = "!document.getElementById('approval').hidden";
const cardTitle = "document.getElementById('approval-title').textContent";

// script, if given, runs in every partner frame before the partner's own code.
async function planToConfirmCard(url, script = null) {
  const page = await open(url);
  if (script) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: script }, page.sessionId);
  await page.eval("document.getElementById('start').click()");
  await page.waitFor(cardShown);
  return page;
}

// A question takes no answer in its first half second. The card says when it does.
const takesAnswers = "document.getElementById('approval').dataset.ready === 'true'";
async function answer(page, button) {
  await page.waitFor(takesAnswers);
  await page.eval(`document.getElementById("${button}").click()`);
}
const approve = (page) => answer(page, "approve");
const decline = (page) => answer(page, "decline");

// 1. No partner frame on load, and none while the contact card waits.
for (const [label, url] of LAYOUTS) part(async () => {
  const page = await open(url);
  await sleep(1500);
  const onLoad = await page.eval(framesOnPage);
  const iframesAnywhere = (await childFrames(page)).length;
  await page.eval("document.getElementById('start').click()");
  await page.waitFor(cardShown);
  await sleep(800);
  const whileAsking = await page.eval(framesOnPage);
  const title = await page.eval(cardTitle);
  const rows = await page.eval("[...document.querySelectorAll('#approval-rows tr')].map(r => [...r.children].map(c => c.textContent))");
  check(label + ": no partner frame on load", onLoad === 0 && iframesAnywhere === 0, { onLoad, iframesAnywhere });
  check(label + ": no partner frame before contact approval", whileAsking === 0, { whileAsking, title });
  check(label + ": contact card names address, purpose and slot for each partner", rows.length === 3 && rows.every((r) => r.length === 4 && r.every(Boolean)), rows);

  // Decline contact: still no frame.
  await decline(page);
  await sleep(800);
  const afterDecline = await page.eval(framesOnPage);
  const text = await page.eval("document.getElementById('result').textContent");
  check(label + ": declining contact loads no partner frame", afterDecline === 0 && text.startsWith("Not started"), { afterDecline, text });
  await page.close();
});

// 2. Full plan on base paths and on separate origins.
for (const [label, url] of LAYOUTS) part(async () => {
  const page = await planToConfirmCard(url);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const frames = await page.eval(framesOnPage);
  const origins = await page.eval("[...document.querySelectorAll('iframe[data-partner]')].map(f => new URL(f.src).origin)");
  const held = [];
  for (const p of ["clinic", "interpreter", "ride"]) {
    const f = await partnerFrame(page, p);
    held.push(await inFrame(f, "window.__partner.snapshot().map(h => h.state)"));
  }
  check(label + ": three frames loaded after approval, all held before confirm", frames === 3 && held.every((h) => h.length === 1 && h[0] === "held"), { frames, origins, held });
  await approve(page);
  await page.waitFor("window.__planner.last !== null", 20000);
  const last = await page.eval("(({outcome, booked, stranded, partners}) => ({outcome, booked, stranded, partners: partners.map(p => p.id + ':' + p.state)}))(window.__planner.last)");
  const events = await page.eval("window.__planner.last.events.filter(e => e.event === 'confirmed').map(e => e.partner)");
  check(label + ": all three confirmed, interpreter first", last.outcome === "confirmed" && last.booked === 3 && events.join() === "interpreter,ride,clinic", { last, events });
  const after = await page.eval(framesOnPage);
  check(label + ": frames stay loaded after the plan ends", after === 3, { after });
  await page.close();
});

// 3. Decline the confirm: nothing booked, holds released.
part(async () => {
  const page = await planToConfirmCard(PATHS);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const saved = [];
  for (const p of ["clinic", "interpreter", "ride"]) saved.push(await partnerFrame(page, p));
  await decline(page);
  await page.waitFor("window.__planner.last !== null", 20000);
  const last = await page.eval("(({outcome, booked, stranded}) => ({outcome, booked, stranded}))(window.__planner.last)");
  const states = [];
  for (const f of saved) states.push(await inFrame(f, "window.__partner.snapshot().map(h => h.state)"));
  check("declining the confirm releases every hold", last.outcome === "declined" && last.booked === 0 && states.every((s) => s[0] === "released"), { last, states });
  await page.close();
});

// 4. Interpreter cancels while the confirm card waits.
part(async () => {
  const page = await planToConfirmCard(PATHS);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const frames = {};
  for (const p of ["clinic", "interpreter", "ride"]) frames[p] = await partnerFrame(page, p);
  const cancelled = await inFrame(frames.interpreter, "window.__partner.cancel(window.__partner.snapshot()[0].holdId)");
  await page.waitFor("window.__planner.last !== null", 20000);
  const last = await page.eval("(({outcome, booked, stranded, reason, partners}) => ({outcome, booked, stranded, reason, partners: partners.map(p => p.id + ':' + p.state)}))(window.__planner.last)");
  const states = {};
  for (const p of ["clinic", "interpreter", "ride"]) states[p] = await inFrame(frames[p], "window.__partner.snapshot().map(h => h.state)");
  check("partner cancel after hold releases the others, 0 booked, 0 stranded",
    cancelled === true && last.booked === 0 && last.stranded === 0 && states.clinic[0] === "released" && states.ride[0] === "released" && states.interpreter[0] === "cancelled",
    { last, states });
  await page.close();
});

// 5. Holds expire by themselves.
part(async () => {
  const page = await planToConfirmCard(PATHS + "?holdMs=2500");
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const frames = {};
  for (const p of ["clinic", "interpreter", "ride"]) frames[p] = await partnerFrame(page, p);
  await sleep(3500);
  const states = {};
  for (const p of ["clinic", "interpreter", "ride"]) states[p] = await inFrame(frames[p], "window.__partner.snapshot().map(h => h.state)");
  await page.waitFor("window.__planner.last !== null", 20000);
  const last = await page.eval("(({outcome, booked, stranded, reason}) => ({outcome, booked, stranded, reason}))(window.__planner.last)");
  // The first hold to run out makes the planner release the others, often before their own time is up.
  const ends = Object.values(states).map((s) => s[0]);
  check("holds expire by themselves and the plan ends with nothing booked",
    ends.includes("expired") && ends.every((s) => s === "expired" || s === "released") && last.booked === 0 && last.stranded === 0 && last.outcome === "released",
    { states, last });
  await page.close();
});

// 6. Storage stays unused in the partner frames too.
part(async () => {
  const [label, url] = LAYOUTS.at(-1);
  const page = await planToConfirmCard(url);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const stored = {};
  for (const p of ["clinic", "interpreter", "ride"]) {
    const f = await partnerFrame(page, p);
    stored[p] = await inFrame(f, "localStorage.length + sessionStorage.length");
  }
  check(label + ": partner frames use no localStorage or sessionStorage", Object.values(stored).every((n) => n === 0), stored);
  await page.close();
});

// 7. Messages from a window that is not the parent, or from an unlisted origin, get no answer.
part(async () => {
  const planner = await open(PATHS);
  const answer = await planner.eval(`(async () => {
    const frame = document.createElement("iframe");
    frame.src = ${JSON.stringify(CLINIC)};
    document.body.append(frame);
    await new Promise((r) => frame.onload = r);
    const replies = [];
    window.addEventListener("message", (e) => { if (e.data && e.data.channel === "all-or-none") replies.push(e.data); });
    // The planner origin is listed, but this message is sent from the planner, which is the parent. Expect an answer.
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 1, action: "hold", slot: "2027-01-13 10:00", idempotencyKey: "k1" }, ${JSON.stringify(new URL(CLINIC).origin)});
    await new Promise((r) => setTimeout(r, 800));
    const held = replies.find((m) => m.kind === "reply" && m.id === 1);
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 2, action: "confirm", holdId: held && held.reply.holdId, idempotencyKey: "k2" }, ${JSON.stringify(new URL(CLINIC).origin)});
    await new Promise((r) => setTimeout(r, 800));
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 3, action: "release", holdId: held && held.reply.holdId, idempotencyKey: "k3" }, ${JSON.stringify(new URL(CLINIC).origin)});
    await new Promise((r) => setTimeout(r, 800));
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 4, action: "hold", slot: "2027-01-12 03:00", idempotencyKey: "k4" }, ${JSON.stringify(new URL(CLINIC).origin)});
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 5, action: "times" }, ${JSON.stringify(new URL(CLINIC).origin)});
    await new Promise((r) => setTimeout(r, 800));
    const confirm = replies.find((m) => m.kind === "reply" && m.id === 2);
    const release = replies.find((m) => m.kind === "reply" && m.id === 3);
    const answerTo = (id) => replies.find((m) => m.kind === "reply" && m.id === id)?.reply;
    return { notOffered: answerTo(4), times: answerTo(5), held: held && held.reply, confirm: confirm && confirm.reply, release: release && release.reply };
  })()`);
  check("release of a confirmed hold is not answered released",
    answer.held && answer.held.status === "held" && answer.confirm && answer.confirm.status === "confirmed" && answer.release && answer.release.status !== "released",
    answer);
  check("a partner refuses a time it does not offer, and lists its open times without the booked one",
    answer.notOffered?.status === "refused" && answer.times?.status === "times" && answer.times.slots.length > 0 && !answer.times.slots.includes("2027-01-13 10:00"),
    { notOffered: answer.notOffered, times: answer.times });
  await planner.close();

  const stranger = await open(STRANGER);
  const ignored = await stranger.eval(`(async () => {
    const frame = document.createElement("iframe");
    frame.src = ${JSON.stringify(CLINIC)};
    document.body.append(frame);
    await new Promise((r) => frame.onload = r);
    const replies = [];
    window.addEventListener("message", (e) => { if (e.data && e.data.channel === "all-or-none" && e.data.kind === "reply") replies.push(e.data); });
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 7, action: "hold", slot: "stranger-slot", idempotencyKey: "s1" }, ${JSON.stringify(new URL(CLINIC).origin)});
    await new Promise((r) => setTimeout(r, 1000));
    return replies.length;
  })()`);
  check("partner ignores a planner address that is not on its list", ignored === 0, { replies: ignored });
  await stranger.close();
});

// 8. No localStorage use.
part(async () => {
  const page = await open(PATHS);
  const stored = await page.eval("localStorage.length");
  check("planner uses no localStorage", stored === 0, { stored });
  await page.close();
});

// 9. The booking board from ui/ follows the live coordinator events, and held events carry expiresAt.
for (const [label, url] of LAYOUTS) part(async () => {
  const page = await planToConfirmCard(url);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const heldCards = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look + ':' + c.shadowRoot.querySelector('.count').textContent.trim())");
  const heldEvents = await page.eval("window.__plannerEvents.filter(e => e.event === 'held').map(e => typeof e.expiresAt + ':' + (e.expiresAt > Date.now()))");
  const times = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.getAttribute('partner') + ' ' + c.shadowRoot.querySelector('.slot').textContent)");
  check(label + ": each card shows the time from the partner list", times.length === 3 && times.every((s) => s.includes(s.startsWith("ride") ? "2027-01-12 09:30" : "2027-01-12 10:00")), { times });
  await approve(page);
  await page.waitFor("window.__planner.last !== null", 20000);
  const doneCards = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look)");
  const counter = await page.eval("document.querySelector('booking-counter').shadowRoot.textContent.replace(/\s+/g, ' ').trim()");
  check(label + ": booking board shows three held cards with a countdown, then three confirmed",
    heldCards.length === 3 && heldCards.every((c) => c.startsWith("held:") && /\d/.test(c)) && doneCards.every((c) => c === "confirmed") && heldEvents.length === 3 && heldEvents.every((e) => e === "number:true"),
    { heldCards, doneCards, counter, heldEvents });
  await page.close();
});

// 10. The Plan button cannot start a second plan while one is running.
part(async () => {
  const page = await open(PATHS);
  const canStart = "!document.getElementById('start').disabled";
  await page.eval("document.getElementById('start').click()");
  await page.waitFor(cardShown);
  const asking = await page.eval(canStart);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const confirming = await page.eval(canStart);
  await page.eval("document.getElementById('start').click()");
  await sleep(300);
  const frames = await page.eval(framesOnPage);
  const title = await page.eval(cardTitle);
  check("Plan does nothing while a plan is running", !asking && !confirming && frames === 3 && title.startsWith("Confirm"), { asking, confirming, frames, title });
  if (title.startsWith("Confirm")) {
    await approve(page);
    await page.waitFor("window.__planner.last !== null", 20000);
    check("Plan works again after the plan ends", await page.eval(canStart));
  }
  await page.close();
});

// The board's sample replay has keyboard shortcuts. On the planner it must never show sample bookings.
part(async () => {
  const looks = "[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look).join()";
  const pressAll = "for (const key of [' ', 'k', 'ArrowRight', 'n', 'n', 'n', 'n', 'n', 'n', 'r', 'n']) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))";
  const page = await open(PATHS + "?scenario=demo&events=9");
  const before = await page.eval(looks);
  check("the address cannot show sample bookings on the planner", before === "free,free,free", { before });
  await page.eval(pressAll);
  await sleep(1500);
  const idle = await page.eval(looks);
  await page.eval("(() => { const box = document.getElementById('request'); box.focus(); box.value = ''; })()");
  for (const text of ["n", " ", "k"]) await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: text, text }, page.sessionId);
  const typed = await page.eval("document.getElementById('request').value");
  check("every key types into the request box", typed === "n k", { typed });
  await page.eval("document.getElementById('request').value = 'all three'; document.getElementById('start').click()");
  await page.waitFor(cardShown);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  await page.eval(pressAll);
  await sleep(300);
  const live = await page.eval(looks);
  check("key presses never show sample bookings on the planner", idle === before && live === "held,held,held", { before, idle, live });
  await page.close();
});

// 11. When a partner cancels, the question about confirming goes away.
part(async () => {
  const page = await planToConfirmCard(PATHS);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const frame = await partnerFrame(page, "interpreter");
  await inFrame(frame, "window.__partner.cancel(window.__partner.snapshot()[0].holdId)");
  await page.waitFor("window.__planner.last !== null", 20000);
  await sleep(200);
  const question = await page.eval(cardTitle);
  check("the confirm question goes away when a partner cancels", question === "Look for a later time?", { question });
  await decline(page);
  await page.waitFor("!document.getElementById('start').disabled");

  // A second plan on the same page starts from a clean board and books everything.
  await page.eval("window.__planner.last = null; document.getElementById('start').click()");
  await page.waitFor(cardShown);
  const looks = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look)");
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  await approve(page);
  await page.waitFor("window.__planner.last !== null", 20000);
  const last = await page.eval("(({outcome, booked, stranded}) => ({outcome, booked, stranded}))(window.__planner.last)");
  const counter = await page.eval("document.querySelector('booking-counter').shadowRoot.textContent.replace(/\\s+/g, ' ').trim()");
  const done = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look)");
  check("a second plan starts clean and books all three", looks.every((l) => l === looks[0]) && last.booked === 3 && done.every((l) => l === "confirmed"), { looks, last, counter, done });
  await page.close();
});

// 12. A later time: the interpreter cancels, the others release, and a time that suits all three is booked.
const PARTNER_IDS = ["clinic", "interpreter", "ride"];
const look = "[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look).join()";
const cardTimes = "Object.fromEntries([...document.querySelectorAll('booking-card')].map(c => [c.getAttribute('partner'), [c.getAttribute('slot'), c.getAttribute('previous-slot')]]))";
const tally = "['.booked', '.stranded'].map(s => document.querySelector('booking-counter').shadowRoot.querySelector(s).textContent).join()";
const resultText = "document.getElementById('result').textContent";
const LATER = "Look for a later time?";
const waitForQuestion = (page, title) => page.waitFor(cardShown + " && " + cardTitle + " === " + JSON.stringify(title), 20000);

// Runs a plan up to the first confirm question, and records every request each partner gets.
async function planHeld(url, script) {
  const page = await planToConfirmCard(url, script);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const frames = {};
  for (const p of PARTNER_IDS) {
    frames[p] = await partnerFrame(page, p);
    await inFrame(frames[p], "window.__asked = []; window.addEventListener('message', (e) => { if (e.data?.kind === 'request') window.__asked.push(e.data.action); }, true); true");
  }
  return { page, frames };
}
async function fromPartners(frames, expression) {
  const answers = {};
  for (const p of PARTNER_IDS) answers[p] = await inFrame(frames[p], expression);
  return answers;
}
const cancelHeld = (frame) => inFrame(frame, "window.__partner.cancel(window.__partner.snapshot().find(h => h.state === 'held').holdId)");
const holdStates = "window.__partner.snapshot().map(h => h.slot + ' ' + h.state)";

for (const [label, url] of LAYOUTS) part(async () => {
  const { page, frames } = await planHeld(url);
  // The way a person does it: the Cancel button on the interpreter's own page.
  await inFrame(frames.interpreter, "[...document.querySelectorAll('#holds button')].find(b => b.textContent === 'Cancel this hold').click()");
  await waitForQuestion(page, LATER);
  await sleep(500);
  const waiting = { looks: await page.eval(look), tally: await page.eval(tally), note: await page.eval("document.getElementById('approval-note').textContent"), asked: await fromPartners(frames, "window.__asked.join()") };
  check(label + ": after a cancel the others are released, the counter reads 0 booked and 0 stranded, and no partner is asked for times yet",
    waiting.looks === "released,released,released" && waiting.tally === "0,0" && waiting.note.startsWith("Synthetic interpreter agency cancelled.") &&
      waiting.asked.clinic === "release" && waiting.asked.ride === "release" && waiting.asked.interpreter === "",
    waiting);
  const rows = await page.eval("[...document.querySelectorAll('#approval-rows tr')].map(r => [...r.children].map(c => c.textContent))");
  check(label + ": the later-time question names address, purpose and slot for each partner",
    rows.length === 3 && rows.every((r) => r.length === 4 && r.every(Boolean) && r[3].startsWith("After 2027-01-12 ")), rows);
  await approve(page);
  await waitForQuestion(page, "Confirm these bookings at the new time?");
  const held = { looks: await page.eval(look), times: await page.eval(cardTimes), rows: await page.eval("[...document.querySelectorAll('#approval-rows tr')].map(r => r.lastChild.textContent)") };
  check(label + ": all three are held at 14:00, with the ride at 13:30, and nothing is booked before the user says yes again",
    held.looks === "held,held,held" && held.rows.join() === "2027-01-12 14:00,2027-01-12 13:30,2027-01-12 14:00" &&
      held.times.clinic.join() === "2027-01-12 14:00,2027-01-12 10:00" && held.times.interpreter.join() === "2027-01-12 14:00,2027-01-12 10:00" && held.times.ride.join() === "2027-01-12 13:30,2027-01-12 09:30" &&
      (await page.eval(tally)) === "0,0",
    held);
  const oldTimes = await page.eval("[...document.querySelectorAll('booking-card')].map(c => { const old = c.shadowRoot.querySelector('.previous'); return old && old.getBoundingClientRect().width > 0 ? old.textContent : null; })");
  check(label + ": each card also shows the time it had before",
    oldTimes.join() === "Previous time 2027-01-12 10:00,Previous time 2027-01-12 10:00,Previous time 2027-01-12 09:30", oldTimes);
  await approve(page);
  await page.waitFor("window.__planner.last?.outcome === 'confirmed'", 20000);
  const end = { looks: await page.eval(look), tally: await page.eval(tally), text: await page.eval(resultText), partners: await fromPartners(frames, holdStates) };
  check(label + ": all three are booked at the new time and nothing is left at the old one",
    end.looks === "confirmed,confirmed,confirmed" && end.tally === "3,0" && end.text === "confirmed: 3 booked, 0 stranded" &&
      end.partners.clinic.join() === "2027-01-12 10:00 released,2027-01-12 14:00 confirmed" &&
      end.partners.interpreter.join() === "2027-01-12 10:00 cancelled,2027-01-12 14:00 confirmed" &&
      end.partners.ride.join() === "2027-01-12 09:30 released,2027-01-12 13:30 confirmed",
    end);
  await sleep(300);
  check(label + ": no question is left on the screen after everything is booked", !(await page.eval(cardShown)));
  await page.close();
});

// 13. Saying no to the later time sends nothing, and the next plan starts at the first times again.
part(async () => {
  const { page, frames } = await planHeld(PATHS);
  await cancelHeld(frames.clinic);
  await waitForQuestion(page, LATER);
  await decline(page);
  await page.waitFor("!document.getElementById('start').disabled");
  await sleep(500);
  const asked = await fromPartners(frames, "window.__asked.join()");
  const text = await page.eval(resultText);
  check("declining the later time sends no partner request and ends the plan with nothing booked",
    asked.interpreter === "release" && asked.ride === "release" && asked.clinic === "" && text === "released: 0 booked, 0 stranded" && !(await page.eval(cardShown)), { asked, text });
  await page.close();
});

// 14. Partners keep cancelling: each time is tried once, and the search ends.
part(async () => {
  const { page, frames } = await planHeld(PATHS);
  const tried = [];
  for (const who of ["interpreter", "ride", "clinic"]) {
    await page.waitFor(cardShown + " && " + cardTitle + ".startsWith('Confirm')", 20000);
    tried.push((await page.eval(cardTimes)).clinic[0]);
    await cancelHeld(frames[who]);
    await waitForQuestion(page, LATER);
    await approve(page);
  }
  await page.waitFor("!document.getElementById('start').disabled", 20000);
  const text = await page.eval(resultText);
  const partners = await fromPartners(frames, "window.__partner.snapshot().map(h => h.state).join()");
  check("three cancels in a row try three different times, then the plan ends with nothing held",
    tried.join() === "2027-01-12 10:00,2027-01-12 14:00,2027-01-13 10:00" && text === "released: 0 booked, 0 stranded. No later time suits everyone." &&
      Object.values(partners).every((states) => !/held|confirmed/.test(states)) && (await page.eval(tally)) === "0,0", { tried, text, partners });
  // The next plan forgets the later times.
  await page.eval("document.getElementById('start').click()");
  await waitForQuestion(page, "Contact these partners?");
  const times = await page.eval(cardTimes);
  check("a new plan shows the first times again", times.clinic.join() === "2027-01-12 10:00," && times.ride.join() === "2027-01-12 09:30,", { times });
  await page.close();
});

// 15. A partner that never shares its times cannot block the page.
part(async () => {
  const deaf = "if (location.pathname.includes('/ride/')) window.addEventListener('message', (e) => { if (e.data?.action === 'times') e.stopImmediatePropagation(); })";
  const { page, frames } = await planHeld(PATHS, deaf);
  await cancelHeld(frames.interpreter);
  await waitForQuestion(page, LATER);
  await approve(page);
  await page.waitFor("!document.getElementById('start').disabled", 15000);
  const text = await page.eval(resultText);
  check("a partner that never shares its times ends the search with nothing booked",
    text === "released: 0 booked, 0 stranded. No later time was found: Synthetic accessible ride service did not share its open times.", { text });
  await page.close();
});

// 16. No later time is offered when the user said no, and a partner's Cancel button keeps the keyboard focus.
part(async () => {
  const { page, frames } = await planHeld(PATHS);
  await page.eval("document.querySelector('details.partner-pages').open = true");
  const kept = await inFrame(frames.clinic, "(async () => { const button = document.querySelector('#holds button'); button.focus(); await new Promise((r) => setTimeout(r, 2300)); return button.isConnected && document.activeElement === button; })()");
  check("a partner's Cancel button is not replaced while nothing changes", kept);
  const seen = await page.eval("[...document.querySelectorAll('#frames iframe')].map(f => f.getBoundingClientRect()).every(b => b.width > 200 && b.height > 100)");
  check("the partner pages can be opened and seen on the planner", seen);
  await decline(page);
  await page.waitFor("!document.getElementById('start').disabled");
  check("no later time is offered after the user declines", !(await page.eval(cardShown)) && (await page.eval(resultText)) === "declined: 0 booked, 0 stranded");
  await page.close();
});

// 17. Layout: the page is never wider than the screen, and the video's parts fit one screen.
async function viewport(page, width, height, reduced) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 }, page.sessionId);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }] }, page.sessionId);
  await sleep(200);
}
const layout = `(() => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { top: b.top + scrollY, bottom: b.bottom + scrollY, left: b.left, right: b.right }; };
  const rows = [...document.querySelectorAll("#approval-rows tr")].map(box);
  const log = document.getElementById("log");
  return {
    scrollWidth: document.documentElement.scrollWidth,
    request: box(document.querySelector(".request-box")),
    approval: box(document.getElementById("approval")),
    approve: box(document.getElementById("approve")),
    decline: box(document.getElementById("decline")),
    cards: [...document.querySelectorAll("booking-card")].map(box),
    counter: box(document.querySelector("booking-counter")),
    assistant: box(document.getElementById("assistant")),
    rows,
    rowsStacked: rows.length === 3 && rows[1].top >= rows[0].bottom && rows[2].top >= rows[1].bottom && rows.every((r) => r.right <= innerWidth),
    logClosed: !log.closest("details").open,
    logScrollsInside: getComputedStyle(log).overflowX === "auto" && log.getBoundingClientRect().right <= innerWidth,
  };
})()`;
const r1 = (n) => Math.round(n);
async function laterLayout(width, height, reduced) {
  const { page, frames } = await planHeld(PATHS);
  await viewport(page, width, height, reduced);
  await cancelHeld(frames.interpreter);
  await waitForQuestion(page, LATER);
  const later = await page.eval(layout);
  await page.close();
  return { later };
}
for (const reduced of [false, true]) part(async () => {
  const tag = reduced ? "reduced motion" : "normal motion";
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const size = width + "x" + height;
    const page = await open(PATHS);
    await viewport(page, width, height, reduced);
    await page.eval("document.getElementById('start').click()");
    await page.waitFor(cardShown);
    await approve(page);
    await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
    const m = await page.eval(layout);
    check(size + " " + tag + ": page is not wider than the screen with the confirm card open and the log closed",
      m.scrollWidth <= width && m.logClosed, { scrollWidth: m.scrollWidth, logClosed: m.logClosed });
    const { later } = await laterLayout(width, height, reduced);
    check(size + " " + tag + ": the later-time question and its buttons are on the first screen, and the page is not wider than the screen",
      later.scrollWidth <= width && later.approval.top >= 0 && later.approve.bottom <= height - 20 && later.decline.bottom <= height - 20,
      { scrollWidth: later.scrollWidth, approveBottom: r1(later.approve.bottom), declineBottom: r1(later.decline.bottom) });
    if (width === 1280) {
      const laterBottom = Math.max(later.counter.bottom, ...later.cards.map((c) => c.bottom));
      check(size + " " + tag + ": the later-time question, the three booking cards and the counter fit one screen", laterBottom <= height - 20, { cardsAndCounterBottom: r1(laterBottom) });
      const bottom = Math.max(m.counter.bottom, ...m.cards.map((c) => c.bottom));
      const top = Math.min(m.request.top, m.approval.top);
      check(size + " " + tag + ": request, open approval card with its buttons, three booking cards and counter fit one screen",
        top >= 0 && m.approve.bottom <= height - 20 && m.decline.bottom <= height - 20 && bottom <= height - 20 && m.cards.length === 3,
        { top: r1(top), approveBottom: r1(m.approve.bottom), declineBottom: r1(m.decline.bottom), cardsAndCounterBottom: r1(bottom) });
    } else {
      check(size + " " + tag + ": each partner in the approval card is a stacked block, and Approve and Decline are on the first screen",
        m.rowsStacked && m.approve.bottom <= height - 20 && m.decline.bottom <= height - 20,
        { rowsStacked: m.rowsStacked, approveBottom: r1(m.approve.bottom), declineBottom: r1(m.decline.bottom) });
      check(size + " " + tag + ": booking cards and counter come before the assistant",
        Math.max(m.counter.bottom, ...m.cards.map((c) => c.bottom)) <= m.assistant.top,
        { counterBottom: r1(m.counter.bottom), assistantTop: r1(m.assistant.top) });
    }
    await approve(page);
    await page.waitFor("window.__planner.last !== null", 20000);
    await page.eval("document.querySelector('details.log').open = true");
    await sleep(300);
    const opened = await page.eval(layout);
    check(size + " " + tag + ": page is not wider than the screen with the log open, which scrolls inside",
      opened.scrollWidth <= width && opened.logScrollsInside, { scrollWidth: opened.scrollWidth, logScrollsInside: opened.logScrollsInside });
    await page.close();
  }
});

// 18. Trihold name on the planner and the booking cards, and the partner hold card on a phone.
part(async () => {
  const read = (rel) => readFileSync(path.join(import.meta.dirname, "..", rel), "utf8");
  const planner = read("sites/planner/index.html");
  const ui = read("ui/index.html");
  const tag = (html, re) => (html.match(re) || [])[1];
  const meta = (html, key) => tag(html, new RegExp('<meta (?:property|name)="' + key + '" content="([^"]*)"'));
  const plannerTitles = [tag(planner, /<title>([^<]*)<\/title>/), meta(planner, "og:title"), meta(planner, "twitter:title")];
  const plannerDescriptions = [meta(planner, "description"), meta(planner, "og:description"), meta(planner, "twitter:description")];
  check("planner page: title, heading and og/twitter titles name Trihold",
    plannerTitles.every((t) => t === "Trihold: Synthetic planner") && tag(planner, /<h1>([^<]*)<\/h1>/) === "Trihold planner",
    { plannerTitles, h1: tag(planner, /<h1>([^<]*)<\/h1>/) });
  check("planner page: descriptions name Trihold and keep 'Synthetic demo.'",
    plannerDescriptions.every((d) => d && d.includes("Trihold") && d.includes("Synthetic demo.")), plannerDescriptions);
  const uiTitles = [tag(ui, /<title>([^<]*)<\/title>/), meta(ui, "og:title"), meta(ui, "twitter:title")];
  const uiDescriptions = [meta(ui, "description"), meta(ui, "og:description"), meta(ui, "twitter:description")];
  check("booking cards page: title and og/twitter titles name Trihold, eyebrow is TRIHOLD, heading unchanged",
    uiTitles.every((t) => t === "Trihold: One visit, three bookings, all or none") &&
      tag(ui, /<p class="eyebrow">([^<]*)<\/p>/) === "TRIHOLD" &&
      tag(ui, /<h1>([^<]*)<\/h1>/) === "One visit, three bookings, all or none" &&
      uiDescriptions.every((d) => d && d.includes("Trihold")),
    { uiTitles, eyebrow: tag(ui, /<p class="eyebrow">([^<]*)<\/p>/), h1: tag(ui, /<h1>([^<]*)<\/h1>/) });
  check("no old product name is left in the planner or booking cards page markup",
    !/all or none planner/i.test(planner) && !/all or none:/i.test(ui) && !/>All or None</.test(ui));
  check("internal ids keep their names: planner files and the partner message channel",
    existsSync(path.join(import.meta.dirname, "planner", "all_or_none_planner.hocon")) &&
      existsSync(path.join(import.meta.dirname, "planner", "all_or_none_planner.network.json")) &&
      ["clinic", "interpreter", "ride"].every((p) => read("sites/" + p + "/partner.js").includes('message.channel !== "all-or-none"')));
  const hosted = /robots|sitemap|canonical|application\/ld\+json/i;
  check("no robots, sitemap, canonical or JSON-LD added to the planner or booking cards page", !hosted.test(planner) && !hosted.test(ui));
});

// Words split across lines: a text node whose characters of one word sit on different lines.
const splitWords = `(() => {
  const bad = [];
  for (const cell of document.querySelectorAll("#holds th, #holds td")) {
    if (!cell.getClientRects().length) continue;
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = node.textContent;
      let wordTop = null;
      for (let i = 0; i < text.length; i++) {
        if (/\\s/.test(text[i])) { wordTop = null; continue; }
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const top = Math.round(range.getBoundingClientRect().top);
        if (wordTop !== null && Math.abs(top - wordTop) > 2) bad.push(cell.textContent.trim());
        wordTop = top;
      }
    }
  }
  const button = document.querySelector("#holds tbody button");
  const row = button && button.closest("tr");
  const b = button && button.getBoundingClientRect();
  const r = row && row.getBoundingClientRect();
  return {
    split: [...new Set(bad)],
    innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
    button: b ? { text: button.textContent, top: b.top, bottom: b.bottom } : null,
    row: r ? { top: r.top, bottom: r.bottom } : null,
    headersShown: [...document.querySelectorAll("#holds th")].filter((th) => th.textContent.trim() && th.getClientRects().length).length,
    theadDisplay: getComputedStyle(document.querySelector("#holds thead")).display,
    // Each value cell's own label, from its ::before, and whether the label sits left of the value on the same line.
    labels: [...(row ? row.querySelectorAll("td") : [])].slice(0, 4).map((td) => {
      const before = getComputedStyle(td, "::before");
      const label = before.content.replace(/^["']|["']$/g, "");
      const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      let node, value = null;
      while ((node = walker.nextNode())) if (node.textContent.trim()) { value = node; break; }
      let beside = false;
      if (value) {
        const range = document.createRange();
        range.selectNodeContents(value);
        const v = range.getBoundingClientRect();
        const c = td.getBoundingClientRect();
        beside = v.left >= c.left + parseFloat(before.width) - 1 && Math.abs(v.top - c.top) < v.height;
      }
      return { label, shown: before.display !== "none" && label !== "none", beside };
    }),
  };
})()`;

part(async () => {
  const page = await open(PATHS);
  await viewport(page, 390, 844, false);
  await page.eval("document.getElementById('start').click()");
  await page.waitFor(cardShown);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  await page.eval("document.querySelector('details.partner-pages').open = true");
  await sleep(500);
  for (const p of ["clinic", "interpreter", "ride"]) {
    const f = await partnerFrame(page, p);
    const m = await inFrame(f, splitWords);
    const detail = m && { frameHeight: m.innerHeight, buttonBottom: m.button && r1(m.button.bottom), rowBottom: m.row && r1(m.row.bottom), split: m.split, headersShown: m.headersShown, theadDisplay: m.theadDisplay, labels: m.labels };
    check("390x844 " + p + ": no cell word breaks across lines in the partner frame",
      !!m && m.split.length === 0 && m.scrollWidth <= m.innerWidth, detail);
    check("390x844 " + p + ": the header row is hidden and each value has its own label beside it",
      !!m && m.theadDisplay === "none" && m.headersShown === 0 && m.labels.length === 4 &&
        ["Hold", "Slot", "State", "Expires"].every((label, i) => m.labels[i].label === label && m.labels[i].shown && m.labels[i].beside),
      detail);
    check("390x844 " + p + ": the held row and its Cancel button fit inside the 258px partner frame",
      !!m && !!m.button && m.button.text.startsWith("Cancel") && m.innerHeight <= 258 &&
        m.row.top >= 0 && m.row.bottom <= m.innerHeight && m.button.top >= 0 && m.button.bottom <= m.innerHeight,
      detail);
  }
  await page.close();
});

// 19. The request decides the plan: who is contacted, and when. Plain code reads it, no model.
const cardRows = "[...document.querySelectorAll('#approval-rows tr')].map(r => [...r.children].map(c => c.textContent))";
const leftOut = "[...document.querySelectorAll('booking-card[not-needed]')].map(c => c.getAttribute('partner')).join()";
const framePartners = "[...document.querySelectorAll('iframe[data-partner]')].map(f => f.dataset.partner).sort().join()";
const type = (page, text) => page.eval("document.getElementById('request').value = " + JSON.stringify(text) + "; document.getElementById('start').click()");
const planEnded = "!document.getElementById('start').disabled";
const problemShown = "document.getElementById('request-problem').textContent";

for (const [label, url] of LAYOUTS) part(async () => {
  const page = await open(url);
  await type(page, "Clinic visit with an interpreter, no ride");
  await waitForQuestion(page, "Contact these partners?");
  const asked = { rows: await page.eval(cardRows), leftOut: await page.eval(leftOut) };
  await approve(page);
  await waitForQuestion(page, "Confirm these bookings?");
  const loaded = await page.eval(framePartners);
  await approve(page);
  await page.waitFor(planEnded, 20000);
  const end = { text: await page.eval(resultText), order: await page.eval("window.__planner.last.events.filter(e => e.event === 'confirmed').map(e => e.partner).join()") };
  check(label + ": a request without a ride never contacts the ride service, and books the other two",
    asked.rows.length === 2 && !asked.rows.flat().some((text) => /ride/i.test(text)) && asked.leftOut === "ride" && loaded === "clinic,interpreter" &&
      end.text === "confirmed: 2 booked, 0 stranded" && end.order === "interpreter,clinic", { asked, loaded, end });
  // The next request starts from nothing.
  await type(page, "everything please");
  await waitForQuestion(page, "Contact these partners?");
  check(label + ": the next request can ask for all three again", (await page.eval(cardRows)).length === 3 && (await page.eval(leftOut)) === "" && (await page.eval(framesOnPage)) === 0);
  await page.close();
});

part(async () => {
  const page = await open(PATHS);
  await type(page, "clinic and a ride, not before 11 am");
  await waitForQuestion(page, "Contact these partners?");
  const first = await page.eval(cardRows);
  const tickets = await page.eval("[...document.querySelectorAll('booking-card:not([not-needed])')].map(c => c.getAttribute('slot')).join()");
  check("until a time is found, the tickets show the time asked for and not the planned one", tickets === "from 11:00,from 11:00", tickets);
  check("the contact card says which time was understood, before anyone is contacted",
    first.length === 2 && first.every((row) => row[3] === "To fit your time: from 11:00") && (await page.eval(framesOnPage)) === 0, first);
  await approve(page);
  await waitForQuestion(page, "Confirm these bookings?");
  const times = await page.eval(cardTimes);
  check("two services meet at 11:30, earlier than all three could, and no old time is shown",
    times.clinic.join() === "2027-01-12 11:30," && times.ride.join() === "2027-01-12 11:00,", times);
  await decline(page);
  await page.waitFor(planEnded, 20000);
  await page.close();
});

part(async () => {
  const page = await open(PATHS);
  await type(page, "all three after 1 pm");
  await waitForQuestion(page, "Contact these partners?");
  await approve(page);
  await waitForQuestion(page, "Confirm these bookings?");
  const times = await page.eval(cardTimes);
  await cancelHeld(await partnerFrame(page, "interpreter"));
  await waitForQuestion(page, LATER);
  await approve(page);
  await page.waitFor(planEnded, 20000);
  check("the time asked for still holds after a cancel: the next morning is not offered",
    times.clinic[0] === "2027-01-12 14:00" && times.ride[0] === "2027-01-12 13:30" && (await page.eval(resultText)) === "released: 0 booked, 0 stranded. No later time suits everyone.",
    { times, text: await page.eval(resultText) });
  await page.close();
});

part(async () => {
  const page = await open(PATHS);
  const answers = {};
  for (const text of ["a haircut", "clinic and ride, but not on Jan 12", "clinic tomorrow", "<img src=x onerror=\"window.__hacked = 1\"> 7"]) {
    await type(page, text);
    await page.waitFor(planEnded + " && " + problemShown + " !== ''", 10000);
    answers[text] = await page.eval(problemShown);
  }
  const quiet = { card: await page.eval(cardShown), frames: await page.eval(framesOnPage), hacked: await page.eval("window.__hacked ?? null"), images: await page.eval("document.querySelectorAll('#request-problem img').length") };
  check("a request it does not understand is answered in words, and nobody is contacted",
    Object.values(answers).every((text) => text.endsWith("No partner was contacted.")) && answers["a haircut"].startsWith("No matching service found. Try: ") &&
      answers["clinic tomorrow"].startsWith('I do not understand "tomorrow".') && !quiet.card && quiet.frames === 0, { answers, quiet });
  check("text typed into the request box is never run as code", quiet.hacked === null && quiet.images === 0, quiet);
  const phone = [390, 844];
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: phone[0], height: phone[1], deviceScaleFactor: 1, mobile: true }, page.sessionId);
  await type(page, "a haircut");
  await page.waitFor(planEnded + " && " + problemShown + " !== ''", 10000);
  const place = await page.eval("(() => { const r = document.getElementById('request-problem').getBoundingClientRect(); const box = document.getElementById('request').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, below: r.top - box.bottom, wide: document.documentElement.scrollWidth }; })()");
  check("on a phone the answer is right under the request, not below the fold", place.height > 0 && place.top >= 0 && place.bottom <= phone[1] / 2 && place.below < 80 && place.wide === phone[0], place);
  await cdp.send("Emulation.clearDeviceMetricsOverride", {}, page.sessionId);
  // The example a lost visitor is offered must itself work.
  const example = /Try: "([^"]+)"/;
  const offered = { message: example.exec(answers["a haircut"])?.[1], placeholder: example.exec(await page.eval("document.getElementById('request').placeholder"))?.[1] };
  await type(page, offered.message ?? "");
  await waitForQuestion(page, "Contact these partners?");
  await approve(page);
  await waitForQuestion(page, "Confirm these bookings?");
  check("the example offered to a lost visitor can be booked", offered.message === offered.placeholder && (await page.eval(cardTimes)).clinic[0] === "2027-01-12 14:00" && (await page.eval(leftOut)) === "ride", offered);
  await decline(page);
  await page.waitFor(planEnded, 20000);
  await type(page, "clinic and interpreter on Friday");
  await waitForQuestion(page, "Contact these partners?");
  await approve(page);
  await page.waitFor(planEnded, 20000);
  check("a day without open times ends in words, with nothing held",
    (await page.eval(resultText)) === "No open time suits everyone. You asked for a time on 2027-01-15. Nothing was held.", await page.eval(resultText));
  await page.close();
});

part(async () => {
  const page = await open(PATHS);
  const pressEnter = async () => {
    await page.eval("document.getElementById('request').focus()");
    for (const kind of ["keyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", { type: kind, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: kind === "keyDown" ? "\r" : undefined }, page.sessionId);
  };
  await page.eval("document.getElementById('request').value = 'a haircut'");
  await pressEnter();
  await page.waitFor(problemShown + " !== ''", 5000).catch(() => {});
  const told = await page.eval(problemShown);
  await page.eval("document.getElementById('request').value = 'clinic and ride'");
  await pressEnter();
  await page.waitFor(cardShown, 5000).catch(() => {});
  const asked = { rows: (await page.eval(cardRows)).length, problem: await page.eval(problemShown), hidden: await page.eval("document.getElementById('request-problem').hidden") };
  await pressEnter();
  await sleep(200);
  check("Enter in the request box starts a plan, and only one", told !== "" && asked.rows === 2 && asked.problem === "" && asked.hidden && (await page.eval(framesOnPage)) === 0 && (await page.eval(cardTitle)) === "Contact these partners?", { told, asked });
  await page.close();
});

// 20. The assistant can fill in a request. It cannot approve, and it cannot start a second plan.
part(async () => {
  const page = await open(PATHS);
  const call = (name, input) => page.eval(`(async () => {
    const { registerActions } = await import("./site-actions.js");
    const all = {};
    registerActions({ register: (action) => { all[action.name] = action; } });
    window.__effects = Object.fromEntries(Object.values(all).map((action) => [action.name, action.effect]));
    return all[${JSON.stringify(name)}].execute(${JSON.stringify(input)});
  })()`);
  const refused = await call("prepare_plan", { request: "a haircut" });
  const prepared = await call("prepare_plan", { request: "clinic visit and interpreter, no ride" });
  await sleep(800);
  const state = { effects: await page.eval("window.__effects"), typed: await page.eval("document.getElementById('request').value"), title: await page.eval(cardTitle), card: await page.eval(cardShown), frames: await page.eval(framesOnPage) };
  check("the assistant's request shows the same approval card and contacts nobody",
    refused.ok === false && refused.reason.startsWith("No matching service found.") && prepared.ok === true && prepared.partners.length === 2 && state.card &&
      state.title === "Contact these partners?" && state.frames === 0 && state.typed === "clinic visit and interpreter, no ride", { refused, prepared, state });
  check("none of the assistant's actions can approve, hold, confirm or release",
    JSON.stringify(state.effects) === JSON.stringify({ get_site_state: "read", prepare_plan: "write" }), state.effects);
  const second = await call("prepare_plan", { request: "everything" });
  check("the assistant cannot replace a plan that is waiting for the visitor", second.ok === false && second.reason.startsWith("A plan is already running") && (await page.eval(cardRows)).length === 2, second);
  const told = await call("get_site_state", {});
  check("the assistant can read what is in the plan", told.partners.filter((p) => p.inThisPlan).map((p) => p.id).sort().join() === "clinic,interpreter" && told.request === "clinic visit and interpreter, no ride", told);
  await page.close();
});

// 21. Real presses by mouse, finger and Enter key. One press answers one question. The second half of a
// double click or a double tap, and an Enter key held down, must not answer the question after it.
const middleOf = async (page, id) => ({ id, ...(await page.eval(`(() => {
  const button = document.getElementById("${id}");
  button.scrollIntoView({ block: "center" });
  const box = button.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
})()`)) });
async function clickAt(page, { x, y }, clickCount = 1) {
  for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount }, page.sessionId);
}
async function tapAt(page, { x, y }) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }, page.sessionId);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, page.sessionId);
}
const twice = (press) => async (page, at) => { await press(page, at, 1); await sleep(150); await press(page, at, 2); };
// The focus is put back before each key, so the check does not depend on where a browser leaves it.
async function enterOn(page, { id }, repeatForMs = 0) {
  const key = async (type, autoRepeat = false) => {
    await page.eval(`document.getElementById("${id}").focus()`);
    await cdp.send("Input.dispatchKeyEvent", { type, autoRepeat, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined }, page.sessionId);
  };
  await key("keyDown");
  for (const end = Date.now() + repeatForMs; Date.now() < end; await sleep(40)) await key("keyDown", true);
  await key("keyUp");
}
const PRESSES = [
  { one: "a click", many: "a double click", press: clickAt, pressMany: twice(clickAt) },
  { one: "a tap", many: "a double tap on a phone", press: tapAt, pressMany: twice(tapAt), phone: true },
  { one: "the Enter key", many: "an Enter key held down", press: (page, at) => enterOn(page, at), pressMany: (page, at) => enterOn(page, at, 1500) },
];
const AT_NEW_TIME = "Confirm these bookings at the new time?";

for (const { one, many, press, pressMany, phone } of PRESSES) part(async () => {
  const page = await open(PATHS);
  await viewport(page, ...(phone ? [390, 844] : [1280, 800]), false);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: Boolean(phone) }, page.sessionId);
  const answerWith = async (how, id, ...more) => {
    await page.waitFor(takesAnswers);
    await how(page, await middleOf(page, id), ...more);
  };
  const toConfirm = async () => {
    await page.eval("document.getElementById('start').click()");
    await waitForQuestion(page, "Contact these partners?");
    await answerWith(press, "approve");
    await waitForQuestion(page, "Confirm these bookings?");
  };
  const ends = {};
  for (const id of ["approve", "decline"]) {
    await toConfirm();
    await answerWith(press, id);
    await page.waitFor(planEnded, 20000);
    ends[id] = await page.eval(resultText);
  }
  check(one + " is enough for each answer, Approve and Decline",
    ends.approve === "confirmed: 3 booked, 0 stranded" && ends.decline === "declined: 0 booked, 0 stranded", ends);

  await toConfirm();
  await cancelHeld(await partnerFrame(page, "interpreter"));
  await waitForQuestion(page, LATER);
  await answerWith(pressMany, "approve");
  await page.waitFor(planEnded + " || " + cardShown + " && " + cardTitle + " === " + JSON.stringify(AT_NEW_TIME), 20000);
  await sleep(700);
  const after = { waiting: await page.eval(cardShown), question: await page.eval(cardTitle), tally: await page.eval(tally) };
  check(many + " answers one question: the next one still waits, and nothing is booked", after.waiting && after.tally === "0,0", after);
  // With a slow double click speed in the system settings, this press still counts as the third of a series.
  if (after.waiting) await answerWith(press, "approve", 3);
  await page.waitFor(planEnded, 20000);
  check("after " + many + ", one more press answers the next question", after.waiting && (await page.eval(tally)) === "3,0", await page.eval(resultText));
  await page.close();
});

// 22. The public copy lists no separate addresses. Asking for them must still find the partners beside the planner.
if (PUBLIC) part(async () => {
  const page = await planToConfirmCard(PATHS + "?layout=origins");
  const addresses = (await page.eval(cardRows)).map((row) => row[1]);
  await approve(page);
  await page.waitFor(planEnded + " || " + cardTitle + ".startsWith('Confirm')", 20000);
  const held = await page.eval(look);
  check("the address of the local test setup works on the public copy too", held === "held,held,held", { addresses, held, text: await page.eval(resultText) });
  await page.close();
});

for (const [index, run] of parts.entries()) {
  if (index % WORKERS === worker) await run();
}
await new Promise((sent) => process.send(results, sent));
process.exit(0);
