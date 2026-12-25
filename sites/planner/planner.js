// Planner side of the all-or-none sites. The sequence itself runs in the coordinator
// module from coordinator/, imported unchanged. This file asks the user before any
// partner frame loads, loads one iframe per partner over postMessage, and asks the user
// again before the first confirm. When a partner drops out, it offers to look for a later
// time that suits all of them, and runs the same sequence again at that time.
import { coordinate } from "/coordinator/index.mjs";
import { dropouts, laterTime } from "/coordinator/later-time.mjs";

const CHANNEL = "all-or-none";
const TIMES_TIMEOUT_MS = 5000;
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
  showTimes(list.partners, list.partners);
  return list;
}

// Puts the planned times on the cards. A changed time also shows the one first asked for.
function showTimes(partners, wanted) {
  partners.forEach((partner, i) => {
    const card = document.querySelector(`booking-card[partner="${partner.id}"]`);
    if (!card) return;
    card.setAttribute("slot", partner.slot);
    if (partner.slot === wanted[i].slot) card.removeAttribute("previous-slot");
    else card.setAttribute("previous-slot", wanted[i].slot);
  });
}

// Partner addresses come from one list. ?layout=origins picks the separate addresses.
function partnerUrl(partner) {
  const layout = new URLSearchParams(location.search).get("layout") === "origins" ? "origins" : "paths";
  const url = new URL(partner[layout], location.href);
  const holdMs = new URLSearchParams(location.search).get("holdMs");
  if (holdMs) url.searchParams.set("holdMs", holdMs);
  return url;
}

// Asks one question. Every row names a partner, its address, the purpose and the slot.
function showCard(title, note, partners, urls) {
  const card = $("approval");
  const rows = $("approval-rows");
  rows.replaceChildren();
  $("approval-title").textContent = title;
  $("approval-note").textContent = note;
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

// Holds every partner at its slot, asks the user, then confirms. One run of the coordinator.
async function runAt(partners, wanted, confirmOrder, urls) {
  showTimes(partners, wanted);
  const isNewTime = partners.some((p, i) => p.slot !== wanted[i].slot);
  const result = await coordinate(partners.map(adapter), {
    request: $("request").value,
    confirmOrder,
    beforeConfirm: () => showCard(
      isNewTime ? "Confirm these bookings at the new time?" : "Confirm these bookings?",
      "Every partner is held. Confirming cannot be undone. Partners are confirmed one at a time.",
      partners, urls),
    onEvent: (event) => {
      window.__plannerEvents.push(event);
      log(JSON.stringify(event));
      if (window.bookingBoard) window.bookingBoard.applyEvent(event);
    },
  });
  closeCard?.(); // The plan can end while the confirm question waits, when a partner cancels.
  $("result").textContent = summary(result);
  window.__planner.last = result;
  return result;
}

const summary = (result) => result.outcome + ": " + result.booked + " booked, " + result.stranded + " stranded";

// Read only. The partner is not told which time is wanted.
function openTimes(partner) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(partner.name + " did not share its open times")), TIMES_TIMEOUT_MS);
    const reply = (answer) => {
      if (answer?.status !== "times" || !Array.isArray(answer.slots)) return;
      clearTimeout(timer);
      resolve(answer.slots);
    };
    send({ id: partner.id }, { action: "times", reply });
  });
}

// Asks the user, then every partner. Returns null when the user declines or nothing fits.
async function findLater(wanted, tried, urls, result) {
  const reasons = dropouts(result).map(({ id, state }) =>
    wanted.find((p) => p.id === id).name + (state === "cancelled" ? " cancelled" : " could not hold its time"));
  const approved = await showCard(
    "Look for a later time?",
    reasons.join(", and ") + ". Nothing is booked. Approve to hold the earliest later time that suits everyone.",
    wanted.map((p) => ({ ...p, purpose: "Read open times and hold one", slot: "After " + p.slot })),
    urls);
  if (approved !== true) {
    log("later time declined; no partner was asked");
    return null;
  }
  $("result").textContent = "Asking every partner for its open times.";
  try {
    const lists = await Promise.all(wanted.map(openTimes));
    const found = laterTime({
      wanted: Object.fromEntries(wanted.map((p) => [p.id, p.slot])),
      open: Object.fromEntries(wanted.map((p, i) => [p.id, lists[i]])),
      tried,
    });
    log("later time: " + JSON.stringify(found));
    $("result").textContent = found
      ? "A later time suits everyone. Holding it now."
      : summary(result) + ". No later time suits everyone.";
    return found;
  } catch (error) {
    log(String(error.message));
    $("result").textContent = summary(result) + ". No later time was found: " + error.message + ".";
    return null;
  }
}

async function runPlan() {
  dropFrames();
  const { partners: wanted, confirmOrder } = await loadList();
  showTimes(wanted, wanted);
  const urls = new Map(wanted.map((p) => [p.id, partnerUrl(p).href]));
  $("result").textContent = "";
  const contact = await showCard("Contact these partners?", "Nothing is loaded or sent to a partner until you approve.", wanted, urls);
  if (contact !== true) {
    log("contact declined; no partner frame loaded");
    $("result").textContent = "Not started. No partner was contacted.";
    return { outcome: "not-started" };
  }
  try {
    await Promise.all(wanted.map((p) => loadPartner(p, new URL(urls.get(p.id)))));
  } catch (error) {
    log(String(error.message));
    dropFrames();
    $("result").textContent = "A partner did not load. Nothing was booked.";
    return { outcome: "not-started" };
  }
  // Frames stay loaded from here on: a later try needs the partners' memory of what they
  // cancelled, and the final partner states stay visible. The next plan removes them.
  const tried = [];
  let result = await runAt(wanted, wanted, confirmOrder, urls);
  while (dropouts(result).length > 0) {
    const found = await findLater(wanted, tried, urls, result);
    if (!found) break;
    tried.push(found.minutesLater);
    result = await runAt(wanted.map((p) => ({ ...p, slot: found.slots[p.id] })), wanted, confirmOrder, urls);
  }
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
