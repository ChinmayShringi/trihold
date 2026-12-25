// Planner side of the window spike. It uses the organizers' reference runtime unchanged:
// registerRemoteActions discovers each partner's bridge actions, and each write opens the
// partner's own window through ActionBridgeClient.connect(true).
import { ActionRegistry } from "/runtime/actions.js";
import { registerRemoteActions } from "/runtime/action-transport.js";

const PARTNERS = ["clinic", "interpreter", "ride"];
const registry = new ActionRegistry();
const log = (line) => { document.getElementById("log").textContent += line + "\n"; };

async function loadPartners() {
  for (const p of PARTNERS) {
    const base = `${location.origin}/${p}`;
    const manifest = await (await fetch(`${base}/agent-manifest.json`)).json();
    const scope = { base, network: manifest.networks[0].name };
    await registerRemoteActions(registry, scope, manifest);
  }
  log("partners loaded: " + [...registry.entries.values()].map((e) => e.name + "@" + e.base).join(", "));
}

async function call(partner, name, slot) {
  const entry = [...registry.entries.values()].find((e) => e.base === `${location.origin}/${partner}` && e.name === name);
  if (!entry) throw new Error(`no ${name} at ${partner}`);
  const started = Date.now();
  try {
    const value = await entry.execute({ slot }, { requestId: crypto.randomUUID() });
    log(`${partner} ${name}: ok ${JSON.stringify(value)} (${Date.now() - started} ms)`);
    return { partner, name, ok: true, value };
  } catch (error) {
    log(`${partner} ${name}: error ${error.message} (${Date.now() - started} ms)`);
    return { partner, name, ok: false, error: error.message };
  }
}

// mode "serial": one call at a time. mode "parallel": the three holds together, then the
// three confirms together, as an all-or-none coordinator would try to hold all at once.
async function runSequence(mode) {
  const results = [];
  const steps = [];
  for (const name of ["hold", "confirm"]) for (const p of PARTNERS) steps.push([p, name]);
  if (mode === "parallel") {
    for (const name of ["hold", "confirm"]) {
      results.push(...await Promise.all(PARTNERS.map((p) => call(p, name, "slot-1"))));
    }
  } else {
    for (const [p, name] of steps) results.push(await call(p, name, "slot-1"));
  }
  window.__spikeDone = results;
  log("sequence done");
  return results;
}

window.__spike = { ready: loadPartners().then(() => true, (e) => { log("load error " + e.message); return false; }), runSequence, call };
