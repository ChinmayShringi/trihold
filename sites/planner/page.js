// Page data for the planner's assistant. Synthetic. Read only: the assistant never
// holds, confirms or releases. The plan itself runs from the Plan button.
export const Page = {
  async getState() {
    const response = await fetch(new URL("./partners.json", import.meta.url), { cache: "no-store" });
    const list = await response.json();
    const result = document.getElementById("result");
    return {
      synthetic: true,
      partners: list.partners.map((p) => ({ id: p.id, name: p.name, purpose: p.purpose, slot: p.slot })),
      confirmOrder: list.confirmOrder,
      lastResult: result ? result.textContent : "",
      note: "Mock data. The assistant cannot contact partners. The visitor uses the Plan button, and approves before any partner is contacted and again before the first confirm.",
    };
  },
};
