// Plain web components for the booking cards and the counter. They draw whatever model
// ui/model.mjs produces from coordinator events. Each state has its own mark (shape and
// symbol), border style and text label, so colour is never the only signal.
import { lookOf, labelOf, noteOf, remainingMs, formatCountdown, counts } from "./model.mjs";

const MARKS = {
  free: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.5"/>',
  held: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>',
  confirmed: '<rect x="3" y="3" width="18" height="18" rx="3" fill="currentColor"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#fffdf7" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  released: '<path d="M12 3l9 9-9 9-9-9z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M15 12H9m0 0l2.5-2.5M9 12l2.5 2.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  unknown: '<path d="M12 2.5l10.5 18.5H1.5z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M12 9v5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.4" fill="currentColor"/>',
};

const cardStyle = `
  :host { display: block; }
  .ticket {
    position: relative;
    display: grid;
    box-sizing: border-box;
    height: 100%;
    grid-template-columns: 76px 1fr;
    min-height: 150px;
    background: var(--paper, #fffdf7);
    color: var(--ink, #1d1b17);
    border: 2px solid var(--ink, #1d1b17);
    border-radius: 8px;
    overflow: hidden;
    transition: background-color 200ms ease;
  }
  .stub {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border-right: 1px solid var(--line, #e4e4e7);
    background: var(--stub, #efe9da);
    font: 600 11px/1 var(--mono, ui-monospace, monospace);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    text-align: center;
    padding: 0 3px;
  }
  .stub svg { width: 30px; height: 30px; }
  .body { padding: 12px 14px 14px 16px; display: flex; flex-direction: column; gap: 4px; }
  .kind { margin: 0; font: 600 12px/1.2 var(--mono, ui-monospace, monospace); letter-spacing: 0.1em; text-transform: uppercase; }
  .kind-text { opacity: 0.75; }
  h3 { margin: 0; font: 600 20px/1.15 var(--serif, Inter, system-ui, sans-serif); letter-spacing: -0.01em; }
  .slot { margin: 0; font: 500 15px/1.3 var(--sans, system-ui, sans-serif); }
  .state {
    margin-top: auto;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    padding-top: 8px;
  }
  .label { font: 700 18px/1.1 var(--sans, system-ui, sans-serif); }
  .count { font: 700 18px/1.1 var(--mono, ui-monospace, monospace); font-variant-numeric: tabular-nums; }
  .note { margin: 0; font: 400 13px/1.35 var(--sans, system-ui, sans-serif); }
  .bar { position: absolute; left: 76px; right: 0; bottom: 0; height: 6px; }
  .bar > i { display: block; height: 100%; width: 0; background: currentColor; opacity: 0.55; }

  .ticket[data-look="held"] { border-style: dashed; border-width: 3px; background: var(--held-bg, #fbeecb); }
  .ticket[data-look="held"] .stub { background: var(--held-stub, #f3dfa6); }
  .ticket[data-look="confirmed"] { border-style: double; border-width: 5px; background: var(--ok-bg, #dcefe0); }
  .ticket[data-look="confirmed"] .stub { background: var(--ok-stub, #c4e3cb); }
  .ticket[data-look="released"] { border-style: dotted; border-width: 3px; background: var(--off-bg, #eceae4); }
  .ticket[data-look="released"] .stub { background: var(--off-stub, #dcd9d0); }
  .ticket[data-look="released"] h3, .ticket[data-look="released"] .slot { text-decoration: line-through; text-decoration-thickness: 2px; }
  .ticket[data-look="unknown"] {
    border-style: ridge; border-width: 5px;
    background: repeating-linear-gradient(135deg, var(--unk-bg, #f6e3d3) 0 10px, var(--unk-bg2, #efd3bc) 10px 20px);
  }
  .ticket[data-look="unknown"] .stub { background: var(--unk-stub, #e9c3a6); }
  @media (max-width: 859px) {
    .ticket { min-height: 0; grid-template-columns: 74px 1fr; }
    .stub svg { width: 24px; height: 24px; }
    .stub { font-size: 10px; letter-spacing: 0.04em; }
    .body { padding: 8px 12px 10px 12px; gap: 2px; }
    h3 { font-size: 18px; }
    .state { padding-top: 4px; }
    .bar { left: 74px; }
  }
  @media (prefers-reduced-motion: reduce) { .ticket { transition: none; } }

  /* A changed time. The new time and its label take the place of "Slot" on the slot
     lines, and the old time sits at the right end of the kind line, so the card keeps
     its height. The old time is struck through, which marks it as old. */
  .kind.changed { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .previous {
    flex: none;
    color: var(--ink-2, #52525b);
    font-variant-numeric: tabular-nums;
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
    white-space: nowrap;
  }
  .previous del { text-decoration-thickness: 1.5px; text-decoration-color: var(--edge, #71717a); }
  .vh {
    position: absolute; width: 1px; height: 1px; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap;
  }
`;

// Spaces are ignored when comparing, so "10:00" and " 10:00 " are the same time.
const tidy = (value) => (value ?? "").trim().replace(/\s+/g, " ");

// The old and new time when previous-slot is set and names a different time, else null.
function changedTime(card) {
  if (!card.hasAttribute("previous-slot")) return null;
  const previous = tidy(card.getAttribute("previous-slot"));
  const slot = tidy(card.getAttribute("slot"));
  if (!previous || !slot || previous === slot) return null;
  return { previous, slot };
}

