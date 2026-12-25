import { test } from "node:test";
import assert from "node:assert/strict";
import { coordinate } from "./index.mjs";

// Manual clock: timers fire only when the test advances time.
function fakeClock() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    timers: () => timers.size,
    async advance(ms) {
      await flush();
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, tm] of timers) if (tm.at <= end && (!next || tm.at < next[1].at)) next = [id, tm];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
        await flush();
      }
      t = end;
      await flush();
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

// Scripted partner. Each action maps to a behavior:
//   "ok"            answer successfully
//   "refuse"        hold refuses
//   "fail"          confirm fails
//   "silent"        never answers
//   "error"         throws
//   { late: ms }    answers successfully after ms
//   { dup: n }      answers successfully n times
//   { after: n }    fails the first n attempts, then answers (retry)
function partner(id, script = {}, clock, log) {
  const calls = [];
  const behave = (action, call, okReply, refuseReply) => {
    calls.push({ action, attempt: call.attempt, key: call.idempotencyKey, holdId: call.holdId });
    log?.push(id + ":" + action);
    const b = script[action] ?? "ok";
    if (b === "silent") return;
    if (b === "error") throw new Error(id + " " + action + " broke");
    if (b && b.after && call.attempt <= b.after) return;
    let reply = okReply;
    if (b === "refuse" || b === "fail") reply = refuseReply;
    const times = b && b.dup ? b.dup : 1;
    const sendAll = () => {
      for (let i = 0; i < times; i++) call.reply(reply);
    };
    if (b && b.late != null) clock.setTimeout(sendAll, b.late);
    else sendAll();
  };
  return {
    id,
    calls,
    hold: (call) => behave("hold", call, { status: "held", holdId: id + "-h", expiresAt: script.expiresAt }, { status: "refused" }),
    confirm: (call) => behave("confirm", call, { status: "confirmed" }, { status: "failed" }),
    release: (call) => behave("release", call, { status: "released" }, { status: "failed" }),
  };
}

const states = (r) => Object.fromEntries(r.partners.map((p) => [p.id, p.state]));
const count = (p, action) => p.calls.filter((c) => c.action === action).length;

test("all held then all confirmed", async () => {
  const clock = fakeClock();
  const ps = ["clinic", "interpreter", "ride"].map((id) => partner(id, {}, clock));
  const r = await coordinate(ps, { clock, planId: "p1" });
  assert.equal(r.outcome, "confirmed");
  assert.equal(r.booked, 3);
  assert.equal(r.stranded, 0);
  assert.deepEqual(states(r), { clinic: "confirmed", interpreter: "confirmed", ride: "confirmed" });
  for (const p of ps) assert.equal(count(p, "release"), 0);
});

test("nothing is confirmed until every partner is held", async () => {
  const clock = fakeClock();
  const order = [];
  const ps = [
    partner("clinic", {}, clock, order),
    partner("interpreter", { hold: { late: 50 } }, clock, order),
    partner("ride", {}, clock, order),
  ];
  const pending = coordinate(ps, { clock, timeoutMs: 1000 });
  await flush();
  assert.equal(order.filter((o) => o.endsWith(":confirm")).length, 0);
  await clock.advance(50);
  const r = await pending;
  assert.equal(r.outcome, "confirmed");
  assert.ok(order.indexOf("interpreter:hold") < order.indexOf("clinic:confirm"));
});

test("partner refusal releases the holds already taken", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", {}, clock), partner("interpreter", { hold: "refuse" }, clock), partner("ride", {}, clock)];
  const r = await coordinate(ps, { clock });
  assert.equal(r.outcome, "released");
  assert.equal(r.booked, 0);
  assert.equal(r.stranded, 0);
  // ride comes after the refusal, so it is never asked to hold.
  assert.deepEqual(states(r), { clinic: "released", interpreter: "refused", ride: "pending" });
  assert.equal(count(ps[2], "hold"), 0);
  for (const p of [ps[0], ps[2]]) assert.equal(count(p, "confirm"), 0);
});

