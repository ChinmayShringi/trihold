// Page data for the planner's assistant. Synthetic. Read only: the assistant never
// holds, confirms or releases. The plan itself runs from the Plan button.
// The card shows a later time after a partner dropped out and a new time was found.
const plannedSlot = (partner) => document.querySelector(`booking-card[partner="${partner.id}"]`)?.getAttribute("slot") ?? partner.slot;

export const Page = {
  async getState() {
    const response = await fetch(new URL("./partners.json", import.meta.url), { cache: "no-store" });
    const list = await response.json();
    const result = document.getElementById("result");
    return {
      synthetic: true,
      partners: list.partners.map((p) => ({ id: p.id, name: p.name, purpose: p.purpose, firstAskedSlot: p.slot, plannedSlot: plannedSlot(p) })),
      confirmOrder: list.confirmOrder,
      lastResult: result ? result.textContent : "",
      note: "Mock data. The assistant cannot contact partners. The visitor uses the Plan button, and approves before any partner is contacted, before a later time is looked for, and again before the first confirm.",
    };
  },
};
