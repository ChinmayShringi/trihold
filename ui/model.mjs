// Pure state for the booking cards and the counter. No DOM here, so it runs in node tests.
//
// Input events are exactly what coordinator's onEvent passes:
//   { at, partner, event, state?, detail?, expiresAt? }
// partner is null for plan-level events (all_held, approved, stop). Partner events carry
// the partner's current state. The card follows that state, not the event name, because
// some events (for example "released" for one hold) arrive while the state is still held.

export const PARTNERS = [
  { id: "clinic", name: "Clinic visit", place: "Riverside Clinic" },
  { id: "interpreter", name: "Sign language interpreter", place: "Hands Together Agency" },
  { id: "ride", name: "Accessible ride", place: "Access Wheels" },
];

// Coordinator partner states mapped to the five card looks. The label keeps the exact
// coordinator state, so cancelled, expired, refused and silent stay distinguishable.
const LOOK = {
  pending: "free",
  held: "held",
  confirmed: "confirmed",
  released: "released",
  cancelled: "released",
  expired: "released",
  refused: "released",
  silent: "unknown",
  unknown: "unknown",
};

const LABEL = {
  pending: "Free",
  held: "Held",
  confirmed: "Confirmed",
  released: "Released",
  cancelled: "Cancelled",
  expired: "Hold expired",
  refused: "Refused",
  silent: "No answer",
  unknown: "Unknown",
};

const NOTE = {
  pending: "Not held yet.",
  held: "Held, not booked. The hold expires by itself.",
  confirmed: "Booked.",
  released: "Hold given back. Nothing booked.",
  cancelled: "The partner cancelled its hold. Nothing booked.",
  expired: "The hold ran out. Nothing booked.",
  refused: "The partner could not hold this slot.",
  silent: "The partner never answered the hold. It expires by itself if it was taken.",
  unknown: "May or may not be booked. Check with the partner.",
};

export function lookOf(state) {
  return LOOK[state] ?? "unknown";
}

export function labelOf(state) {
  return LABEL[state] ?? "Unknown";
}

export function noteOf(state) {
  return NOTE[state] ?? "Unrecognised state.";
}

export function initialModel(ids = PARTNERS.map((p) => p.id)) {
  const partners = {};
  for (const id of ids) partners[id] = { state: "pending", heldAt: null, expiresAt: null };
  return { partners, phase: "idle", reason: null, log: [] };
}

function stopText(reason) {
  if (!reason) return "Stopped.";
  if (reason === "declined") return "Not approved. Every hold is being released.";
  return "Stopped: " + reason + ".";
}

// Returns a new model. A held event may carry expiresAt, the end of the hold on the same
// clock as event.at. Without it the held card shows no countdown.
export function applyEvent(model, event) {
  if (!event || typeof event !== "object" || typeof event.event !== "string") return model;
  const next = {
    ...model,
    partners: Object.fromEntries(Object.entries(model.partners).map(([id, p]) => [id, { ...p }])),
    log: model.log.concat([event]),
  };
  if (event.partner == null) {
    if (event.event === "all_held") next.phase = "all_held";
    else if (event.event === "approved") next.phase = "confirming";
    else if (event.event === "stop") {
      next.phase = "stopped";
      next.reason = event.detail ?? null;
    }
    return next;
  }
  const p = next.partners[event.partner];
  if (!p || typeof event.state !== "string") return next;
  if (event.state === "held" && p.state !== "held") {
    p.heldAt = typeof event.at === "number" ? event.at : null;
    p.expiresAt = typeof event.expiresAt === "number" ? event.expiresAt : null;
  }
  if (event.state === "pending") {
    p.heldAt = null;
    p.expiresAt = null;
  }
  p.state = event.state;
  if (next.phase === "idle") next.phase = "holding";
  return next;
}

// A held partner is waiting, not stranded: the coordinator never ends a plan with a partner
// still held. A partner is stranded when nobody can say whether it is booked.
export function counts(model) {
  const ps = Object.values(model.partners);
  return {
    booked: ps.filter((p) => p.state === "confirmed").length,
    held: ps.filter((p) => p.state === "held").length,
    stranded: ps.filter((p) => p.state === "unknown").length,
  };
}

// Status line for a plan with one or two services. The four phrases for each count are
// the ones agreed for partial plans. Other phases keep the three-service wording, which
// does not name a number of services.
function partialStatusText(model, states, n) {
  if (states.every((s) => s === "confirmed")) return n === 2 ? "Both booked" : "Booked";
  if (states.some((s) => s === "unknown" || s === "silent")) {
    return n === 2 ? "One did not answer. Marked unknown." : "Service did not answer. Marked unknown.";
  }
  if (model.phase === "stopped") {
    if (model.reason === "declined") return stopText(model.reason);
    const dropped = states.some((s) => ["released", "cancelled", "expired", "refused"].includes(s));
    if (dropped) {
      return n === 2 ? "One dropped out. The other hold was released." : "Hold released.";
    }
    return stopText(model.reason);
  }
  if (model.phase === "all_held" || states.every((s) => s === "held")) return n === 2 ? "Both held" : "Held";
  if (model.phase === "confirming") return "Approved. Booking one partner at a time.";
  if (model.phase === "holding") return "Asking each partner to hold a slot.";
  return "Nothing held yet.";
}

export function statusText(model) {
  const states = Object.values(model.partners).map((p) => p.state);
  // Three services keep the wording below exactly as it was.
  if (states.length === 1 || states.length === 2) return partialStatusText(model, states, states.length);
  if (states.every((s) => s === "confirmed")) return "All three booked.";
  if (states.some((s) => s === "unknown" || s === "silent")) {
    return "Not all booked, and at least one partner is unknown. Check before relying on this plan.";
  }
  if (model.phase === "stopped") return stopText(model.reason);
  if (model.phase === "all_held") return "All three held. Waiting for your approval before booking.";
  if (model.phase === "confirming") return "Approved. Booking one partner at a time.";
  if (model.phase === "holding") return "Asking each partner to hold a slot.";
  return "Nothing held yet.";
}

// Milliseconds left on a held partner's hold at time now, or null when unknown.
export function remainingMs(partner, now) {
  if (partner.state !== "held" || partner.expiresAt == null || typeof now !== "number") return null;
  return Math.max(0, partner.expiresAt - now);
}

export function formatCountdown(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ":" + String(s).padStart(2, "0");
}
