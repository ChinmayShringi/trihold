// Page data for this synthetic partner's assistant. Read only.
import { SLOTS } from "./slots.js";

export const Page = {
  getState() {
    const partner = document.body.dataset.partner;
    const holds = window.__partner ? window.__partner.snapshot() : [];
    return {
      synthetic: true,
      partner,
      slots: SLOTS,
      holds,
      note: "Mock data. Holds expire by themselves. A confirmed booking is never released.",
    };
  },
};
