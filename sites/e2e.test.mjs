// End-to-end tests for the planner and the three partner sites, in headless Chrome.
// Start the servers first:
//   node sites/serve.mjs paths 8100
//   node sites/serve.mjs site planner 8110
//   node sites/serve.mjs site clinic 8111
//   node sites/serve.mjs site interpreter 8112
//   node sites/serve.mjs site ride 8113
// Usage: node sites/e2e.test.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PATHS = "http://127.0.0.1:8100/planner/";
const ORIGINS = "http://127.0.0.1:8110/?layout=origins";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

const port = 9500 + Math.floor(Math.random() * 300);
const profile = mkdtempSync(path.join(tmpdir(), "sites-e2e-"));
// AGENTS.md rule 9: CHROME, then the macOS app path, then google-chrome.
function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return existsSync(mac) ? mac : "google-chrome";
}
const chrome = spawn(chromeBinary(), ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });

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

async function planToConfirmCard(url) {
  const page = await open(url);
  await page.eval("document.getElementById('start').click()");
  await page.waitFor(cardShown);
  return page;
}

async function approve(page) {
  await page.eval("document.getElementById('approve').click()");
}

// 1. No partner frame on load, and none while the contact card waits.
for (const [label, url] of [["base paths", PATHS], ["separate origins", ORIGINS]]) {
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
  await page.eval("document.getElementById('decline').click()");
  await sleep(800);
  const afterDecline = await page.eval(framesOnPage);
  const text = await page.eval("document.getElementById('result').textContent");
  check(label + ": declining contact loads no partner frame", afterDecline === 0 && text.startsWith("Not started"), { afterDecline, text });
  await page.close();
}

// 2. Full plan on base paths and on separate origins.
for (const [label, url] of [["base paths", PATHS], ["separate origins", ORIGINS]]) {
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
}

// 3. Decline the confirm: nothing booked, holds released.
{
  const page = await planToConfirmCard(PATHS);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const saved = [];
  for (const p of ["clinic", "interpreter", "ride"]) saved.push(await partnerFrame(page, p));
  await page.eval("document.getElementById('decline').click()");
  await page.waitFor("window.__planner.last !== null", 20000);
  const last = await page.eval("(({outcome, booked, stranded}) => ({outcome, booked, stranded}))(window.__planner.last)");
  const states = [];
  for (const f of saved) states.push(await inFrame(f, "window.__partner.snapshot().map(h => h.state)"));
  check("declining the confirm releases every hold", last.outcome === "declined" && last.booked === 0 && states.every((s) => s[0] === "released"), { last, states });
  await page.close();
}

// 4. Interpreter cancels while the confirm card waits.
{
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
}

// 5. Holds expire by themselves.
{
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
  check("holds expire by themselves and the plan ends with nothing booked",
    Object.values(states).every((s) => s[0] === "expired") && last.booked === 0 && last.stranded === 0 && last.outcome === "released",
    { states, last });
  await page.close();
}

// 6. Storage stays unused in the partner frames too.
{
  const page = await planToConfirmCard(ORIGINS);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const stored = {};
  for (const p of ["clinic", "interpreter", "ride"]) {
    const f = await partnerFrame(page, p);
    stored[p] = await inFrame(f, "localStorage.length + sessionStorage.length");
  }
  check("separate origins: partner frames use no localStorage or sessionStorage", Object.values(stored).every((n) => n === 0), stored);
  await page.close();
}

