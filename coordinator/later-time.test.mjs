import test from "node:test";
import assert from "node:assert/strict";
import { coordinate } from "./index.mjs";
import { dropouts, laterTime } from "./later-time.mjs";

const wanted = { interpreter: "2027-01-12 10:00", ride: "2027-01-12 09:30", clinic: "2027-01-12 10:00" };

test("finds the earliest later time that suits everyone and keeps the ride half an hour earlier", () => {
  const found = laterTime({
    wanted,
    open: {
      interpreter: ["2027-01-13 10:00", "2027-01-12 14:00", "2027-01-12 13:00"],
      ride: ["2027-01-12 11:00", "2027-01-12 13:30", "2027-01-13 09:30"],
      clinic: ["2027-01-12 11:30", "2027-01-12 14:00", "2027-01-13 10:00"],
    },
  });
  assert.deepEqual(found, {
    minutesLater: 240,
    slots: { interpreter: "2027-01-12 14:00", ride: "2027-01-12 13:30", clinic: "2027-01-12 14:00" },
  });
});

test("never offers the time first asked for, or an earlier one", () => {
  const open = {
    interpreter: ["2027-01-12 10:00", "2027-01-12 08:00"],
    ride: ["2027-01-12 09:30", "2027-01-12 07:30"],
    clinic: ["2027-01-12 10:00", "2027-01-12 08:00"],
  };
  assert.equal(laterTime({ wanted, open }), null);
});

test("skips times that were already tried", () => {
  const open = {
    interpreter: ["2027-01-12 14:00", "2027-01-13 10:00"],
    ride: ["2027-01-12 13:30", "2027-01-13 09:30"],
    clinic: ["2027-01-12 14:00", "2027-01-13 10:00"],
  };
  assert.equal(laterTime({ wanted, open, tried: [240] }).slots.clinic, "2027-01-13 10:00");
  assert.equal(laterTime({ wanted, open, tried: [240, 1440] }), null);
});

test("finds nothing when one partner has no matching time", () => {
  const open = { interpreter: ["2027-01-12 14:00"], ride: ["2027-01-12 14:00"], clinic: ["2027-01-12 14:00"] };
  assert.equal(laterTime({ wanted, open }), null, "a ride at the same moment as the visit is too late");
  assert.equal(laterTime({ wanted, open: { ...open, ride: [] } }), null);
});

test("crosses the end of a month and of a year", () => {
  const found = laterTime({
    wanted: { clinic: "2026-12-31 23:45", ride: "2026-12-31 23:15" },
    open: { clinic: ["2027-01-01 00:15"], ride: ["2026-12-31 23:45"] },
  });
  assert.deepEqual(found.slots, { clinic: "2027-01-01 00:15", ride: "2026-12-31 23:45" });
});

test("ignores anything in a partner's list that is not a real time", () => {
  const junk = [null, 5, {}, "", "soon", "2027-02-30 10:00", "2027-01-12 25:00", "2027-01-12T14:00", " 2027-01-12 14:00"];
  const open = { interpreter: junk, ride: ["2027-01-12 13:30"], clinic: ["2027-01-12 14:00"] };
  assert.equal(laterTime({ wanted, open }), null);
  assert.equal(laterTime({ wanted, open: { ...open, interpreter: [...junk, "2027-01-12 14:00"] } }).minutesLater, 240);
});

test("a missing or broken list is an error, not an empty calendar", () => {
  for (const bad of [undefined, null, "2027-01-12 14:00", {}]) {
    assert.throws(() => laterTime({ wanted, open: { interpreter: bad, ride: [], clinic: [] } }), /interpreter/);
  }
  assert.throws(() => laterTime({ wanted: { clinic: "tomorrow" }, open: { clinic: [] } }), /clinic/);
  assert.throws(() => laterTime({ wanted: {}, open: {} }), TypeError);
});

