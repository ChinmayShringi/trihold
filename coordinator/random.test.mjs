import { test } from "node:test";
import assert from "node:assert/strict";
import { IDS, PLANS, TIMEOUT_MS, runPlan } from "./random-plans.mjs";

// The report must match what the partners really did.
test(`${PLANS} random plans finish and report exactly what the partners booked`, async () => {
  const outcomes = {};
  for (let seed = 1; seed <= PLANS; seed++) {
    const { result, booked, longestTimer } = await runPlan(seed);
    const where = `seed ${seed}`;
    assert.ok(result, `${where} never finished`);
    // Only a message still on its way may keep a timer after the end.
    assert.ok(longestTimer <= TIMEOUT_MS, `${where} left a timer of ${longestTimer} ms running`);
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    if (result.outcome === "confirmed") assert.deepEqual(booked, IDS, where);
    if (result.outcome === "released") assert.deepEqual(booked, [], where);
    for (const id of result.bookedIds) assert.ok(booked.includes(id), `${where} lists ${id}, which is not booked`);
    for (const id of booked) assert.ok([...result.bookedIds, ...result.unknownIds].includes(id), `${where} misses ${id}`);
  }
  for (const outcome of ["confirmed", "released", "unknown"]) assert.ok(outcomes[outcome] > 100, `too few ${outcome}`);
});
