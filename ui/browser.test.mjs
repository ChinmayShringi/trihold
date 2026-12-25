// Browser checks in headless Chrome over the DevTools protocol. No dependencies.
// Run from the repo root: node --test ui/browser.test.mjs
// Chrome is found from CHROME, then the macOS app path, then google-chrome on PATH.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(mac)) return mac;
  return "google-chrome";
}

const types = { ".html": "text/html", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png" };

function serve() {
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = join(root, path.endsWith("/") ? path + "index.html" : path);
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
    this.errors = [];
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        this.errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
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

  async viewport(width, height, reducedMotion = false) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await this.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }],
    });
  }

  async open(query = "") {
    await this.send("Page.navigate", { url: base + "/ui/index.html" + query });
    for (let i = 0; i < 100; i++) {
      const ready = await this.eval(() => document.body?.dataset.ready === "true").catch(() => false);
      if (ready) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("page did not become ready: " + this.errors.join("; "));
  }

  async key(key, code, keyCode) {
    for (const type of ["keyDown", "keyUp"]) {
      await this.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, text: key === "Enter" ? "\r" : undefined });
    }
  }

  cards() {
    return this.eval(() =>
      [...document.querySelectorAll("booking-card")].map((c) => {
        const t = c.shadowRoot.querySelector(".ticket");
        return {
          state: t.dataset.state,
          look: t.dataset.look,
          label: c.shadowRoot.querySelector(".label").textContent,
          stub: c.shadowRoot.querySelector(".stub-label").textContent,
          count: c.shadowRoot.querySelector(".count").textContent,
          border: getComputedStyle(t).borderStyle,
          mark: c.shadowRoot.querySelector("svg").innerHTML,
        };
      }),
    );
  }

  counter() {
    return this.eval(() => {
      const $ = (s) => document.querySelector("booking-counter").shadowRoot.querySelector(s);
      return $(".booked").textContent + " booked, " + $(".stranded").textContent + " stranded" + ($(".held").hidden ? "" : ", " + $(".held").textContent);
    });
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
  profile = mkdtempSync(join(tmpdir(), "agentic-web-ui-"));
  chrome = spawn(
    chromeBinary(),
    ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"],
    { stdio: "ignore" },
  );
  let portFile = join(profile, "DevToolsActivePort");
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

for (const [name, width, height] of [["phone", 390, 844], ["desktop", 1280, 900]]) {
  test(name + ": each state shows its own label, border and mark", async () => {
    await page.viewport(width, height);
    const seen = {};
    for (const [query, look] of [
      ["?events=0", "free"],
      ["?events=7", "held"],
      ["?events=29", "confirmed"],
      ["?events=15", "released"],
      ["?scenario=unknown&events=19", "unknown"],
    ]) {
      await page.open(query);
      const cards = await page.cards();
      const card = cards.find((c) => c.look === look);
      assert.ok(card, look + " card missing at " + query);
      assert.equal(card.label, card.stub);
      seen[look] = card;
    }
    assert.equal(seen.free.label, "Free");
    assert.equal(seen.held.label, "Held");
    assert.match(seen.held.count, /^\d+:\d\d left$/);
    assert.equal(seen.confirmed.label, "Confirmed");
    assert.equal(seen.unknown.label, "Unknown");
    const borders = Object.values(seen).map((c) => c.border);
    assert.equal(new Set(borders).size, 5, "border styles differ: " + borders.join(", "));
    assert.equal(new Set(Object.values(seen).map((c) => c.mark)).size, 5, "marks differ");
  });

  test(name + ": demo replay ends with all three confirmed", async () => {
    await page.viewport(width, height);
    await page.open("?events=15");
    assert.equal(await page.counter(), "0 booked, 0 stranded");
    const released = await page.cards();
    assert.deepEqual(released.map((c) => c.label), ["Released", "Cancelled", "Released"]);
    await page.open("?events=29");
    assert.equal(await page.counter(), "3 booked, 0 stranded");
  });
}

test("phone: cards and counter are on the first screen without scrolling", async () => {
  await page.viewport(390, 844);
  await page.open("?events=7");
  const box = await page.eval(() => {
    const cards = document.querySelector("#cards").getBoundingClientRect();
    const counter = document.querySelector("booking-counter").getBoundingClientRect();
    return { top: cards.top, bottom: counter.bottom, height: innerHeight, scrollWidth: document.documentElement.scrollWidth };
  });
  assert.ok(box.top >= 0, "cards start in view");
  assert.ok(box.bottom <= box.height, "counter ends at " + box.bottom + " within " + box.height);
  assert.equal(box.scrollWidth, 390, "no sideways scroll");
});

test("keyboard only: Tab reaches the controls and Enter steps through the demo", async () => {
  await page.viewport(1280, 900);
  await page.open();
  const order = [];
  for (let i = 0; i < 6; i++) {
    await page.key("Tab", "Tab", 9);
    order.push(await page.eval(() => document.activeElement.id || document.activeElement.className));
  }
  assert.deepEqual(order.slice(0, 5), ["skip", "scenario", "play", "step", "restart"]);
  await page.eval(() => document.querySelector("#step").focus());
  const outline = await page.eval(() => getComputedStyle(document.activeElement).outlineStyle);
  assert.notEqual(outline, "none", "focus is visible");
  // Step until the first plan has ended: nothing booked and nothing stranded.
  let pressed = 0;
  while (pressed < 29 && (await page.counter()) !== "0 booked, 0 stranded" || pressed === 0) {
    await page.key("Enter", "Enter", 13);
    pressed += 1;
    if ((await page.eval(() => document.querySelector("#plan-label").textContent)).startsWith("Later")) break;
  }
  assert.equal(await page.counter(), "0 booked, 0 stranded");
  assert.deepEqual((await page.cards()).map((c) => c.label), ["Released", "Cancelled", "Released"]);
  await page.eval(() => document.querySelector("#restart").focus());
  await page.key("Enter", "Enter", 13);
  assert.deepEqual((await page.cards()).map((c) => c.label), ["Free", "Free", "Free"]);
  await page.eval(() => document.querySelector("#play").focus());
  await page.key("Enter", "Enter", 13);
  assert.equal(await page.eval(() => document.querySelector("#play").textContent), "Pause");
  await page.key("Enter", "Enter", 13);
  assert.equal(await page.eval(() => window.bookingBoard.playing), false);
});

test("reduced motion: card transitions are off", async () => {
  await page.viewport(1280, 900, true);
  await page.open("?events=7");
  const d = await page.eval(() =>
    getComputedStyle(document.querySelector("booking-card").shadowRoot.querySelector(".ticket")).transitionDuration,
  );
  assert.ok(d.split(",").every((v) => parseFloat(v) === 0), "transition " + d);
  await page.viewport(1280, 900, false);
  const d2 = await page.eval(() =>
    getComputedStyle(document.querySelector("booking-card").shadowRoot.querySelector(".ticket")).transitionDuration,
  );
  assert.ok(d2.split(",").some((v) => parseFloat(v) > 0), "transition without reduced motion " + d2);
});

test("live mode: events pushed through applyEvent drive the cards", async () => {
  await page.viewport(1280, 900);
  await page.open();
  await page.eval(() => {
    const b = window.bookingBoard;
    b.applyEvent({ at: 100, partner: "clinic", event: "held", state: "held", detail: "c", expiresAt: 5100 });
    b.applyEvent({ at: 100, partner: null, event: "all_held" });
  });
  const cards = await page.cards();
  assert.equal(cards[0].label, "Held");
  assert.equal(cards[0].count, "0:05 left");
  assert.equal(cards[1].label, "Free");
  assert.equal(await page.counter(), "0 booked, 0 stranded, 1 on hold");
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.equal((await page.cards())[0].count, "0:04 left", "the countdown runs between events");
  assert.deepEqual(page.errors, []);
});
