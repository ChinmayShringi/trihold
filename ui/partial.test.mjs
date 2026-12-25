// Checks for plans with one, two or three services: window.bookingBoard.start(ids),
// data-count, not-needed cards, counter tallies and the counter status line.
// Run from the repo root: node --test ui/partial.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { initialModel, applyEvent, statusText } from "./model.mjs";

function replay(ids, events) {
  let m = initialModel(ids);
  for (const e of events) m = applyEvent(m, e);
  return m;
}

const held = (partner, at = 1) => ({ at, partner, event: "held", state: "held", expiresAt: at + 300000 });
const confirmed = (partner, at = 4) => ({ at, partner, event: "confirmed", state: "confirmed" });

test("three services keep the existing status lines", () => {
  const ids = ["clinic", "interpreter", "ride"];
  assert.equal(statusText(initialModel(ids)), "Nothing held yet.");
  const allHeld = replay(ids, [
    held("clinic"), held("interpreter"), held("ride"),
    { at: 2, partner: null, event: "all_held" },
  ]);
  assert.equal(statusText(allHeld), "All three held. Waiting for your approval before booking.");
  const booked = replay(ids, [
    held("clinic"), held("interpreter"), held("ride"),
    { at: 2, partner: null, event: "all_held" },
    { at: 3, partner: null, event: "approved" },
    confirmed("clinic"), confirmed("interpreter"), confirmed("ride"),
  ]);
  assert.equal(statusText(booked), "All three booked.");
});

test("two services use the agreed status lines", () => {
  const ids = ["clinic", "interpreter"];
  const bothHeld = replay(ids, [held("clinic"), held("interpreter"), { at: 2, partner: null, event: "all_held" }]);
  assert.equal(statusText(bothHeld), "Both held");
  const bothBooked = replay(ids, [
    held("clinic"), held("interpreter"),
    { at: 2, partner: null, event: "all_held" },
    { at: 3, partner: null, event: "approved" },
    confirmed("clinic"), confirmed("interpreter"),
  ]);
  assert.equal(statusText(bothBooked), "Both booked");
  const dropped = replay(ids, [
    held("clinic"), held("interpreter"),
    { at: 2, partner: "interpreter", event: "cancelled", state: "cancelled" },
    { at: 3, partner: "clinic", event: "released", state: "released" },
    { at: 3, partner: null, event: "stop", detail: "interpreter cancelled" },
  ]);
  assert.equal(statusText(dropped), "One dropped out. The other hold was released.");
  const silent = replay(ids, [
    held("clinic"),
    { at: 2, partner: "interpreter", event: "silent", state: "silent" },
    { at: 3, partner: "clinic", event: "released", state: "released" },
    { at: 3, partner: null, event: "stop", detail: "interpreter silent" },
  ]);
  assert.equal(statusText(silent), "One did not answer. Marked unknown.");
});

test("one service uses the agreed status lines", () => {
  const ids = ["clinic"];
  const oneHeld = replay(ids, [held("clinic"), { at: 2, partner: null, event: "all_held" }]);
  assert.equal(statusText(oneHeld), "Held");
  const booked = replay(ids, [
    held("clinic"),
    { at: 2, partner: null, event: "all_held" },
    { at: 3, partner: null, event: "approved" },
    confirmed("clinic"),
  ]);
  assert.equal(statusText(booked), "Booked");
  const released = replay(ids, [
    held("clinic"),
    { at: 2, partner: "clinic", event: "cancelled", state: "cancelled" },
    { at: 2, partner: null, event: "stop", detail: "clinic cancelled" },
  ]);
  assert.equal(statusText(released), "Hold released.");
  const silent = replay(ids, [
    { at: 1, partner: "clinic", event: "silent", state: "silent" },
    { at: 2, partner: null, event: "stop", detail: "clinic silent" },
  ]);
  assert.equal(statusText(silent), "Service did not answer. Marked unknown.");
});

function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(mac)) return mac;
  return "google-chrome";
}

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };

// The same layout as sites/serve.mjs: /planner/ next to /ui/ and /coordinator/.
function serve() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = join(root, path.startsWith("/planner/") ? "sites" : "", path.endsWith("/") ? path + "index.html" : path);
    if (!file.startsWith(root) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(fn, ...args) {
    const expression = "(" + fn.toString() + ")(" + args.map((a) => JSON.stringify(a)).join(",") + ")";
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
    return r.result.value;
  }
  async viewport(width, height) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  }
  async open(path) {
    await this.send("Page.navigate", { url: base + path });
    for (let i = 0; i < 100; i++) {
      const ready = await this.eval(() => document.body?.dataset.ready === "true").catch(() => false);
      if (ready) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("page did not become ready");
  }
}

let server;
let chrome;
let profile;
let page;
let base;

before(async () => {
  server = await serve();
  base = "http://127.0.0.1:" + server.address().port;
  profile = mkdtempSync(join(tmpdir(), "trihold-partial-"));
  chrome = spawn(
    chromeBinary(),
    ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"],
    { stdio: "ignore" },
  );
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50));
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
    target = list.find((t) => t.type === "page");
    if (!target) await new Promise((r) => setTimeout(r, 100));
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  page = new Page(ws);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
});

after(async () => {
  page?.ws.close();
  chrome?.kill();
  server?.close();
  await new Promise((r) => setTimeout(r, 300));
  if (profile) rmSync(profile, { recursive: true, force: true });
});