// 7. Messages from a window that is not the parent, or from an unlisted origin, get no answer.
{
  const planner = await open(PATHS);
  const answer = await planner.eval(`(async () => {
    const frame = document.createElement("iframe");
    frame.src = "http://127.0.0.1:8111/";
    document.body.append(frame);
    await new Promise((r) => frame.onload = r);
    const replies = [];
    window.addEventListener("message", (e) => { if (e.data && e.data.channel === "all-or-none") replies.push(e.data); });
    // The planner origin is listed, but this message is sent from the planner, which is the parent. Expect an answer.
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 1, action: "hold", slot: "direct-slot", idempotencyKey: "k1" }, "http://127.0.0.1:8111");
    await new Promise((r) => setTimeout(r, 800));
    const held = replies.find((m) => m.kind === "reply" && m.id === 1);
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 2, action: "confirm", holdId: held && held.reply.holdId, idempotencyKey: "k2" }, "http://127.0.0.1:8111");
    await new Promise((r) => setTimeout(r, 800));
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 3, action: "release", holdId: held && held.reply.holdId, idempotencyKey: "k3" }, "http://127.0.0.1:8111");
    await new Promise((r) => setTimeout(r, 800));
    const confirm = replies.find((m) => m.kind === "reply" && m.id === 2);
    const release = replies.find((m) => m.kind === "reply" && m.id === 3);
    return { held: held && held.reply, confirm: confirm && confirm.reply, release: release && release.reply };
  })()`);
  check("release of a confirmed hold is not answered released",
    answer.held && answer.held.status === "held" && answer.confirm && answer.confirm.status === "confirmed" && answer.release && answer.release.status !== "released",
    answer);
  await planner.close();

  const stranger = await open("http://127.0.0.1:8112/");
  const ignored = await stranger.eval(`(async () => {
    const frame = document.createElement("iframe");
    frame.src = "http://127.0.0.1:8111/";
    document.body.append(frame);
    await new Promise((r) => frame.onload = r);
    const replies = [];
    window.addEventListener("message", (e) => { if (e.data && e.data.channel === "all-or-none" && e.data.kind === "reply") replies.push(e.data); });
    frame.contentWindow.postMessage({ channel: "all-or-none", kind: "request", id: 7, action: "hold", slot: "stranger-slot", idempotencyKey: "s1" }, "http://127.0.0.1:8111");
    await new Promise((r) => setTimeout(r, 1000));
    return replies.length;
  })()`);
  check("partner ignores a planner address that is not on its list", ignored === 0, { replies: ignored });
  await stranger.close();
}

// 8. No localStorage use.
{
  const page = await open(PATHS);
  const stored = await page.eval("localStorage.length");
  check("planner uses no localStorage", stored === 0, { stored });
  await page.close();
}

// 9. The booking board from ui/ follows the live coordinator events, and held events carry expiresAt.
for (const [label, url] of [["base paths", PATHS], ["separate origins", ORIGINS]]) {
  const page = await planToConfirmCard(url);
  await approve(page);
  await page.waitFor(cardTitle + ".startsWith('Confirm')", 20000);
  const heldCards = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look + ':' + c.shadowRoot.querySelector('.count').textContent.trim())");
  const heldEvents = await page.eval("window.__plannerEvents.filter(e => e.event === 'held').map(e => typeof e.expiresAt + ':' + (e.expiresAt > Date.now()))");
  await approve(page);
  await page.waitFor("window.__planner.last !== null", 20000);
  const doneCards = await page.eval("[...document.querySelectorAll('booking-card')].map(c => c.shadowRoot.querySelector('.ticket').dataset.look)");
  const counter = await page.eval("document.querySelector('booking-counter').shadowRoot.textContent.replace(/\s+/g, ' ').trim()");
  check(label + ": booking board shows three held cards with a countdown, then three confirmed",
    heldCards.length === 3 && heldCards.every((c) => c.startsWith("held:") && /\d/.test(c)) && doneCards.every((c) => c === "confirmed") && heldEvents.length === 3 && heldEvents.every((e) => e === "number:true"),
    { heldCards, doneCards, counter, heldEvents });
  await page.close();
}

chrome.kill();
const failed = results.filter((r) => !r.ok).length;
console.log(results.length + " checks, " + (results.length - failed) + " pass, " + failed + " fail");
process.exit(failed ? 1 : 0);