test("partner silence gives up after retries and releases the others", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", {}, clock), partner("interpreter", { hold: "silent" }, clock), partner("ride", {}, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(200);
  const r = await pending;
  assert.equal(count(ps[1], "hold"), 2);
  assert.equal(r.outcome, "released");
  assert.deepEqual(states(r), { clinic: "released", interpreter: "silent", ride: "released" });
  assert.equal(r.stranded, 0);
});

test("a hold that arrives after silence is released", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", {}, clock), partner("interpreter", { hold: { late: 500 } }, clock), partner("ride", {}, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(200);
  const r = await pending;
  assert.equal(r.outcome, "released");
  await clock.advance(300);
  const s = r.snapshot();
  assert.equal(count(ps[1], "release"), 1);
  assert.equal(ps[1].calls.find((c) => c.action === "release").holdId, "interpreter-h");
  assert.equal(s.partners.find((p) => p.id === "interpreter").state, "released");
  assert.equal(s.stranded, 0);
});

test("duplicate hold, confirm and release replies change nothing", async () => {
  const clock = fakeClock();
  const ok = ["clinic", "interpreter", "ride"].map((id) => partner(id, { hold: { dup: 3 }, confirm: { dup: 2 } }, clock));
  const r = await coordinate(ok, { clock });
  assert.equal(r.outcome, "confirmed");
  assert.equal(r.booked, 3);
  for (const p of ok) assert.equal(count(p, "release"), 0);

  const interpreter = partner("interpreter", {}, clock);
  interpreter.hold = (call) => {
    interpreter.calls.push({ action: "hold", attempt: call.attempt, key: call.idempotencyKey });
    call.reply({ status: "held", holdId: "interpreter-h" });
    call.reply({ status: "held", holdId: "interpreter-h" });
    call.reply({ status: "refused" }); // cancels after being held
  };
  const ps = [
    partner("clinic", { release: { dup: 3 } }, clock),
    partner("ride", { hold: { dup: 2 }, release: { dup: 2 } }, clock),
    interpreter,
  ];
  const r2 = await coordinate(ps, { clock });
  assert.equal(r2.outcome, "released");
  assert.equal(count(ps[0], "release"), 1);
  assert.equal(count(ps[1], "release"), 1);
  assert.equal(count(ps[2], "release"), 0); // cancelled its own hold
  assert.equal(r2.stranded, 0);
});

test("a second, different hold id for one partner is released", async () => {
  const clock = fakeClock();
  const clinic = partner("clinic", {}, clock);
  let n = 0;
  clinic.hold = (call) => {
    call.reply({ status: "held", holdId: "c1" });
    if (n++ === 0) clock.setTimeout(() => call.reply({ status: "held", holdId: "c2" }), 10);
  };
  const ps = [clinic, partner("interpreter", { hold: { late: 30 } }, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 1000 });
  await clock.advance(30);
  const r = await pending;
  assert.equal(r.outcome, "confirmed");
  // c2 arrived while the interpreter was still holding; it is released, c1 is not.
  const releases = clinic.calls.filter((c) => c.action === "release");
  assert.deepEqual(releases.map((c) => c.holdId), ["c2"]);
  assert.equal(states(r).clinic, "confirmed");
});

test("a hold that expires before all are held aborts and releases", async () => {
  const clock = fakeClock();
  const ps = [
    partner("clinic", { expiresAt: 40 }, clock),
    partner("interpreter", { hold: { late: 80 } }, clock),
    partner("ride", {}, clock),
  ];
  const pending = coordinate(ps, { clock, timeoutMs: 1000 });
  await clock.advance(80);
  const r = await pending;
  assert.equal(r.outcome, "released");
  assert.equal(states(r).clinic, "expired");
  assert.equal(count(ps[0], "release"), 0);
  assert.equal(states(r).ride, "released");
  assert.equal(states(r).interpreter, "released");
  for (const p of ps) assert.equal(count(p, "confirm"), 0);
});

