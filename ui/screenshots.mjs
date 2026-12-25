// Writes the review screenshots in ui/screenshots/. Run from the repo root:
//   node ui/screenshots.mjs
// Chrome is found from CHROME, then the macOS app path, then google-chrome on PATH.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = fileURLToPath(new URL("./screenshots/", import.meta.url));

function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(mac)) return mac;
  return "google-chrome";
}

const types = { ".html": "text/html", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
  const file = join(root, path.endsWith("/") ? path + "index.html" : path);
  if (!file.startsWith(root) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port + "/ui/index.html";

const profile = mkdtempSync(join(tmpdir(), "agentic-web-ui-shots-"));
const chrome = spawn(
  chromeBinary(),
  ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"],
  { stdio: "ignore" },
);
const portFile = join(profile, "DevToolsActivePort");
for (let i = 0; i < 200 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50));
const port = readFileSync(portFile, "utf8").split("\n")[0];
let target;
for (let i = 0; i < 50 && !target; i++) {
  target = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((t) => t.type === "page");
  if (!target) await new Promise((r) => setTimeout(r, 100));
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve);
  ws.addEventListener("error", reject);
});
let id = 0;
const pending = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const i = ++id;
    pending.set(i, resolve);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;

async function open(query, width, height, reducedMotion) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }],
  });
  await send("Page.navigate", { url: base + query });
  for (let i = 0; i < 100; i++) {
    if (await evaluate("document.body?.dataset.ready === 'true'")) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 150));
}

async function shot(name, fullPage) {
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage });
  writeFileSync(join(out, name + ".png"), Buffer.from(r.data, "base64"));
  console.log("wrote ui/screenshots/" + name + ".png");
}

const states = [
  ["free", "?events=0"],
  ["held", "?events=7"],
  ["confirmed", "?events=29"],
  ["released", "?events=15"],
  ["unknown", "?scenario=unknown&events=19"],
];
const widths = [
  ["phone", 390, 844],
  ["desktop", 1280, 900],
];

for (const [wname, w, h] of widths) {
  for (const [sname, query] of states) {
    await open(query, w, h, false);
    // Phone shots use the first screen only, to show the result needs no scrolling.
    await shot(sname + "-" + wname, wname === "desktop");
  }
  // Keyboard: Tab to "Next event" and press Enter three times, focus ring visible.
  await open("", w, h, false);
  for (let i = 0; i < 4; i++) {
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    }
  }
  for (let i = 0; i < 3; i++) {
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined });
    }
  }
  console.log("keyboard focus on", await evaluate("document.activeElement.id"), "progress", await evaluate("document.querySelector('#progress').textContent"));
  await shot("keyboard-" + wname, wname === "desktop");

  await open("?events=7", w, h, true);
  await shot("reduced-motion-" + wname, wname === "desktop");
}

ws.close();
chrome.kill();
server.close();
await new Promise((r) => setTimeout(r, 300));
rmSync(profile, { recursive: true, force: true });
