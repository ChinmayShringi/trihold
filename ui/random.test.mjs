import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANS, runPlan } from "../coordinator/random-plans.mjs";
import { applyEvent, counts, initialModel } from "./model.mjs";

test(`after ${PLANS} random plans the cards and the counter match the coordinator`, async () => {
  for (let seed = 1; seed <= PLANS; seed++) {
    let model = initialModel();
    const { result } = await runPlan(seed, (event) => (model = applyEvent(model, event)));
    const final = result.snapshot();
    const cards = Object.entries(model.partners).map(([id, { state }]) => ({ id, state }));
    assert.deepEqual(cards, final.partners.map(({ id, state }) => ({ id, state })), `seed ${seed}`);
    assert.deepEqual(counts(model), { booked: final.booked, held: 0, stranded: final.stranded }, `seed ${seed}`);
  }
});
