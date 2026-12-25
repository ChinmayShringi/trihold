// Planner side of the all-or-none sites. The sequence itself runs in the coordinator
// module from coordinator/, imported unchanged. This file asks the user before any
// partner frame loads, loads one hidden iframe per partner over postMessage, and asks
// the user again before the first confirm.
import { coordinate } from "/coordinator/index.mjs";

const CHANNEL = "all-or-none";
const frames = new Map(); // partner id -> { frame, origin, window, ready }
const waiting = new Map(); // message id -> { partner, call }
let nextId = 0;
let list = null;
let closeCard = null; // answers "no" to the question on screen, if there is one

const $ = (id) => document.getElementById(id);

function log(line) {
  $("log").textContent += line + "\n";
}

async function loadList() {
  if (list) return list;
  const response = await fetch("./partners.json", { cache: "no-store" });
  list = await response.json();
  for (const p of list.partners) document.querySelector(`booking-card[partner="${p.id}"]`)?.setAttribute("slot", p.slot);
  return list;
}

// Partner addresses come from one list. ?layout=origins picks the separate addresses.
function partnerUrl(partner) {
  const layout = new URLSearchParams(location.search).get("layout") === "origins" ? "origins" : "paths";
  const url = new URL(partner[layout], location.href);
  const holdMs = new URLSearchParams(location.search).get("holdMs");
  if (holdMs) url.searchParams.set("holdMs", holdMs);
  return url;
}

function showCard(kind, partners, urls) {
  const card = $("approval");
  const rows = $("approval-rows");
  rows.replaceChildren();
  $("approval-title").textContent = kind === "contact"
    ? "Contact these partners?"
    : "Confirm these bookings?";
  $("approval-note").textContent = kind === "contact"
    ? "Nothing is loaded or sent to a partner until you approve."
    : "Every partner is held. Confirming cannot be undone. Partners are confirmed one at a time.";
  for (const partner of partners) {
    const row = document.createElement("tr");
    for (const value of [partner.name, urls.get(partner.id), partner.purpose, partner.slot]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    rows.append(row);
  }
  card.hidden = false;
  return new Promise((resolve) => {
    const done = (answer) => {
      $("approve").removeEventListener("click", yes);
      $("decline").removeEventListener("click", no);
      card.hidden = true;
      closeCard = null;
      resolve(answer);
    };
    closeCard = () => done(false);
    const yes = () => done(true);
    const no = () => done(false);
    $("approve").addEventListener("click", yes);
    $("decline").addEventListener("click", no);
  });
}

function loadPartner(partner, url) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = partner.name;
    frame.dataset.partner = partner.id;
    const entry = { frame, origin: url.origin, window: null, partner };
    const timer = setTimeout(() => reject(new Error(partner.id + " did not load")), 15000);
    entry.onReady = () => { clearTimeout(timer); resolve(entry); };
    frames.set(partner.id, entry);
    frame.src = url.href;
    $("frames").append(frame);
    log("loaded frame for " + partner.id + " at " + url.origin);
  });
}

window.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.channel !== CHANNEL) return;
  const entry = [...frames.values()].find((f) => f.frame.contentWindow === event.source);
  if (!entry || event.origin !== entry.origin) return;
  if (data.partner !== entry.partner.id) return;
  if (data.kind === "ready") {
    entry.window = event.source;
    entry.onReady();
    return;
  }
  if (data.kind !== "reply") return;
  const pending = waiting.get(data.id);
  if (!pending || pending.partner !== entry.partner.id) {
    return;
  }
  const reply = data.reply;
  pending.call.reply(reply);
});

function send(partner, call) {
  const entry = frames.get(partner.id);
  const id = ++nextId;
  waiting.set(id, { partner: partner.id, call });
  const message = {
    channel: CHANNEL,
    kind: "request",
    id,
    action: call.action,
    slot: partner.slot,
    holdId: call.holdId,
    idempotencyKey: call.idempotencyKey,
    planId: call.planId,
  };
  entry.frame.contentWindow.postMessage(message, entry.origin);
}

function adapter(partner) {
  return {
    id: partner.id,
    hold: (call) => send(partner, call),
    confirm: (call) => send(partner, call),
    release: (call) => send(partner, call),
  };
}

function dropFrames() {
  for (const entry of frames.values()) entry.frame.remove();
  frames.clear();
}

async function runPlan() {
  dropFrames();
  const config = await loadList();
  const partners = config.partners;
  const urls = new Map(partners.map((p) => [p.id, partnerUrl(p).href]));
  $("result").textContent = "";
  const contact = await showCard("contact", partners, urls);
  if (contact !== true) {
    log("contact declined; no partner frame loaded");
    $("result").textContent = "Not started. No partner was contacted.";
    return { outcome: "not-started" };
  }
  try {
    await Promise.all(partners.map((p) => loadPartner(p, new URL(urls.get(p.id)))));
  } catch (error) {
    log(String(error.message));
    dropFrames();
    $("result").textContent = "A partner did not load. Nothing was booked.";
    return { outcome: "not-started" };
  }
  const result = await coordinate(partners.map(adapter), {
    request: $("request").value,
    confirmOrder: config.confirmOrder,
    beforeConfirm: () => showCard("confirm", partners, urls),
    onEvent: (event) => {
      window.__plannerEvents.push(event);
      log(JSON.stringify(event));
      if (window.bookingBoard) window.bookingBoard.applyEvent(event);
    },
  });
  closeCard?.(); // The plan can end while the confirm question waits, when a partner cancels.
  $("result").textContent = result.outcome + ": " + result.booked + " booked, " + result.stranded + " stranded";
  // Frames stay loaded after the plan ends, so the final partner states stay visible.
  // The next plan removes them before it asks to contact the partners again.
  window.__planner.last = result;
  return result;
}

// One plan at a time. A second one would remove the frames that hold the first plan's
// bookings, and one click on Approve could answer two questions.
$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  try {
    await runPlan();
  } catch (error) {
    log(String(error?.stack ?? error));
    $("result").textContent = "The plan stopped because of an error. Check the log below.";
  } finally {
    $("start").disabled = false;
  }
});

// Show the planned times on the cards. This reads the planner's own file, not a partner.
loadList().catch((error) => log("The partner list did not load: " + error.message));

window.__plannerEvents = [];
window.__planner = {
  last: null,
  frameCount: () => document.querySelectorAll("iframe[data-partner]").length,
};
