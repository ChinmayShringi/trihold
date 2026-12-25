import { coordinate } from "./index.mjs";

// Runs seeded random plans in virtual time against partners that keep their own records.
// Messages are slow, lost and out of order, and partners refuse, cancel, fail and expire.
export const PLANS = 3000;
export const TIMEOUT_MS = 80;
export const IDS = ["clinic", "interpreter", "ride"];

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
    clock: {
      now: () => now,
      setTimeout: (run, ms) => Object.assign(after(ms, run), { timer: true }),
      clearTimeout: (item) => (queue = queue.filter((q) => q !== item)),
    },
    longestTimer: () => Math.max(0, ...queue.filter((q) => q.timer).map((q) => q.at - now)),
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

/** onEvent also receives events that arrive after the plan has reported its result. */
export async function runPlan(seed, onEvent = null) {
  const random = seededRandom(seed);
  const time = virtualTime();
  const pick = (chance, value) => (random() < chance ? value : 0);
  const odds = { lost: pick(0.4, 0.15), cancel: pick(0.5, 0.3), refuse: pick(0.3, 0.2), fail: pick(0.3, 0.25) };
  const partners = IDS.map((id) => randomPartner(id, random, time, odds));
  let result = null;
  let longestTimer = null; // when the plan ended
  coordinate(partners.map((p) => p.adapter), {
    clock: time.clock,
    planId: "plan-" + seed,
    timeoutMs: TIMEOUT_MS,
    retries: 1,
    expiryMarginMs: 10,
    onEvent,
    beforeConfirm: () => new Promise((resolve) => time.after(random() * 60, () => resolve(true))),
  }).then((r) => {
    result = r;
    longestTimer = time.longestTimer();
  });
  await time.runAll();
  return { result, longestTimer, booked: partners.filter((p) => p.record.state === "booked").map((p) => p.record.id) };
}
