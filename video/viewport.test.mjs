// Tests for video/viewport.mjs: the checks that stop record.mjs. The page checks run in headless Chrome.
// Run from the repo root: node --test video/viewport.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BADGE, LOOPBACK, offending, visibleTexts, watchViewport } from "./viewport.mjs";

function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return existsSync(mac) ? mac : "google-chrome";
}

let server;
let chrome;
let profile;
let ws;
let lastId = 0;
const pending = new Map();

function send(method, params = {}) {
  const id = ++lastId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

// A 1280x720 page with `html` as its body, once every frame in it has loaded.
async function page(html) {
  await evaluate(`(async () => {
    scrollTo(0, 0);
    document.body.innerHTML = ${JSON.stringify(html)};
    for (const host of document.querySelectorAll("[data-shadow]")) host.attachShadow({ mode: "open" }).innerHTML = host.dataset.shadow;
    await Promise.all([...document.querySelectorAll("iframe")].map((f) => new Promise((r) => f.onload = r)));
  })()`);
}
const found = () => evaluate(`(${visibleTexts})(${JSON.stringify([BADGE, LOOPBACK])})`);
const needles = async () => (await found()).map((h) => h.needle);
const badge = (top) => `<div style="position:absolute;top:${top}px;left:900px" class="ns-llmbadge error">${BADGE}</div>`;
const tall = `<div style="height:3000px"></div>`;

before(async () => {
  server = createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><body style='margin:0'></body>"));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  profile = mkdtempSync(join(tmpdir(), "viewport-test-"));
  chrome = spawn(chromeBinary(), ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50));
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    target = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((t) => t.type === "page");
    if (!target) await new Promise((r) => setTimeout(r, 100));
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (!d.id || !pending.has(d.id)) return;
    const p = pending.get(d.id);
    pending.delete(d.id);
    d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result);
  });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send("Page.enable");
  await send("Page.navigate", { url: "http://localhost:" + server.address().port + "/" });
  for (let i = 0; i < 100 && !(await evaluate("document.readyState === 'complete'").catch(() => false)); i++) await new Promise((r) => setTimeout(r, 50));
});

after(async () => {
  ws?.close();
  if (chrome) await new Promise((r) => { chrome.once("exit", r); chrome.kill(); });
  server?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
});

test("the badge counts when any part of it is inside the viewport, and not when it is below", async () => {
  await page(tall + badge(600));
  const [hit] = await found();
  assert.equal(hit.needle, BADGE);
  assert.equal(hit.where, "div.ns-llmbadge.error");
  await page(tall + badge(712));
  assert.deepEqual(await needles(), [BADGE]);
  await page(tall + badge(721));
  assert.deepEqual(await needles(), []);
});

test("hidden text does not count: closed details, display none, visibility hidden, opacity 0", async () => {
  for (const hidden of [`<details><summary>log</summary>${BADGE}</details>`, `<p style="display:none">${LOOPBACK}</p>`,
    `<p style="visibility:hidden">${LOOPBACK}</p>`, `<p style="opacity:0">${BADGE}</p>`]) {
    await page(hidden);
    assert.deepEqual(await needles(), [], hidden);
  }
  await page(`<details open><summary>log</summary>${BADGE}</details>`);
  assert.deepEqual(await needles(), [BADGE]);
});

test("text scrolled out of a box that clips it does not count", async () => {
  await page(`<pre id="box" style="height:100px;overflow:auto;margin:0">${"line\n".repeat(20)}${LOOPBACK}\n</pre>`);
  assert.deepEqual(await needles(), []);
  await evaluate("document.getElementById('box').scrollTop = 1000");
  assert.deepEqual(await needles(), [LOOPBACK]);
});

test("text in an open shadow root and in a same-origin frame counts, cut to the frame", async () => {
  await page(`<div data-shadow="<span>http://${LOOPBACK}:8300/</span>"></div>`);
  assert.deepEqual(await needles(), [LOOPBACK]);
  await page(`<iframe style="position:absolute;top:500px;height:150px;width:600px" srcdoc="<p style='margin:0'>${LOOPBACK}</p>"></iframe>`);
  const [hit] = await found();
  assert.match(hit.where, /^iframe > p$/);
  assert.ok(hit.box.top >= 500 && hit.box.bottom <= 650, JSON.stringify(hit.box));
  await page(`<iframe style="height:150px" srcdoc="<p style='margin-top:400px'>${LOOPBACK}</p>"></iframe>`);
  assert.deepEqual(await needles(), []);
});

test("the watch keeps a badge that showed for a moment during a scroll", async () => {
  await page(tall + badge(1500));
  await evaluate(`(${watchViewport})(${JSON.stringify([BADGE])}, ${visibleTexts})`);
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await evaluate(`(async () => { const frames = ${frames}; await frames(); scrollTo(0, 1000); await frames(); scrollTo(0, 0); await frames(); })()`);
  assert.deepEqual(await needles(), []);
  const kept = await evaluate("[...__viewportWatch.hits.values()]");
  assert.deepEqual(kept.map((h) => h.needle), [BADGE]);
  assert.ok(kept[0].box.top >= 500 && kept[0].box.top < 720, JSON.stringify(kept[0].box));
  assert.ok(await evaluate("__viewportWatch.frames") >= 3);
});

test("offending names the shot, the text and the element, and allows 127.0.0.1 only on 127.0.0.1", () => {
  const box = { left: 960, top: 595, right: 1056, bottom: 609 };
  const hits = [
    { needle: BADGE, where: "div.ns-llmbadge.error", text: BADGE, box, ms: 9330 },
    { needle: LOOPBACK, where: "td", text: "http://127.0.0.1:8300/trihold/ride/", box },
    { needle: "localhost:8300", where: "td", text: "http://localhost:8300/trihold/ride/", box },
  ];
  assert.deepEqual(offending("shot 2", hits, "localhost"), [
    'shot 2: "API key required" is inside the viewport in div.ns-llmbadge.error at x 960-1056, y 595-609, 9.33 s in: "API key required"',
    'shot 2: "127.0.0.1" is inside the viewport in td at x 960-1056, y 595-609: "http://127.0.0.1:8300/trihold/ride/"',
  ]);
  assert.equal(offending("shot 2", hits, "127.0.0.1").length, 1);
  assert.equal(offending("shot 3", [{ needle: null, where: "iframe", text: "the frame's document cannot be read: x", box }], "127.0.0.1").length, 1);
  assert.deepEqual(offending("shot 4", hits.slice(2), "localhost"), []);
});