test("retry succeeds after a silent first hold attempt, with the same idempotency key", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", { hold: { after: 1 } }, clock), partner("ride", {}, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(100);
  const r = await pending;
  assert.equal(r.outcome, "confirmed");
  const holds = ps[0].calls.filter((c) => c.action === "hold");
  assert.equal(holds.length, 2);
  assert.equal(holds[0].key, holds[1].key);
});

test("a thrown hold error is retried", async () => {
  const clock = fakeClock();
  const clinic = partner("clinic", {}, clock);
  let tries = 0;
  clinic.hold = (call) => {
    tries += 1;
    if (tries === 1) throw new Error("temporary");
    call.reply({ status: "held", holdId: "c1" });
  };
  const pending = coordinate([clinic, partner("ride", {}, clock)], { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(100);
  const r = await pending;
  assert.equal(tries, 2);
  assert.equal(r.outcome, "confirmed");
});

test("a later confirm that clearly fails releases that partner and those not yet asked", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", {}, clock), partner("interpreter", { confirm: "fail" }, clock), partner("ride", {}, clock)];
  const r = await coordinate(ps, { clock });
  assert.equal(r.outcome, "unknown");
  assert.deepEqual(states(r), { clinic: "confirmed", interpreter: "released", ride: "released" });
  assert.deepEqual(r.bookedIds, ["clinic"]);
  assert.equal(r.stranded, 0);
  assert.equal(count(ps[2], "confirm"), 0);
});

test("confirm silence after retries ends unknown", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", {}, clock), partner("ride", { confirm: "silent" }, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(200);
  const r = await pending;
  assert.equal(count(ps[1], "confirm"), 2);
  assert.equal(r.outcome, "unknown");
  assert.equal(states(r).ride, "unknown");
});

test("a late confirm success after the timeout resolves the unknown", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", {}, clock), partner("ride", { confirm: { late: 500 } }, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(200);
  const r = await pending;
  assert.equal(r.outcome, "unknown");
  await clock.advance(300);
  const s = r.snapshot();
  assert.equal(s.outcome, "confirmed");
  assert.equal(s.booked, 2);
});

