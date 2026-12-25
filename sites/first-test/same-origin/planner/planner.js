// Planner side of the same-origin spike. Each partner sits on its own base path of this
// origin and is loaded once in a hidden iframe. Hold, confirm and release go over
// postMessage to that frame, so no partner window is opened.
const PARTNERS = ["clinic", "interpreter", "ride"];
const frames = new Map();
const pending = new Map();
let nextId = 0;
const log = (line) => { document.getElementById("log").textContent += line + "\n"; };

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.data?.spike !== "response") return;
  const p = pending.get(event.data.id);
  if (p) { pending.delete(event.data.id); p(event.data.result); }
});

function loadPartner(partner) {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = `${partner} partner`;
    const onReady = (event) => {
      if (event.origin === location.origin && event.data?.spike === "partner-ready" && event.data.partner === partner && event.source === frame.contentWindow) {
        window.removeEventListener("message", onReady);
        resolve();
      }
    };
    window.addEventListener("message", onReady);
    frame.src = `/${partner}/`;
    document.body.append(frame);
    frames.set(partner, frame);
  });
}

async function call(partner, action, slot) {
  const id = ++nextId;
  const result = await new Promise((resolve) => {
    pending.set(id, resolve);
    frames.get(partner).contentWindow.postMessage({ spike: "request", id, action, slot }, location.origin);
  });
  log(`${partner} ${action}: ${JSON.stringify(result)}`);
  return { partner, action, result };
}

async function runSequence(mode) {
  const results = [];
  for (const action of ["hold", "confirm"]) {
    if (mode === "parallel") results.push(...await Promise.all(PARTNERS.map((p) => call(p, action, "slot-1"))));
    else for (const p of PARTNERS) results.push(await call(p, action, "slot-1"));
  }
  log("sequence done");
  return results;
}

window.__spike = {
  ready: Promise.all(PARTNERS.map(loadPartner)).then(() => { log("partner frames loaded: " + PARTNERS.join(", ")); return true; }),
  runSequence,
};
