import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initialModel,
  applyEvent,
  counts,
  lookOf,
  labelOf,
  remainingMs,
  formatCountdown,
} from "./model.mjs";
import { scenarios } from "./sample-events.mjs";

function replay(plan, upTo = plan.events.length) {
  let m = initialModel();
  for (const e of plan.events.slice(0, upTo)) m = applyEvent(m, e);
  return m;
}

const demo = scenarios.find((s) => s.id === "demo");
const unknown = scenarios.find((s) => s.id === "unknown");

test("cards start free", () => {
  const m = initialModel();
  for (const p of Object.values(m.partners)) assert.equal(lookOf(p.state), "free");
  assert.deepEqual(counts(m), { booked: 0, held: 0, stranded: 0 });
});

test("every coordinator partner state maps to one of the five looks, with its own label", () => {
  const looks = ["pending", "held", "confirmed", "released", "cancelled", "expired", "refused", "silent", "unknown"].map(lookOf);
  for (const l of looks) assert.ok(["free", "held", "confirmed", "released", "unknown"].includes(l));
  assert.equal(lookOf("cancelled"), "released");
  assert.equal(labelOf("cancelled"), "Cancelled");
  assert.equal(lookOf("silent"), "unknown");
  assert.equal(labelOf("silent"), "No answer");
  assert.equal(lookOf("something-new"), "unknown");
});

test("demo: three held with a countdown, interpreter cancels, others release, 0 booked, 0 stranded", () => {
  const plan = demo.plans[0];
  const held = replay(plan, 7);
  for (const p of Object.values(held.partners)) assert.equal(p.state, "held");
  assert.equal(remainingMs(held.partners.clinic, 0), 10000);
  assert.equal(formatCountdown(remainingMs(held.partners.clinic, 1500)), "0:09");
  assert.deepEqual(counts(held), { booked: 0, held: 3, stranded: 0 });

  const end = replay(plan);
  assert.equal(end.partners.interpreter.state, "cancelled");
  assert.equal(end.partners.clinic.state, "released");
  assert.equal(end.partners.ride.state, "released");
  assert.deepEqual(counts(end), { booked: plan.result.booked, held: 0, stranded: plan.result.stranded });
  assert.deepEqual(counts(end), { booked: 0, held: 0, stranded: 0 });
});

test("a released event for one hold does not release the card while its state is still held", () => {
  const plan = demo.plans[0];
  const i = plan.events.findIndex((e) => e.event === "released" && e.partner === "clinic");
  assert.equal(plan.events[i].state, "held");
  const m = replay(plan, i + 1);
  assert.equal(m.partners.clinic.state, "held");
});

test("demo: a later time is found and all three are confirmed", () => {
  const plan = demo.plans[1];
  const end = replay(plan);
  for (const p of Object.values(end.partners)) assert.equal(p.state, "confirmed");
  assert.deepEqual(counts(end), { booked: 3, held: 0, stranded: 0 });
  assert.equal(plan.result.outcome, "confirmed");
});

test("an unanswered confirm shows unknown and counts as stranded", () => {
  const end = replay(unknown.plans[0]);
  assert.equal(end.partners.interpreter.state, "unknown");
  assert.equal(lookOf(end.partners.interpreter.state), "unknown");
  assert.deepEqual(counts(end), { booked: unknown.plans[0].result.booked, held: 0, stranded: unknown.plans[0].result.stranded });
});

test("held without a known expiry shows no countdown", () => {
  let m = initialModel();
  m = applyEvent(m, { at: 0, partner: "clinic", event: "held", state: "held", detail: "h" });
  assert.equal(remainingMs(m.partners.clinic, 10), null);
});

test("events for unknown partners and malformed events are ignored", () => {
  const m = initialModel();
  assert.equal(applyEvent(m, null), m);
  assert.equal(applyEvent(m, { event: 3 }), m);
  const n = applyEvent(m, { at: 0, partner: "dentist", event: "held", state: "held" });
  assert.deepEqual(Object.keys(n.partners), ["clinic", "interpreter", "ride"]);
});

test("plan-level stop keeps its reason", () => {
  const end = replay(demo.plans[0]);
  assert.equal(end.phase, "stopped");
  assert.equal(end.reason, "interpreter cancelled");
});