function snapshot() {
  const grid = document.querySelector(".cards");
  const counter = document.querySelector("booking-counter").shadowRoot;
  const cards = [...document.querySelectorAll("booking-card")].map((c) => ({
    id: c.getAttribute("partner"),
    notNeeded: c.hasAttribute("not-needed"),
    display: getComputedStyle(c).display,
    state: c.shadowRoot.querySelector(".ticket").dataset.state,
  }));
  return {
    dataCount: grid.getAttribute("data-count"),
    columns: getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length,
    cards,
    booked: counter.querySelector(".booked").textContent,
    stranded: counter.querySelector(".stranded").textContent,
    held: counter.querySelector(".held").hidden ? "" : counter.querySelector(".held").textContent,
    status: counter.querySelector(".status").textContent,
  };
}

test("default planner request stays a three-card board with no data-count", async () => {
  await page.viewport(1280, 800);
  await page.open("/planner/");
  const before = await page.eval(snapshot);
  assert.equal(before.dataCount, null);
  assert.equal(before.columns, 3);
  assert.deepEqual(before.cards.map((c) => c.display === "none"), [false, false, false]);
  assert.equal(before.status, "Nothing held yet.");
  assert.equal(before.booked, "0");
  assert.equal(before.stranded, "0");

  await page.eval(() => window.bookingBoard.start());
  const started = await page.eval(snapshot);
  assert.equal(started.dataCount, "3");
  assert.equal(started.columns, 3);
  assert.deepEqual(started.cards.map((c) => c.notNeeded), [false, false, false]);
  assert.equal(started.status, "Nothing held yet.");
});

test("start with two services hides the unused card and uses two columns on desktop", async () => {
  await page.viewport(1280, 800);
  await page.open("/planner/");
  await page.eval(() => window.bookingBoard.start(["clinic", "interpreter"]));
  let view = await page.eval(snapshot);
  assert.equal(view.dataCount, "2");
  assert.equal(view.columns, 2);
  assert.deepEqual(view.cards.map((c) => [c.id, c.notNeeded, c.display === "none"]), [
    ["clinic", false, false],
    ["interpreter", false, false],
    ["ride", true, true],
  ]);
  assert.equal(view.status, "Nothing held yet.");

  await page.eval(() => {
    const b = window.bookingBoard;
    b.applyEvent({ at: 1, partner: "clinic", event: "held", state: "held", expiresAt: 300001 });
    b.applyEvent({ at: 1, partner: "interpreter", event: "held", state: "held", expiresAt: 300001 });
    b.applyEvent({ at: 2, partner: null, event: "all_held" });
    // A leftover event for the unused service must not change the tallies.
    b.applyEvent({ at: 2, partner: "ride", event: "held", state: "held", expiresAt: 300001 });
  });
  view = await page.eval(snapshot);
  assert.equal(view.held, "2 on hold");
  assert.equal(view.booked, "0");
  assert.equal(view.status, "Both held");

  await page.eval(() => {
    const b = window.bookingBoard;
    b.applyEvent({ at: 3, partner: null, event: "approved" });
    b.applyEvent({ at: 4, partner: "clinic", event: "confirmed", state: "confirmed" });
    b.applyEvent({ at: 4, partner: "interpreter", event: "confirmed", state: "confirmed" });
  });
  view = await page.eval(snapshot);
  assert.equal(view.booked, "2");
  assert.equal(view.status, "Both booked");
});

test("start with one service uses one column on desktop and the one-service status lines", async () => {
  await page.viewport(1280, 800);
  await page.open("/planner/");
  await page.eval(() => window.bookingBoard.start(["ride"]));
  let view = await page.eval(snapshot);
  assert.equal(view.dataCount, "1");
  assert.equal(view.columns, 1);
  assert.deepEqual(view.cards.filter((c) => !c.notNeeded).map((c) => c.id), ["ride"]);
  assert.equal(view.cards.filter((c) => c.display === "none").length, 2);

  await page.eval(() => {
    const b = window.bookingBoard;
    b.applyEvent({ at: 1, partner: "ride", event: "held", state: "held", expiresAt: 300001 });
    b.applyEvent({ at: 2, partner: null, event: "all_held" });
  });
  view = await page.eval(snapshot);
  assert.equal(view.held, "1 on hold");
  assert.equal(view.status, "Held");

  await page.eval(() => {
    window.bookingBoard.start(["ride"]);
    window.bookingBoard.applyEvent({ at: 1, partner: "ride", event: "cancelled", state: "cancelled" });
    window.bookingBoard.applyEvent({ at: 2, partner: null, event: "stop", detail: "ride cancelled" });
  });
  view = await page.eval(snapshot);
  assert.equal(view.status, "Hold released.");
  assert.equal(view.booked, "0");
  assert.equal(view.stranded, "0");
});

test("phone keeps one stacked column for one, two and three services", async () => {
  await page.viewport(390, 844);
  await page.open("/planner/");
  for (const ids of [undefined, ["clinic", "ride"], ["interpreter"]]) {
    await page.eval((list) => (list ? window.bookingBoard.start(list) : window.bookingBoard.start()), ids ?? null);
    const view = await page.eval(snapshot);
    assert.equal(view.columns, 1, "phone columns for " + JSON.stringify(ids));
  }
});

test("start after a partial plan can restore all three services", async () => {
  await page.viewport(1280, 800);
  await page.open("/planner/");
  await page.eval(() => {
    window.bookingBoard.start(["clinic"]);
    window.bookingBoard.start(["clinic", "interpreter", "ride"]);
  });
  const view = await page.eval(snapshot);
  assert.equal(view.dataCount, "3");
  assert.equal(view.columns, 3);
  assert.deepEqual(view.cards.map((c) => c.notNeeded), [false, false, false]);
  assert.equal(view.status, "Nothing held yet.");
});
