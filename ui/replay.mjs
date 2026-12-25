// Page controller: replays a recorded scenario through the cards and the counter, and
// offers a live mode where coordinator events can be pushed in with
// window.bookingBoard.applyEvent(event).
import "./components.mjs";
import { scenarios } from "./sample-events.mjs";
import { PARTNERS, initialModel, applyEvent, statusText } from "./model.mjs";

const SPEED = 2; // replay milliseconds per plan millisecond
const GAP_MS = 2500; // pause between the two plans of the demo, in replay milliseconds
const TAIL_MS = 1500;
const LEAD_MS = 1200;
const COUNTDOWN_MS = 250; // how often a live countdown is redrawn

const $ = (s) => document.querySelector(s);
const cards = new Map(PARTNERS.map((p) => [p.id, document.querySelector('booking-card[partner="' + p.id + '"]')]));
const counter = document.querySelector("booking-counter");

// Flatten a scenario into replay steps on one replay timeline.
function timeline(scenario) {
  const steps = [];
  let offset = 0;
  scenario.plans.forEach((plan, planIndex) => {
    if (planIndex > 0) {
      steps.push({ t: offset, planIndex, reset: true });
      offset += GAP_MS;
    }
    for (const event of plan.events) steps.push({ t: offset + event.at * SPEED, planIndex, event });
    const last = plan.events.length ? plan.events[plan.events.length - 1].at : 0;
    offset += last * SPEED + TAIL_MS;
  });
  // Open on the free cards: the first events are at plan time 0, so shift everything
  // later and begin with a short lead-in.
  for (const step of steps) step.t += LEAD_MS;
  return { steps, duration: offset + LEAD_MS };
}

