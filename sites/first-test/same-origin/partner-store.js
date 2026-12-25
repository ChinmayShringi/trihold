// Shared mock store for one synthetic partner, kept in localStorage on this origin.
const HOLD_MS = 5 * 60 * 1000;

export class PartnerStore {
  constructor(partner) { this.key = `spike-holds-${partner}`; }

  read() {
    const all = JSON.parse(localStorage.getItem(this.key) || "{}");
    const now = Date.now();
    for (const slot of Object.keys(all)) if (all[slot].state === "held" && all[slot].expires <= now) all[slot].state = "expired";
    return all;
  }

  write(all) { localStorage.setItem(this.key, JSON.stringify(all)); }

  hold(slot) {
    const all = this.read();
    all[slot] = { state: "held", expires: Date.now() + HOLD_MS };
    this.write(all);
    return { ok: true, state: "held" };
  }

  confirm(slot) {
    const all = this.read();
    if (all[slot]?.state !== "held") return { ok: false, state: all[slot]?.state || "none" };
    all[slot].state = "confirmed";
    this.write(all);
    return { ok: true, state: "confirmed" };
  }

  release(slot) {
    const all = this.read();
    if (all[slot]?.state === "held") { all[slot].state = "released"; this.write(all); }
    return { ok: true, state: all[slot]?.state || "none" };
  }
}