test("a release that is never answered leaves the plan unknown", async () => {
  const clock = fakeClock();
  const ps = [partner("clinic", { release: "silent" }, clock), partner("interpreter", { hold: "refuse" }, clock)];
  const pending = coordinate(ps, { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(200);
  const r = await pending;
  assert.equal(r.outcome, "unknown");
  assert.equal(states(r).clinic, "unknown");
  assert.equal(r.stranded, 1);
});

test("rejects an empty partner list and duplicate ids", () => {
  assert.throws(() => coordinate([]), TypeError);
  assert.throws(() => coordinate([{ id: "a" }, { id: "a" }]), TypeError);
});

test("partners that answer by returning a promise work", async () => {
  const mk = (id) => ({
    id,
    hold: async () => ({ status: "held", holdId: id + "-h" }),
    confirm: async () => ({ status: "confirmed" }),
    release: async () => ({ status: "released" }),
  });
  const r = await coordinate([mk("clinic"), mk("ride")]);
  assert.equal(r.outcome, "confirmed");
  assert.equal(r.booked, 2);
});

test("a late hold from an earlier attempt is not released while its retry holds it", async () => {
  const clock = fakeClock();
  const clinic = partner("clinic", {}, clock);
  clinic.hold = (call) => {
    clinic.calls.push({ action: "hold", attempt: call.attempt, key: call.idempotencyKey });
    // Attempt 1 answers late, after attempt 2 has answered with the same hold id.
    if (call.attempt === 1) clock.setTimeout(() => call.reply({ status: "held", holdId: "c1" }), 150);
    else call.reply({ status: "held", holdId: "c1" });
  };
  const pending = coordinate([clinic, partner("ride", {}, clock)], { clock, timeoutMs: 100, retries: 1 });
  await clock.advance(100);
  const r = await pending;
  assert.equal(r.outcome, "confirmed");
  await clock.advance(100);
  assert.equal(count(clinic, "release"), 0);
  assert.equal(r.snapshot().outcome, "confirmed");
});

// ---- Review fixes ----

function custom(id, handlers = {}) {
  const p = { id, calls: [] };
  for (const action of ["hold", "confirm", "release"]) {
    p[action] = (call) => {
      p.calls.push({ action, attempt: call.attempt, key: call.idempotencyKey, holdId: call.holdId });
      const h = handlers[action];
      if (h) return h(call, p);
      if (action === "hold") call.reply({ status: "held", holdId: id + "-h" });
      if (action === "confirm") call.reply({ status: "confirmed" });
      if (action === "release") call.reply({ status: "released" });
    };
  }
  return p;
}

test("review 1: a partner that cancels after being held aborts the plan and is not booked", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic");
  const interpreter = custom("interpreter", {
    hold: (call) => {
      call.reply({ status: "held", holdId: "interpreter-h" });
      clock.setTimeout(() => call.reply({ status: "refused" }), 10);
    },
  });
  const ride = custom("ride", {
    hold: (call) => clock.setTimeout(() => call.reply({ status: "held", holdId: "ride-h" }), 30),
  });
  const pending = coordinate([clinic, interpreter, ride], { clock, timeoutMs: 40 });
  await clock.advance(200);
  const r = await pending;
  assert.equal(r.outcome, "released");
  assert.equal(r.booked, 0);
  assert.equal(r.stranded, 0);
  assert.deepEqual(states(r), { clinic: "released", interpreter: "cancelled", ride: "released" });
  for (const p of [clinic, interpreter, ride]) assert.equal(count(p, "confirm"), 0);
});

test("review 1: a cancel while waiting for approval stops the plan", async () => {
  const clock = fakeClock();
  let interpreterCall;
  const interpreter = custom("interpreter", {
    hold: (call) => {
      interpreterCall = call;
      call.reply({ status: "held", holdId: "interpreter-h" });
    },
  });
  const clinic = custom("clinic");
  let approve;
  const pending = coordinate([clinic, interpreter], {
    clock,
    beforeConfirm: () => new Promise((resolve) => (approve = resolve)),
  });
  await flush();
  interpreterCall.reply({ status: "refused" });
  approve(true);
  await flush();
  const r = await pending;
  assert.equal(r.outcome, "released");
  assert.equal(states(r).interpreter, "cancelled");
  assert.equal(states(r).clinic, "released");
  assert.equal(count(clinic, "confirm"), 0);
});

test("review 2: one partner refuses while another never answers, and the plan finishes", async () => {
  const clock = fakeClock();
  const silent = custom("silent", { hold: () => {} });
  const clinic = custom("clinic");
  const refuser = custom("refuser", { hold: (call) => call.reply({ status: "refused" }) });
  const pending = coordinate([silent, clinic, refuser], { clock, timeoutMs: 40, retries: 1 });
  await clock.advance(500);
  const r = await pending;
  assert.equal(r.outcome, "released");
  assert.equal(states(r).silent, "silent");
  assert.equal(states(r).clinic, "released");
  assert.equal(count(silent, "hold"), 1);
});

test("review 2: a hold reply that is neither held nor refused is retried, then finishes", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic");
  const odd = custom("odd", { hold: (call) => call.reply({ status: "busy" }) });
  const pending = coordinate([clinic, odd], { clock, timeoutMs: 40, retries: 1 });
  await clock.advance(500);
  const r = await pending;
  assert.equal(count(odd, "hold"), 2);
  assert.equal(r.outcome, "released");
  assert.equal(states(r).odd, "silent");
  assert.equal(states(r).clinic, "released");
});

