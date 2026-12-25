// Pure state for the booking cards and the counter. No DOM here, so it runs in node tests.
//
// Input events are exactly what coordinator's onEvent passes:
//   { at, partner, event, state?, detail? }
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

// Returns a new model. expiresAt maps partner id to the end of its hold, on the same
// clock as event.at. It is optional: without it a held card shows no countdown.
export function applyEvent(model, event, expiresAt = null) {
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
    const end = expiresAt ? expiresAt[event.partner] : undefined;
    p.expiresAt = typeof end === "number" ? end : null;
  }
  if (event.state === "pending") {
    p.heldAt = null;
    p.expiresAt = null;
  }
  p.state = event.state;
  if (next.phase === "idle") next.phase = "holding";
  return next;
}

// Same rule as the coordinator's result: booked counts confirmed partners, stranded
// counts partners still held or unknown.
export function counts(model) {
  const ps = Object.values(model.partners);
  return {
    booked: ps.filter((p) => p.state === "confirmed").length,
    stranded: ps.filter((p) => p.state === "held" || p.state === "unknown").length,
  };
}

export function counterText(model) {
  const { booked, stranded } = counts(model);
  return booked + " booked, " + stranded + " stranded";
}

export function statusText(model) {
  const states = Object.values(model.partners).map((p) => p.state);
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