const board = {
  scenario: null,
  steps: [],
  duration: 0,
  t: 0,
  playing: false,
  applied: 0,
  planIndex: 0,
  model: initialModel(),
  live: false,
  liveNow: null, // plan time of the latest live event
  liveSince: 0, // when that event arrived, on the page's own clock
  activeIds: PARTNERS.map((p) => p.id), // services in the current plan; start(ids) sets this

  load(id) {
    const scenario = scenarios.find((s) => s.id === id) ?? scenarios[0];
    this.pause();
    this.live = false;
    this.scenario = scenario;
    Object.assign(this, timeline(scenario));
    this.seek(0);
  },

  // Rebuild the model from the start up to time t, so seeking backwards works. limit
  // caps how many events are applied, for ?events=<n>.
  seek(t, limit = Infinity) {
    this.t = Math.max(0, Math.min(this.duration, t));
    this.model = initialModel();
    this.planIndex = 0;
    this.applied = 0;
    let events = 0;
    for (const step of this.steps) {
      if (step.t > this.t) break;
      if (step.event && events >= limit) break;
      if (step.event) events += 1;
      if (step.reset) {
        this.model = initialModel();
        this.planIndex = step.planIndex;
      } else {
        this.model = applyEvent(this.model, step.event);
      }
      this.applied += 1;
    }
    this.draw();
  },

  step() {
    this.pause();
    const next = this.steps.find((s) => s.t > this.t);
    this.seek(next ? next.t : this.duration);
  },

  play() {
    if (this.live) return;
    if (this.t >= this.duration) this.seek(0);
    this.playing = true;
    let last = performance.now();
    const tick = (now) => {
      if (!this.playing) return;
      this.seek(this.t + (now - last));
      last = now;
      if (this.t >= this.duration) {
        this.pause();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    this.draw();
  },

  pause() {
    this.playing = false;
    if (this.scenario) this.draw();
  },

  // Start a plan with the given service ids (1, 2 or 3). Omitted ids means all three.
  // Resets the board, marks cards the plan leaves out with not-needed, and sets
  // data-count on .cards so the grid can match the number of visible cards.
  start(ids) {
    const all = PARTNERS.map((p) => p.id);
    let active = all.slice();
    if (Array.isArray(ids)) {
      const picked = [];
      for (const id of ids) {
        if (all.includes(id) && !picked.includes(id)) picked.push(id);
      }
      if (picked.length > 0) active = picked;
    }
    this.pause();
    this.live = true;
    this.activeIds = active;
    this.model = initialModel(active);
    this.liveNow = null;
    this.liveSince = 0;
    const grid = document.querySelector(".cards");
    if (grid) grid.setAttribute("data-count", String(active.length));
    for (const p of PARTNERS) {
      const card = cards.get(p.id);
      if (!card) continue;
      if (active.includes(p.id)) card.removeAttribute("not-needed");
      else card.setAttribute("not-needed", "");
    }
    this.draw();
    return active.slice();
  },

  // Live mode: forget the replay and apply coordinator events as they arrive.
  applyEvent(event) {
    if (!this.live) {
      this.pause();
      this.live = true;
      this.model = initialModel(this.activeIds);
    }
    if (event && event.partner && event.state === "pending" && this.model.partners[event.partner]?.state !== "pending") {
      this.model = initialModel(this.activeIds);
    }
    this.model = applyEvent(this.model, event);
    if (typeof event?.at === "number") {
      this.liveNow = event.at;
      this.liveSince = performance.now();
    }
    this.draw();
  },

  // The model the counter reads: active services only, and never a card marked not-needed.
  shownModel() {
    const partners = {};
    for (const [id, partner] of Object.entries(this.model.partners)) {
      if (!this.activeIds.includes(id)) continue;
      const card = cards.get(id);
      if (card && card.hasAttribute("not-needed")) continue;
      partners[id] = partner;
    }
    return { ...this.model, partners };
  },

  planNow() {
    if (this.live) return this.liveNow === null ? null : this.liveNow + performance.now() - this.liveSince;
    // Replay time back to plan time within the current plan.
    let start = LEAD_MS;
    for (const step of this.steps) {
      if (step.t > this.t) break;
      if (step.reset) start = step.t + GAP_MS;
    }
    return (this.t - start) / SPEED;
  },

  draw() {
    const plan = this.live ? null : this.scenario.plans[this.planIndex];
    const now = this.planNow();
    for (const p of PARTNERS) {
      const card = cards.get(p.id);
      if (!card) continue;
      const partner = this.model.partners[p.id] ?? { state: "pending", heldAt: null, expiresAt: null };
      if (hasReplay && plan?.slots?.[p.id]) card.setAttribute("slot", plan.slots[p.id]);
      // From the second plan on, the replay shows the time of the plan before it as the
      // previous time. In live mode the page that sends events sets previous-slot itself.
      if (hasReplay) {
        const earlier = this.planIndex > 0 ? this.scenario.plans[this.planIndex - 1]?.slots?.[p.id] : null;
        if (earlier) card.setAttribute("previous-slot", earlier);
        else card.removeAttribute("previous-slot");
      }
      card.update(partner, now);
    }
    const shown = this.shownModel();
    counter.update(shown, statusText(shown));
    $("#plan-label").textContent = this.live ? "Live events" : plan.label;
    $("#progress").textContent = this.live
      ? "Live"
      : "Event " + this.steps.slice(0, this.applied).filter((s) => s.event).length + " of " +
        this.steps.filter((s) => s.event).length;
    const play = $("#play");
    play.textContent = this.playing ? "Pause" : this.t >= this.duration ? "Replay" : "Play";
    play.setAttribute("aria-pressed", String(this.playing));
    document.body.dataset.done = String(!this.live && this.t >= this.duration);
  },
};

window.bookingBoard = board;
setInterval(() => board.live && board.draw(), COUNTDOWN_MS);

$("#play").addEventListener("click", () => (board.playing ? board.pause() : board.play()));
$("#step").addEventListener("click", () => board.step());
$("#restart").addEventListener("click", () => {
  board.pause();
  board.seek(0);
});
$("#scenario").addEventListener("change", (e) => board.load(e.target.value));

// A page that hides the replay buttons, such as the planner, shows live events only. There
// neither a key nor the address may show sample bookings.
const hasReplay = !$("#play").closest("[hidden]");

// Keyboard: Space or K plays and pauses, Right arrow or N steps, R restarts, unless a
// form control that uses those keys has focus.
window.addEventListener("keydown", (e) => {
  if (!hasReplay || e.altKey || e.ctrlKey || e.metaKey) return;
  const tag = document.activeElement?.tagName;
  if (["SELECT", "INPUT", "TEXTAREA"].includes(tag)) return;
  const key = e.key.toLowerCase();
  if ((e.key === " " || key === "k") && tag !== "BUTTON") {
    e.preventDefault();
    board.playing ? board.pause() : board.play();
  } else if (e.key === "ArrowRight" || key === "n") {
    e.preventDefault();
    board.step();
  } else if (key === "r") {
    board.pause();
    board.seek(0);
  }
});

const select = document.getElementById("scenario");
for (const s of scenarios) {
  const o = document.createElement("option");
  o.value = s.id;
  o.textContent = s.title;
  select.append(o);
}

const params = new URLSearchParams(hasReplay ? location.search : "");
const initial = params.get("scenario") ?? "demo";
board.load(initial);
if (scenarios.some((s) => s.id === initial)) select.value = initial;
// For screenshots and review: ?at=<replay ms> jumps to a moment, ?events=<n> applies the
// first n events of the scenario.
if (params.has("at")) board.seek(Number(params.get("at")));
if (params.has("events")) {
  const n = Number(params.get("events"));
  let seen = 0;
  let target = 0;
  for (const step of board.steps) {
    if (!step.event) continue;
    seen += 1;
    if (seen === n) {
      target = step.t;
      break;
    }
  }
  board.seek(n === 0 ? 0 : target, n);
}
document.body.dataset.ready = "true";