test("review 2: a release that replies failed is retried, then ends unknown", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic", { release: (call) => call.reply({ status: "failed" }) });
  const refuser = custom("refuser", { hold: (call) => call.reply({ status: "refused" }) });
  const pending = coordinate([clinic, refuser], { clock, timeoutMs: 40, retries: 1 });
  await clock.advance(500);
  const r = await pending;
  assert.equal(count(clinic, "release"), 2);
  assert.equal(r.outcome, "unknown");
  assert.equal(states(r).clinic, "unknown");
  assert.equal(r.stranded, 1);
});

test("review 3: no new hold request after an abort", async () => {
  const clock = fakeClock();
  const slow = custom("slow", { hold: () => {} });
  const refuser = custom("refuser", { hold: (call) => call.reply({ status: "refused" }) });
  const pending = coordinate([slow, refuser], { clock, timeoutMs: 40, retries: 2 });
  await clock.advance(500);
  const r = await pending;
  assert.equal(r.outcome, "released");
  assert.equal(count(slow, "hold"), 1);
});

test("review 3: no retry hold after an earlier attempt was answered", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic", {
    hold: (call) => {
      if (call.attempt === 1) clock.setTimeout(() => call.reply({ status: "held", holdId: "clinic-h" }), 20);
    },
  });
  const ride = custom("ride");
  const pending = coordinate([clinic, ride], { clock, timeoutMs: 40, retries: 2 });
  await clock.advance(500);
  const r = await pending;
  assert.equal(r.outcome, "confirmed");
  assert.equal(count(clinic, "hold"), 1);
});

test("review 4: confirms run one at a time in confirmOrder", async () => {
  const seq = [];
  const mk = (id) =>
    custom(id, {
      confirm: (call) => {
        seq.push(id + ":start");
        setTimeout(() => {
          call.reply({ status: "confirmed" });
          seq.push(id + ":replied");
        }, 5);
      },
    });
  const events = [];
  const r = await coordinate([mk("clinic"), mk("interpreter"), mk("ride")], {
    confirmOrder: ["interpreter", "clinic", "ride"],
    onEvent: (e) => {
      if (e.event === "confirm_sent" || e.event === "confirmed") events.push(e.partner + ":" + e.event);
    },
  });
  assert.equal(r.outcome, "confirmed");
  assert.deepEqual(events, [
    "interpreter:confirm_sent", "interpreter:confirmed",
    "clinic:confirm_sent", "clinic:confirmed",
    "ride:confirm_sent", "ride:confirmed",
  ]);

});

test("review 4: the first confirm clearly failing releases everything", async () => {
  const clock = fakeClock();
  const ps = [custom("clinic", { confirm: (c) => c.reply({ status: "failed" }) }), custom("interpreter"), custom("ride")];
  const r = await coordinate(ps, { clock });
  assert.equal(r.outcome, "released");
  assert.equal(r.booked, 0);
  assert.deepEqual(states(r), { clinic: "released", interpreter: "released", ride: "released" });
  assert.equal(count(ps[1], "confirm"), 0);
});

test("review 4: an unanswered confirm stops confirming and reports booked and unknown", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic");
  const interpreter = custom("interpreter", { confirm: () => {} });
  const ride = custom("ride");
  const pending = coordinate([clinic, interpreter, ride], { clock, timeoutMs: 40, retries: 1 });
  await clock.advance(500);
  const r = await pending;
  assert.equal(r.outcome, "unknown");
  assert.deepEqual(r.bookedIds, ["clinic"]);
  assert.deepEqual(r.unknownIds, ["interpreter"]);
  assert.equal(states(r).ride, "released");
  assert.equal(count(ride, "confirm"), 0);
});

test("review 5: beforeConfirm decline releases all holds and confirms nothing", async () => {
  const clock = fakeClock();
  const ps = [custom("clinic"), custom("ride")];
  let seen;
  const r = await coordinate(ps, {
    clock,
    beforeConfirm: async (plan) => {
      seen = plan;
      return false;
    },
  });
  assert.equal(r.outcome, "declined");
  assert.deepEqual(states(r), { clinic: "released", ride: "released" });
  assert.ok(seen.partners.every((p) => p.state === "held"));
  for (const p of ps) assert.equal(count(p, "confirm"), 0);
});

