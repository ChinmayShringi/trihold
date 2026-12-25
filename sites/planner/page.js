// Page data and the one thing the assistant can do for the planner. Synthetic.
// The assistant never approves, holds, confirms or releases. It can write a request into
// the request box and press Plan. The same plain code reads it as when a visitor types it.
// The card shows a later time after a partner dropped out and a new time was found.
const cardOf = (partner) => document.querySelector(`booking-card[partner="${partner.id}"]`);
const plannedSlot = (partner) => cardOf(partner)?.getAttribute("slot") ?? partner.slot;
const isNeeded = (partner) => !cardOf(partner)?.hasAttribute("not-needed");

const WAIT_MS = 5000;
async function until(ready) {
  const end = Date.now() + WAIT_MS;
  while (!ready() && Date.now() < end) await new Promise((next) => setTimeout(next, 50));
  return ready();
}

export const Page = {
  async getState() {
    const response = await fetch(new URL("./partners.json", import.meta.url), { cache: "no-store" });
    const list = await response.json();
    const result = document.getElementById("result");
    return {
      synthetic: true,
      request: document.getElementById("request")?.value ?? "",
      partners: list.partners.map((p) => ({ id: p.id, name: p.name, purpose: p.purpose, inThisPlan: isNeeded(p), firstAskedSlot: p.slot, plannedSlot: plannedSlot(p) })),
      confirmOrder: list.confirmOrder,
      lastResult: result ? result.textContent : "",
      note: "Mock data. The assistant cannot contact partners. The visitor approves on the page before any partner is contacted, before a later time is looked for, and again before the first confirm.",
    };
  },

  async preparePlan({ request }) {
    const box = document.getElementById("request");
    const start = document.getElementById("start");
    const card = document.getElementById("approval");
    if (!box || !start || !card) return { ok: false, reason: "A plan can only be prepared on the planner's own page." };
    if (start.disabled) return { ok: false, reason: "A plan is already running on this page. The visitor must finish it first." };
    box.value = request;
    start.click();
    const answered = await until(() => !card.hidden || !start.disabled);
    if (!answered) return { ok: false, reason: "The page did not answer. Ask the visitor to press Plan." };
    if (card.hidden) return { ok: false, reason: document.getElementById("request-problem").textContent || document.getElementById("result").textContent };
    return {
      ok: true,
      partners: [...document.querySelectorAll("#approval-rows tr")].map((row) => {
        const [name, , purpose, slot] = [...row.children].map((cell) => cell.textContent);
        return { name, purpose, slot };
      }),
      next: "The visitor must check the card on the page and press Approve. No partner has been contacted.",
    };
  },
};
