// Synthetic partner actions for the first-test window spike. Data is mock.
// hold, confirm and release are writes, so the reference bridge runs them only in this
// site's own top-level window (action-transport.js, serveActionBridge).
const PARTNER = "interpreter";
const store = new Map();

function writeAction(name, effect, run) {
  return {
    name,
    description: `Synthetic ${name} at the ${PARTNER} partner. Mock data only.`,
    effect,
    availability: "bridge",
    callerOrigins: [location.origin],
    confirmsInWindow: true,
    inputSchema: { type: "object", properties: { slot: { type: "string" } }, required: ["slot"] },
    execute: async ({ slot }) => run(slot),
  };
}

export function registerActions(actions) {
  actions.register(writeAction("hold", "write", (slot) => {
    const id = `${PARTNER}-hold-${store.size + 1}`;
    store.set(id, { slot, state: "held" });
    return { ok: true, holdId: id, state: "held" };
  }));
  actions.register(writeAction("confirm", "irreversible", (slot) => {
    for (const [id, h] of store) if (h.slot === slot && h.state === "held") { h.state = "confirmed"; return { ok: true, holdId: id, state: "confirmed" }; }
    return { ok: false, reason: "no hold for this slot" };
  }));
  actions.register(writeAction("release", "write", (slot) => {
    for (const h of store.values()) if (h.slot === slot && h.state === "held") h.state = "released";
    return { ok: true, state: "released" };
  }));
}
