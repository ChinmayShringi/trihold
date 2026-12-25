import { test } from "node:test";
import assert from "node:assert/strict";
import { coordinate } from "./index.mjs";

// Runs seeded random plans in virtual time against partners that keep their own records.
// Messages are slow, lost and out of order, and partners refuse, cancel, fail and expire.
// The report must match what the partners really did.
const PLANS = 3000;
const IDS = ["clinic", "interpreter", "ride"];

function seededRandom(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await null;
};

function virtualTime() {
  let now = 0;
  let queue = [];
  const after = (ms, run) => {
    const item = { at: now + ms, run };
    queue.push(item);
    return item;
  };
  return {
    after,
    clock: { now: () => now, setTimeout: (run, ms) => after(ms, run), clearTimeout: (item) => (queue = queue.filter((q) => q !== item)) },
    async runAll() {
      await flush();
      while (queue.length > 0) {
        const next = queue.reduce((a, b) => (b.at < a.at ? b : a));
        queue = queue.filter((q) => q !== next);
        now = next.at;
        next.run();
        await flush();
      }
    },
  };
}

function randomPartner(id, random, time, odds) {
  const record = { id, state: "none", holdId: null };
  const travel = () => 1 + random() * 30;
  const deliver = (call, answer) => {
    if (random() < odds.lost) return;
    time.after(travel(), () => {
      const reply = answer();
      if (random() >= odds.lost) time.after(travel(), () => call.reply(reply));
    });
  };
  const lapse = () => {
    if (record.state === "held") record.state = "none";
  };
  const adapter = {
    id,
    hold: (call) =>
      deliver(call, () => {
        if (record.holdId === null) {
          if (random() < odds.refuse) return { status: "refused" };
          Object.assign(record, { state: "held", holdId: id + "-h", expiresAt: time.clock.now() + 60 + random() * 300 });
          time.after(record.expiresAt - time.clock.now(), lapse);
          if (random() < odds.cancel) {
            time.after(5 + random() * 200, () => {
              if (record.state !== "held") return;
              lapse();
              call.reply({ status: "refused" });
            });
          }
        }
        if (record.state !== "held") return { status: "refused" };
        return { status: "held", holdId: record.holdId, expiresAt: record.expiresAt };
      }),
    confirm: (call) =>
      deliver(call, () => {
        if (record.state === "held" && random() >= odds.fail) record.state = "booked";
        return { status: record.state === "booked" ? "confirmed" : "failed" };
      }),
    // Answers "released" even for a booking, as a careless partner would.
    release: (call) =>
      deliver(call, () => {
        lapse();
        return { status: "released" };
      }),
  };
  return { record, adapter };
}

async function runPlan(seed) {
  const random = seededRandom(seed);
  const time = virtualTime();
  const pick = (chance, value) => (random() < chance ? value : 0);
  const odds = { lost: pick(0.4, 0.15), cancel: pick(0.5, 0.3), refuse: pick(0.3, 0.2), fail: pick(0.3, 0.25) };
  const partners = IDS.map((id) => randomPartner(id, random, time, odds));
  let result = null;
  coordinate(partners.map((p) => p.adapter), {
    clock: time.clock,
    planId: "plan-" + seed,
    timeoutMs: 80,
    retries: 1,
    expiryMarginMs: 10,
    beforeConfirm: () => new Promise((resolve) => time.after(random() * 60, () => resolve(true))),
  }).then((r) => (result = r));
  await time.runAll();
  return { result, booked: partners.filter((p) => p.record.state === "booked").map((p) => p.record.id) };
}

test(`${PLANS} random plans finish and report exactly what the partners booked`, async () => {
  const outcomes = {};
  for (let seed = 1; seed <= PLANS; seed++) {
    const { result, booked } = await runPlan(seed);
    const where = `seed ${seed}`;
    assert.ok(result, `${where} never finished`);
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    if (result.outcome === "confirmed") assert.deepEqual(booked, IDS, where);
    if (result.outcome === "released") assert.deepEqual(booked, [], where);
    for (const id of result.bookedIds) assert.ok(booked.includes(id), `${where} lists ${id}, which is not booked`);
    for (const id of booked) assert.ok([...result.bookedIds, ...result.unknownIds].includes(id), `${where} misses ${id}`);
  }
  for (const outcome of ["confirmed", "released", "unknown"]) assert.ok(outcomes[outcome] > 100, `too few ${outcome}`);
});
