// The smallest use of the coordinator: two partners that answer from memory.
// Run it with: node coordinator/example.mjs
// In a real page, hold, confirm and release would each send a message to another site.
import { coordinate } from "./index.mjs";

const partner = (id, { cancels = false } = {}) => ({
  id,
  hold: async (call) => {
    if (cancels) setTimeout(() => call.reply({ status: "refused" }), 20); // held first, cancels a moment later
    return { status: "held", holdId: id + "-1", expiresAt: Date.now() + 300000 };
  },
  confirm: async () => ({ status: "confirmed" }),
  release: async () => ({ status: "released" }),
});

const visitorSaysYes = async () => {
  await new Promise((resolve) => setTimeout(resolve, 50)); // time to read the card
  return true;
};

const all = await coordinate([partner("clinic"), partner("interpreter")], {
  confirmOrder: ["interpreter", "clinic"], // hardest to replace first
  beforeConfirm: visitorSaysYes, // nothing is booked before this returns true
});
console.log(all.outcome + ": " + all.booked + " booked, " + all.stranded + " stranded");

const dropped = await coordinate([partner("clinic"), partner("interpreter", { cancels: true })], {
  confirmOrder: ["interpreter", "clinic"],
  beforeConfirm: visitorSaysYes,
});
console.log(dropped.outcome + ": " + dropped.booked + " booked, " + dropped.stranded + " stranded");