test("review 5: a hold that expires while waiting for approval is not confirmed", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic", { hold: (c) => c.reply({ status: "held", holdId: "c", expiresAt: 50 }) });
  const ride = custom("ride");
  let approve;
  const pending = coordinate([clinic, ride], { clock, beforeConfirm: () => new Promise((res) => (approve = res)) });
  await flush();
  await clock.advance(60);
  approve(true);
  await flush();
  const r = await pending;
  assert.equal(r.outcome, "released");
  assert.equal(states(r).clinic, "expired");
  assert.equal(count(clinic, "confirm"), 0);
  assert.equal(count(ride, "confirm"), 0);
});

test("review 5: a hold inside the expiry margin is not confirmed", async () => {
  const clock = fakeClock();
  const clinic = custom("clinic", { hold: (c) => c.reply({ status: "held", holdId: "c", expiresAt: 30 }) });
  const ride = custom("ride");
  const r = await coordinate([clinic, ride], { clock, expiryMarginMs: 50 });
  assert.equal(r.outcome, "released");
  assert.equal(count(clinic, "confirm"), 0);
});

test("review 6: onEvent receives live partner state changes", async () => {
  const clock = fakeClock();
  const events = [];
  const interpreter = custom("interpreter", {
    hold: (call) => {
      call.reply({ status: "held", holdId: "interpreter-h" });
      clock.setTimeout(() => call.reply({ status: "refused" }), 10);
    },
  });
  const ride = custom("ride", {
    hold: (call) => clock.setTimeout(() => call.reply({ status: "held", holdId: "ride-h" }), 20),
  });
  const pending = coordinate([custom("clinic"), interpreter, ride], {
    clock,
    timeoutMs: 40,
    onEvent: (e) => events.push(e),
  });
  await clock.advance(200);
  await pending;
  const seen = events.filter((e) => e.partner).map((e) => e.partner + ":" + e.state);
  assert.ok(seen.includes("clinic:held"));
  assert.ok(seen.includes("interpreter:cancelled"));
  assert.ok(seen.includes("clinic:released"));
  assert.ok(seen.includes("ride:released"));
});

test("only a clear yes approves: a dismissed prompt books nothing", async () => {
  for (const answer of [undefined, null, "no", 0]) {
    const clock = fakeClock();
    const ps = [custom("clinic"), custom("ride")];
    const pending = coordinate(ps, { clock, timeoutMs: 40, beforeConfirm: async () => answer });
    await clock.advance(200);
    const r = await pending;
    assert.equal(r.outcome, "declined", String(answer));
    for (const p of ps) assert.equal(count(p, "confirm"), 0);
  }
});

// The ride cancels while the clinic's confirm is on its way. This clinic answers "released"
// to any release, so only leaving it alone gives an honest result.
async function cancelDuringConfirm(confirmClinic) {
  const clock = fakeClock();
  const clinic = custom("clinic", { confirm: (call) => confirmClinic(call, clock) });
  const interpreter = custom("interpreter");
  const ride = custom("ride", {
    hold: (call) => {
      call.reply({ status: "held", holdId: "ride-h" });
      clock.setTimeout(() => call.reply({ status: "refused" }), 10);
    },
  });
  const pending = coordinate([clinic, interpreter, ride], { clock, timeoutMs: 40, retries: 1 });
  await clock.advance(400);
  return { r: await pending, clinic, interpreter, ride };
}

test("a cancel during a confirm waits for that confirm and reports the booking", async () => {
  const { r, clinic, interpreter, ride } = await cancelDuringConfirm((call, clock) =>
    clock.setTimeout(() => call.reply({ status: "confirmed" }), 30));
  assert.equal(r.outcome, "unknown");
  assert.deepEqual(r.bookedIds, ["clinic"]);
  assert.deepEqual(states(r), { clinic: "confirmed", interpreter: "released", ride: "cancelled" });
  assert.equal(count(clinic, "release"), 0);
  assert.equal(count(interpreter, "confirm") + count(ride, "confirm"), 0);
});

