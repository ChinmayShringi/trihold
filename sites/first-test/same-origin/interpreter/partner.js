// Synthetic interpreter partner for the same-origin window spike. Mock data only.
// Holds live in localStorage, which every page and frame on this origin shares, so a hold
// made in one frame is visible to a later confirm. Each hold expires by itself.
import { PartnerStore } from "../partner-store.js";

const store = new PartnerStore("interpreter");

function handle({ action, slot }) {
  if (action === "hold") return store.hold(slot);
  if (action === "confirm") return store.confirm(slot);
  if (action === "release") return store.release(slot);
  return { ok: false, reason: "unknown action" };
}

// Framed by the planner on the same origin: answer only same-origin messages.
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || !event.data || event.data.spike !== "request") return;
  const result = handle(event.data);
  event.source.postMessage({ spike: "response", id: event.data.id, result }, event.origin);
});
window.parent?.postMessage({ spike: "partner-ready", partner: "interpreter" }, location.origin);