class BookingCard extends HTMLElement {
  static observedAttributes = ["name", "place", "slot", "kind", "previous-slot"];

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML =
      "<style>" + cardStyle + "</style>" +
      '<article class="ticket" data-look="free">' +
      '<div class="stub" aria-hidden="true"><svg viewBox="0 0 24 24"></svg><span class="stub-label"></span></div>' +
      '<div class="body"><p class="kind"><span class="kind-text"></span><span class="previous" hidden><span class="vh">Previous time </span><del></del></span></p><h3></h3><p class="slot"></p>' +
      '<div class="state"><span class="label"></span><span class="count"></span></div>' +
      '<p class="note"></p></div><div class="bar" aria-hidden="true"><i></i></div></article>' +
      '<p style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap" role="status"></p>';
    this._partner = { state: "pending", heldAt: null, expiresAt: null };
    this._now = null;
    this._lastSpoken = "";
    this._lastChange = "";
  }

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }

  // partner: { state, heldAt, expiresAt } from the model. now: current plan time.
  update(partner, now) {
    this._partner = partner;
    this._now = now;
    this.render();
  }

  render() {
    const $ = (s) => this.shadowRoot.querySelector(s);
    const state = this._partner.state;
    const look = lookOf(state);
    const label = labelOf(state);
    $(".ticket").dataset.look = look;
    $(".ticket").dataset.state = state;
    $("svg").innerHTML = MARKS[look];
    $(".stub-label").textContent = label;
    $(".kind-text").textContent = this.getAttribute("kind") ?? "";
    $("h3").textContent = this.getAttribute("name") ?? "";
    const slot = this.getAttribute("slot");
    const place = this.getAttribute("place");
    const change = changedTime(this);
    const slotEl = $(".slot");
    if (change) {
      const tag = document.createElement("span");
      tag.className = "new-label";
      tag.textContent = "New time";
      slotEl.replaceChildren(tag, [" " + change.slot, place ?? ""].filter(Boolean).join(", "));
    } else {
      slotEl.textContent = [slot ? "Slot " + slot : "", place ?? ""].filter(Boolean).join(", ");
    }
    const previous = $(".previous");
    previous.hidden = !change;
    $(".kind").classList.toggle("changed", Boolean(change));
    previous.querySelector("del").textContent = change ? change.previous : "";
    $(".label").textContent = label;
    const left = remainingMs(this._partner, this._now);
    if (look === "held" && left != null) {
      $(".count").textContent = formatCountdown(left) + " left";
      const span = this._partner.expiresAt - this._partner.heldAt;
      $(".bar > i").style.width = span > 0 ? Math.max(0, Math.min(100, (left / span) * 100)) + "%" : "0";
    } else {
      $(".count").textContent = "";
      $(".bar > i").style.width = "0";
    }
    $(".note").textContent = noteOf(state);
    // Announce label changes, and a changed time once, not every countdown tick.
    const changeKey = change ? change.slot + "\n" + change.previous : "";
    const newChange = changeKey !== "" && changeKey !== this._lastChange;
    if (label !== this._lastSpoken || newChange) {
      this._lastSpoken = label;
      $("[role=status]").textContent =
        (this.getAttribute("name") ?? "Partner") + ": " + label + (change ? ". New time " + change.slot : "");
    }
    this._lastChange = changeKey;
  }
}

const counterStyle = `
  :host { display: block; }
  .counter {
    display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px;
    padding: 14px 18px;
    border: 1px solid var(--line, #e4e4e7);
    border-radius: 8px;
    background: var(--paper, #fffdf7);
    color: var(--ink, #1d1b17);
  }
  .tally { display: flex; gap: 18px; }
  .num { display: flex; align-items: baseline; gap: 6px; }
  .num b { font: 700 34px/1 var(--mono, ui-monospace, monospace); font-variant-numeric: tabular-nums; }
  .num span { font: 600 15px/1 var(--sans, system-ui, sans-serif); }
  .held:not([hidden]) {
    font: 700 16px/1.2 var(--mono, ui-monospace, monospace);
    border: 2px dashed currentColor; border-radius: 4px; padding: 4px 8px;
  }
  .status { flex-basis: 100%; margin: 0; font: 400 15px/1.4 var(--sans, system-ui, sans-serif); }
  @media (max-width: 859px) {
    .counter { padding: 8px 12px; gap: 6px 12px; }
    .num b { font-size: 26px; }
  }
`;

class BookingCounter extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML =
      "<style>" + counterStyle + "</style>" +
      '<div class="counter"><div class="tally">' +
      '<div class="num"><b class="booked">0</b><span>booked</span></div>' +
      '<div class="num"><b class="stranded">0</b><span>stranded</span></div></div>' +
      '<span class="held" hidden></span><p class="status"></p></div>';
  }

  update(model, status) {
    const { booked, held, stranded } = counts(model);
    const $ = (s) => this.shadowRoot.querySelector(s);
    $(".booked").textContent = String(booked);
    $(".stranded").textContent = String(stranded);
    $(".held").hidden = held === 0;
    $(".held").textContent = held + " on hold";
    $(".status").textContent = status ?? "";
  }
}

customElements.define("booking-card", BookingCard);
customElements.define("booking-counter", BookingCounter);