test("a cancel during a confirm that then clearly fails releases that partner too", async () => {
  const { r, clinic } = await cancelDuringConfirm((call, clock) =>
    clock.setTimeout(() => call.reply({ status: "failed" }), 30));
  assert.equal(r.outcome, "released");
  assert.equal(r.booked, 0);
  assert.equal(states(r).clinic, "released");
  assert.equal(count(clinic, "release"), 1);
});

test("a cancel during an unanswered confirm does not ask again and ends unknown", async () => {
  const { r, clinic } = await cancelDuringConfirm(() => {});
  assert.equal(r.outcome, "unknown");
  assert.deepEqual(r.unknownIds, ["clinic"]);
  assert.equal(count(clinic, "confirm"), 1);
});

test("a hold that has already expired when it arrives is announced as expired", async () => {
  const clock = fakeClock();
  const events = [];
  const clinic = custom("clinic", {
    hold: (call) => clock.setTimeout(() => call.reply({ status: "held", holdId: "c", expiresAt: 5 }), 10),
  });
  const pending = coordinate([clinic, custom("ride")], { clock, onEvent: (e) => events.push(e) });
  await clock.advance(20);
  const r = await pending;
  assert.equal(states(r).clinic, "expired");
  const last = events.filter((e) => e.partner === "clinic").at(-1);
  assert.deepEqual([last.event, last.state], ["expired", "expired"]);
});

test("the held event says when the hold ends, if the partner said so", async () => {
  const clock = fakeClock();
  const events = [];
  const clinic = custom("clinic", { hold: (c) => c.reply({ status: "held", holdId: "c", expiresAt: 5000 }) });
  const ride = custom("ride", { hold: (c) => c.reply({ status: "held", holdId: "r" }) });
  await coordinate([clinic, ride], { clock, onEvent: (e) => events.push(e) });
  const held = events.filter((e) => e.event === "held");
  assert.equal(held[0].expiresAt, 5000);
  assert.equal("expiresAt" in held[1], false);
});

for (const expiresAt of ["soon", NaN, Infinity, {}, 1e15]) {
  test(`an expiry of ${JSON.stringify(expiresAt)} (${typeof expiresAt}) never makes the timer spin`, async () => {
    const clock = fakeClock();
    const delays = [];
    const counting = { ...clock, setTimeout: (fn, ms) => (delays.push(ms), clock.setTimeout(fn, ms)) };
    const clinic = custom("clinic", { hold: (c) => c.reply({ status: "held", holdId: "c", expiresAt }) });
    let approve;
    const pending = coordinate([clinic, custom("ride")], {
      clock: counting,
      beforeConfirm: () => new Promise((resolve) => (approve = resolve)),
    });
    await flush();
    const longestTimer = 2 ** 31 - 1; // a longer browser timer fires at once
    assert.ok(delays.every((ms) => ms > 0 && ms <= longestTimer), `delays ${delays}`);
    approve(true);
    assert.equal((await pending).outcome, "confirmed");
  });
}

test("a plan that has ended leaves no timer running, so a script that uses it can exit", async () => {
  const lasting = { expiresAt: 300000 };
  const ways = {
    confirmed: [lasting],
    declined: [lasting, async () => false],
    released: [{ ...lasting, hold: "refuse" }],
  };
  for (const [outcome, [script, beforeConfirm]] of Object.entries(ways)) {
    const clock = fakeClock();
    const result = await coordinate([partner("clinic", lasting, clock), partner("interpreter", script, clock)], { clock, beforeConfirm });
    assert.equal(result.outcome, outcome);
    assert.equal(clock.timers(), 0, outcome);
  }
});