test("agrees with a plain search over every quarter hour, on 2,000 random calendars", () => {
  let seed = 20270111;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const start = Date.UTC(2027, 0, 12, 8);
  const text = (quarter) => new Date(start + quarter * 900000).toISOString().slice(0, 16).replace("T", " ");
  let found = 0;
  for (let round = 0; round < 2000; round += 1) {
    const ids = ["a", "b", "c", "d"].slice(0, 1 + Math.floor(random() * 4));
    const first = ids.map(() => Math.floor(random() * 8));
    const free = ids.map(() => new Set(Array.from({ length: 60 }, (_, q) => q).filter(() => random() < 0.45)));
    const tried = [1, 2, 3].filter(() => random() < 0.3);
    let expected = null;
    for (let shift = 1; shift < 60 && expected === null; shift += 1) {
      if (!tried.includes(shift) && ids.every((_, i) => free[i].has(first[i] + shift))) expected = shift;
    }
    const answer = laterTime({
      wanted: Object.fromEntries(ids.map((id, i) => [id, text(first[i])])),
      open: Object.fromEntries(ids.map((id, i) => [id, [...free[i]].sort(() => random() - 0.5).map(text)])),
      tried: tried.map((q) => q * 15),
    });
    assert.equal(answer && answer.minutesLater, expected && expected * 15);
    if (answer) {
      found += 1;
      ids.forEach((id, i) => assert.equal(answer.slots[id], text(first[i] + expected)));
    }
  }
  assert.ok(found > 500 && found < 2000, "the calendars must include both answers: " + found);
});

// Runs a real plan. Each partner's behaviour is a map of action -> reply, or null for no answer.
async function dropoutsAfter(behaviour, options = {}) {
  const partners = Object.entries(behaviour).map(([id, custom]) => {
    const replies = { hold: { status: "held", holdId: id }, confirm: { status: "confirmed" }, release: { status: "released" }, ...custom };
    const act = (action) => (call) => {
      if (replies[action]) call.reply(replies[action]);
    };
    return { id, hold: act("hold"), confirm: act("confirm"), release: act("release") };
  });
  const result = await coordinate(partners, { timeoutMs: 5, retries: 0, ...options });
  return dropouts(result).map((p) => p.id);
}
const refused = { hold: { status: "refused" } };

test("a partner that refuses its time is a reason to look later", async () => {
  assert.deepEqual(await dropoutsAfter({ clinic: {}, ride: refused }), ["ride"]);
});

test("a partner that cancels a good hold is a reason to look later", async () => {
  let cancel;
  const clinic = { id: "clinic", hold: (call) => { cancel = call.reply; call.reply({ status: "held", holdId: "c" }); }, confirm() {}, release: () => ({ status: "released" }) };
  const ride = { id: "ride", hold: () => ({ status: "held", holdId: "r" }), confirm() {}, release: () => ({ status: "released" }) };
  const result = await coordinate([clinic, ride], { beforeConfirm: () => { cancel({ status: "refused" }); return true; } });
  assert.deepEqual(dropouts(result).map((p) => p.id), ["clinic"]);
});

test("no later time is looked for while something may still be booked or held", async () => {
  const cases = {
    "all booked": [{ clinic: {}, ride: {} }],
    "the user said no": [{ clinic: {}, ride: {} }, { beforeConfirm: () => false }],
    "a confirm was never answered": [{ clinic: { confirm: null }, ride: {} }],
    "one booked, the next failed": [{ clinic: {}, ride: { confirm: { status: "failed" } } }],
    "a hold could not be released": [{ clinic: { release: null }, ride: refused }],
    "a partner never answered": [{ clinic: { hold: null }, ride: refused }],
  };
  for (const [name, [behaviour, options]] of Object.entries(cases)) {
    assert.deepEqual(await dropoutsAfter(behaviour, options), [], name);
  }
});

test("offers only times the caller accepts, and looks further when the first ones are not", () => {
  const wanted = { clinic: "2027-01-12 10:00", ride: "2027-01-12 09:30" };
  const open = { clinic: ["2027-01-12 11:30", "2027-01-12 14:00", "2027-01-13 10:00"], ride: ["2027-01-12 11:00", "2027-01-12 13:30", "2027-01-13 09:30"] };
  const seen = [];
  const accept = (slots) => { seen.push(slots.clinic); return slots.clinic >= "2027-01-12 13:00"; };
  assert.deepEqual(laterTime({ wanted, open, accept }), { minutesLater: 240, slots: { clinic: "2027-01-12 14:00", ride: "2027-01-12 13:30" } });
  assert.ok(seen.includes("2027-01-12 11:30"), "accept is asked about the whole plan, not one partner");
  assert.equal(laterTime({ wanted, open, accept: () => false }), null);
  assert.equal(laterTime({ wanted, open }).minutesLater, 90, "without accept nothing changes");
});
