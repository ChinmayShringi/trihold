// Page data for this synthetic partner's assistant. Read only.
const SLOTS = {
  clinic: ["2027-01-12 10:00", "2027-01-12 14:00", "2027-01-13 10:00"],
  interpreter: ["2027-01-12 10:00", "2027-01-12 14:00", "2027-01-13 10:00"],
  ride: ["2027-01-12 09:30", "2027-01-12 13:30", "2027-01-13 09:30"],
};

export const Page = {
  getState() {
    const partner = document.body.dataset.partner;
    const holds = window.__partner ? window.__partner.snapshot() : [];
    return {
      synthetic: true,
      partner,
      slots: SLOTS[partner] || [],
      holds,
      note: "Mock data. Holds expire by themselves. A confirmed booking is never released.",
    };
  },
};
