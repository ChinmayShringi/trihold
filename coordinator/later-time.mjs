// Finds the earliest later time that suits every partner. Pure and dependency-free.
//
//   dropouts(result)
//     result  what coordinate() resolved to
//     returns the partners that gave up their time, or [] when a later time must not be
//     looked for: something may still be held or booked, or the user said no.
//
// Partners may start at different times: a ride leaves before the visit begins. The whole
// plan moves by one number of minutes, so those gaps stay the same.
//
//   laterTime({ wanted, open, tried, accept })
//     wanted  partner id -> the time first asked for, "YYYY-MM-DD HH:MM"
//     open    partner id -> that partner's list of open times
//     tried   minutes later that were already tried, never offered again
//     accept  optional (slots) => boolean, asked about each whole plan. Only accepted ones count
//   returns { minutesLater, slots: partner id -> time }, or null when nothing fits.
//
// Times are the partners' own local clock times. A plan is assumed to stay in one time zone
// and not to cross a clock change. Entries that are not real times are ignored, because the
// lists come from other sites.

const PATTERN = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/;
const MINUTE_MS = 60000;

function toMinutes(text) {
  const parts = typeof text === "string" ? PATTERN.exec(text) : null;
  if (!parts) return null;
  const [, year, month, day, hour, minute] = parts.map(Number);
  const minutes = Date.UTC(year, month - 1, day, hour, minute) / MINUTE_MS;
  // Date.UTC turns February 30 into March 2, so a time is real only if it reads back the same.
  return toText(minutes) === text ? minutes : null;
}

function toText(minutes) {
  return new Date(minutes * MINUTE_MS).toISOString().slice(0, 16).replace("T", " ");
}

export function dropouts(result) {
  if (result.outcome !== "released") return [];
  // A silent partner may still be holding a slot that nobody could release.
  if (result.partners.some((p) => p.state === "silent")) return [];
  return result.partners.filter((p) => p.state === "cancelled" || p.state === "refused");
}

export function laterTime({ wanted, open, tried = [], accept = () => true }) {
  const ids = Object.keys(wanted);
  if (ids.length === 0) throw new TypeError("laterTime needs at least one partner");
  const starts = new Map();
  const moves = ids.map((id) => {
    const start = toMinutes(wanted[id]);
    if (start === null) throw new TypeError(id + " has no valid wanted time");
    if (!Array.isArray(open[id])) throw new TypeError(id + " gave no list of open times");
    starts.set(id, start);
    return new Set(open[id].map(toMinutes).filter((time) => time !== null).map((time) => time - start));
  });
  const slotsAt = (move) => Object.fromEntries(ids.map((id) => [id, toText(starts.get(id) + move)]));
  const fits = [...moves[0]].filter((move) => move > 0 && !tried.includes(move) && moves.every((set) => set.has(move)) && accept(slotsAt(move)));
  if (fits.length === 0) return null;
  const minutesLater = fits.reduce((a, b) => Math.min(a, b));
  return { minutesLater, slots: slotsAt(minutesLater) };
}
