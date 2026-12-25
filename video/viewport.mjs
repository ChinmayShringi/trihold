// What the recording may not show. visibleTexts and watchViewport run inside the page, so they use
// nothing from outside themselves: record.mjs and the tests send their source over the DevTools protocol.

export const BADGE = "API key required";
export const LOOPBACK = "127.0.0.1";

// One line per hit the recording may not show, naming `label`, the text and the element. The badge
// never may. 127.0.0.1 may only when the page itself is on 127.0.0.1.
export function offending(label, hits, pageHostname) {
  return hits
    .filter((h) => h.needle === null || h.needle === BADGE || (h.needle === LOOPBACK && pageHostname !== LOOPBACK))
    .map((h) => `${label}: ${h.needle === null ? "a frame" : JSON.stringify(h.needle)} is inside the viewport in ${h.where}`
      + ` at x ${h.box.left}-${h.box.right}, y ${h.box.top}-${h.box.bottom}${h.ms === undefined ? "" : `, ${(h.ms / 1000).toFixed(2)} s in`}: ${JSON.stringify(h.text)}`);
}

// The places where any of `needles` is drawn inside the viewport. It reads the document, open shadow
// roots and the documents of frames, and cuts each text to the viewport, to its frames and to every
// ancestor that clips overflow. A frame whose document cannot be read is returned too, as needle null.
export function visibleTexts(needles) {
  const hits = [];
  const cut = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  const empty = (r) => r.right <= r.left || r.bottom <= r.top;
  const shift = (r, o) => ({ left: r.left + o.x, top: r.top + o.y, right: r.right + o.x, bottom: r.bottom + o.y });
  const name = (el) => el.localName + (el.id ? "#" + el.id : "") + [...el.classList].map((c) => "." + c).join("");
  const shown = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const clipped = (box, el, offset) => {
    for (let at = el; at && !empty(box); at = at.parentElement ?? at.getRootNode().host ?? null) {
      const style = at.ownerDocument.defaultView.getComputedStyle(at);
      if (style.overflowX !== "visible" || style.overflowY !== "visible") box = cut(box, shift(at.getBoundingClientRect(), offset));
    }
    return box;
  };
  const round = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)]));

  // offset: where this document's viewport sits in the top one. view: the part of it that shows.
  function scan(doc, offset, view, path) {
    const roots = [doc];
    const frames = [];
    for (let i = 0; i < roots.length; i++) {
      for (const el of roots[i].querySelectorAll("*")) {
        if (el.shadowRoot) roots.push(el.shadowRoot);
        if (el.localName === "iframe") frames.push(el);
      }
    }
    for (const root of roots) {
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent) continue;
        // Text right inside a closed details element is its hidden content, though the element shows.
        if (!needles.some((needle) => node.data.includes(needle)) || !shown(parent) || (parent.localName === "details" && !parent.open)) continue;
        for (const needle of needles) {
          for (let i = node.data.indexOf(needle); i !== -1; i = node.data.indexOf(needle, i + 1)) {
            const range = doc.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + needle.length);
            for (const rect of range.getClientRects()) {
              const box = clipped(cut(shift(rect, offset), view), parent, offset);
              if (!empty(box)) hits.push({ needle, where: path + name(parent), text: parent.textContent.trim().slice(0, 120), box: round(box) });
            }
          }
        }
      }
    }
    for (const frame of frames) {
      if (!shown(frame)) continue;
      const r = frame.getBoundingClientRect();
      const inner = { x: offset.x + r.left + frame.clientLeft, y: offset.y + r.top + frame.clientTop };
      const box = clipped(cut({ left: inner.x, top: inner.y, right: inner.x + frame.clientWidth, bottom: inner.y + frame.clientHeight }, view), frame, offset);
      if (empty(box)) continue;
      let inside = null;
      try { inside = frame.contentDocument; } catch {}
      if (inside) scan(inside, inner, box, path + name(frame) + " > ");
      else hits.push({ needle: null, where: path + name(frame), text: "the frame's document cannot be read: " + frame.src, box: round(box) });
    }
  }
  scan(document, { x: 0, y: 0 }, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, "");
  return hits;
}

// Checks every drawn frame from now on, and keeps each distinct place a needle showed in
// window.__viewportWatch.hits. `frames` counts the checks.
// Each hit keeps `ms`, the time from the last reset when it first showed.
export function watchViewport(needles, find) {
  const watch = { frames: 0, hits: new Map(), start: performance.now(), reset() { this.frames = 0; this.hits.clear(); this.start = performance.now(); } };
  window.__viewportWatch = watch;
  const tick = () => {
    watch.frames++;
    for (const hit of find(needles)) {
      const key = hit.needle + " " + hit.where + " " + hit.text;
      if (!watch.hits.has(key)) watch.hits.set(key, { ...hit, ms: Math.round(performance.now() - watch.start) });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
