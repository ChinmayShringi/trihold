// Synthetic partner site for the all-or-none planner. Mock data only.
// Holds live in this page's memory only. The planner keeps this frame loaded until the
// plan ends, so no storage is shared or needed. Each hold expires by itself on a timer.
import { SLOTS } from "./slots.js";

const PARTNER = document.body.dataset.partner;
const HOLD_MS = holdMs();
const holds = new Map(); // holdId -> { slot, state, expiresAt, timer }
const answers = new Map(); // idempotencyKey -> earlier reply
let nextHold = 0;
let drawn = null; // what the table shows now

function holdMs() {
  const asked = Number(new URLSearchParams(location.search).get("holdMs"));
  return Number.isFinite(asked) && asked > 0 ? asked : 5 * 60 * 1000;
}

// One list of planner addresses this partner answers. Any site could frame this page. An address is
// scheme, host and port: every page on a listed address gets an answer, whatever its folder.
async function plannerOrigins() {
  const response = await fetch("./planners.json", { cache: "no-store" });
  const list = await response.json();
  return new Set(list.plannerOrigins.map((address) => new URL(address, location.href).origin));
}
const allowed = plannerOrigins();

function expire(holdId) {
  const hold = holds.get(holdId);
  if (hold && hold.state === "held") hold.state = "expired";
}

function live(hold) {
  if (hold.state === "held" && Date.now() >= hold.expiresAt) expire(hold.id);
  return hold;
}

// A time is taken while it is held or booked, and after this partner cancelled it.
function slotTaken(slot) {
  for (const hold of holds.values()) {
    live(hold);
    if (hold.slot === slot && ["held", "confirmed", "cancelled"].includes(hold.state)) return true;
  }
  return false;
}

// Read only: which times are open now. It holds nothing.
function times() {
  return { status: "times", slots: SLOTS.filter((slot) => !slotTaken(slot)) };
}

function hold(message) {
  if (typeof message.slot !== "string" || !message.slot) return { status: "refused", reason: "no slot" };
  if (!SLOTS.includes(message.slot)) return { status: "refused", reason: "slot not offered" };
  if (slotTaken(message.slot)) return { status: "refused", reason: "slot taken" };
  const id = `${PARTNER}-hold-${++nextHold}`;
  const expiresAt = Date.now() + HOLD_MS;
  const record = { id, slot: message.slot, state: "held", expiresAt, timer: null };
  record.timer = setTimeout(() => expire(id), HOLD_MS);
  holds.set(id, record);
  return { status: "held", holdId: id, expiresAt };
}

function confirm(message) {
  const record = holds.get(message.holdId);
  if (!record) return { status: "failed", reason: "unknown hold" };
  if (record.state === "confirmed") return { status: "confirmed" };
  live(record);
  if (record.state !== "held") return { status: "failed", reason: record.state };
  clearTimeout(record.timer);
  record.state = "confirmed";
  return { status: "confirmed" };
}

// A confirmed booking is never released, and the reply never says "released" for it.
function release(message) {
  const record = holds.get(message.holdId);
  if (!record) return { status: "failed", reason: "unknown hold" };
  live(record);
  if (record.state === "confirmed") return { status: "failed", reason: "already confirmed" };
  if (record.state === "held") {
    clearTimeout(record.timer);
    record.state = "released";
  }
  // An expired or cancelled hold is already gone, so nothing is held and it counts as released.
  if (["released", "expired", "cancelled"].includes(record.state)) return { status: "released" };
  return { status: "failed", reason: record.state };
}

const actions = { hold, confirm, release, times };

function handle(message) {
  const key = typeof message.idempotencyKey === "string" ? message.idempotencyKey : null;
  if (key && answers.has(key)) return answers.get(key);
  const action = actions[message.action];
  const reply = action ? action(message) : { status: "failed", reason: "unknown action" };
  if (key) answers.set(key, reply);
  render();
  return reply;
}

// The partner may cancel a hold any time before its confirm. It tells the planner with
// a later reply on the hold's own message id.
function cancel(holdId) {
  const record = holds.get(holdId);
  if (!record || live(record).state !== "held" || !record.notify) return false;
  clearTimeout(record.timer);
  record.state = "cancelled";
  record.notify({ status: "refused", reason: "cancelled by partner" });
  render();
  return true;
}

function snapshot() {
  return [...holds.values()].map((h) => ({ holdId: h.id, slot: h.slot, state: live(h).state, expiresAt: h.expiresAt }));
}

// Redraws only when something changed. Otherwise the timer below would replace the Cancel
// button every second, and a click or the keyboard focus on it could be lost.
function render() {
  const rows = snapshot();
  if (JSON.stringify(rows) === drawn) return;
  drawn = JSON.stringify(rows);
  const body = document.querySelector("#holds tbody");
  body.replaceChildren();
  for (const h of rows) {
    const row = document.createElement("tr");
    for (const value of [h.holdId, h.slot, h.state, new Date(h.expiresAt).toLocaleTimeString()]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    if (h.state === "held") {
      const cell = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Cancel this hold";
      button.addEventListener("click", () => cancel(h.holdId));
      cell.append(button);
      row.append(cell);
    }
    body.append(row);
  }
}

window.addEventListener("message", async (event) => {
  const message = event.data;
  if (!message || message.channel !== "all-or-none" || message.kind !== "request") return;
  if (event.source !== window.parent || window.parent === window) return;
  if (!(await allowed).has(event.origin)) return;
  const source = event.source;
  const origin = event.origin;
  const reply = (body) => source.postMessage({ channel: "all-or-none", kind: "reply", id: message.id, partner: PARTNER, reply: body }, origin);
  const answer = handle(message);
  if (message.action === "hold" && answer.status === "held") {
    const record = holds.get(answer.holdId);
    if (record) record.notify = reply;
  }
  reply(answer);
});

// For the end-to-end tests and for a person watching this page.
window.__partner = { snapshot, cancel, partner: PARTNER };
setInterval(render, 1000);
if (window.parent !== window) {
  // Tell the framing planner this partner is ready. The planner checks origin and source.
  allowed.then((origins) => {
    for (const origin of origins) window.parent.postMessage({ channel: "all-or-none", kind: "ready", partner: PARTNER }, origin);
  });
}
