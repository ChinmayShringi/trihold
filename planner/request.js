// Reads the request box with plain code: which services are asked for, and when. No model.
// What it cannot read it reports, so nothing the visitor wrote is silently ignored.
//
//   readRequest(text, partners)
//     partners  the list in partners.json; each has id, words and slot
//     returns   { ids, window, unclear }
//       ids      the services asked for, in the order of the list
//       window   { dayFrom, dayTo, timeFrom, timeTo }, null where nothing was said.
//                A time of day holds on every day. timeTo itself is not included.
//       unclear  the first day or time it could not read, or null
//   problemText(asked)            what to tell the visitor, or null when the plan can start
//   suits(window, slot)           whether "YYYY-MM-DD HH:MM" is a time the visitor asked for
//   windowText(window)            the window in words
//
// A day without a year or month is read from the first planned day in the list.

const LONGEST = 500;
const DAY_MS = 86400000;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// Ways to say the same thing, so the patterns below need to know only one of them.
const SAME = [
  [/[\u2018\u2019]/g, "'"],
  [/\b(do|does|is|are|wo|ca)n'?t\b/g, "$1n't"],
  [/\bdo not\b/g, "don't"],
  [/\b(?:not before|no earlier than|not earlier than|no sooner than)\b/g, "from"],
  [/\b(?:not after|no later than|not later than)\b/g, "until"],
  [/\blater than\b/g, "after"],
  [/\bearlier than\b/g, "before"],
  [/\s+/g, " "],
];

const MONTH = `(${MONTHS.map((name) => name.slice(0, 3)).join("|")})[a-z]*\\.?`;
const TH = "(?:st|nd|rd|th)";
const NEAR_DAY = "(?:\\b(on|after|from|since|starting|between|before|until|till|by|and|to) )?(?:\\bthe )?";
const CLOCK = "(?:\\d{1,2}(?:[:.]\\d{2})?(?: ?(?:[ap]\\.?m\\.?|o'clock))?(?!\\w)|noon|midday|midnight)";
const EXACT_CLOCK = "(?:\\d{1,2}:\\d{2}(?: ?[ap]\\.?m\\.?)?|\\d{1,2}(?:\\.\\d{2})? ?(?:[ap]\\.?m\\.?|o'clock)|noon|midday|midnight)(?!\\w)";

// Anything about time that is still in the text after the known patterns were taken out.
const LEFT_OVER = new RegExp([
  "\\b(?:today|tonight|tomorrow|yesterday|(?:next|this|the) (?:week|weekend|month|year))\\b",
  "\\b(?:half|quarter) (?:past|to)(?: \\w+)?",
  "\\b\\w+ o'clock\\b",
  "\\blate\\b",
  `\\bin (?:${MONTHS.join("|")})\\b`,
  "\\d+(?!\\d)(?! (?:people|persons|adults|kids|children|passengers|wheelchairs?|of us)\\b)(?: [a-z]+)?",
].join("|"));

const REFUSED_TIME = /\b(?:not|never|except|excluding|avoid|(?:day|time) but)\s*$/;
const ALL = /\b(?:everything|all three|all 3|all of them|all services)\b/;
const NOT_NEEDED = /\b(?:not|isn't|aren't|no longer) (?:needed|necessary|required)\b|\bunnecessary\b/;
const NO = /\b(no|not|without|except|skip|don't|doesn't|won't|drop|minus|never|neither|nor|already (?:have|got|booked)|my own)\b/;
const NEXT_CLAUSE = /[.,;:!?()]|\b(?:but|only|just|with|however|so)\b|(?<!\b(?:don't|doesn't|won't|not|no) )\b(?:i )?(?:need|want|book)\b/;

const two = (number) => String(number).padStart(2, "0");
const shiftDay = (day, days) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

// Date.parse turns some impossible days into the next month, so a day must read back the same.
function dayOf(year, month, day) {
  const text = `${year}-${two(month)}-${two(day)}`;
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text ? text : null;
}

function timeOf(text) {
  if (text === "noon" || text === "midday") return "12:00";
  if (text === "midnight") return "00:00";
  const [, digits, minutes = "00", half] = /^(\d{1,2})(?:[:.](\d{2}))?\s*(a|p)?/.exec(text);
  let hour = Number(digits);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else if (hour >= 1 && hour <= 6 && !digits.startsWith("0")) {
    hour += 12; // nobody asks a clinic for 2 at night
  }
  return hour < 24 && Number(minutes) < 60 ? `${two(hour)}:${minutes}` : null;
}

// Takes every day and time out of the text. Whatever about time is left was not understood.
function readWindow(text, firstDay) {
  const window = { dayFrom: null, dayTo: null, timeFrom: null, timeTo: null };
  const [firstYear, firstMonth] = firstDay.split("-").map(Number);
  let rest = text;
  let unclear = null;
  const take = (pattern, read) => {
    rest = rest.replace(new RegExp(pattern, "g"), (match, ...more) => {
      const before = more.at(-1).slice(0, more.at(-2));
      if (REFUSED_TIME.test(before)) unclear ??= "not " + match.trim();
      else if (!read(...more.slice(0, -2))) unclear ??= match.trim();
      return " ";
    });
  };
  const setDay = (near, day) => {
    if (!day) return false;
    if (near === "after") window.dayFrom = shiftDay(day, 1);
    else if (near === "before") window.dayTo = shiftDay(day, -1);
    else if (["from", "since", "starting", "between"].includes(near)) window.dayFrom = day;
    else if (["until", "till", "by"].includes(near) || (["and", "to"].includes(near) && window.dayFrom)) window.dayTo = day;
    else Object.assign(window, { dayFrom: day, dayTo: day });
    return true;
  };
  const setTime = (edge, clock) => {
    const time = timeOf(clock);
    if (time) window[edge] = time;
    return time !== null;
  };
  const inMonth = (near, year, name, day) => setDay(near, dayOf(year ?? firstYear, MONTHS.findIndex((month) => month.startsWith(name)) + 1, day));

  take(NEAR_DAY + "(\\d{4})-(\\d{1,2})-(\\d{1,2})(?!\\d)", (near, year, month, day) => setDay(near, dayOf(year, month, day)));
  take(NEAR_DAY + `(\\d{1,2})${TH}? (?:of )?${MONTH}(?:,? (\\d{4}))?(?!\\w)`, (near, day, month, year) => inMonth(near, year, month, day));
  take(NEAR_DAY + `\\b${MONTH} (\\d{1,2})(?!\\d)${TH}?(?:,? (\\d{4}))?(?!\\w)`, (near, month, day, year) => inMonth(near, year, month, day));
  take(NEAR_DAY + "\\b(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}))?(?!\\d)", (near, month, day, year) => setDay(near, dayOf(year ?? firstYear, month, day)));
  take(NEAR_DAY + `\\b(\\d{1,2})${TH}\\b`, (near, day) => setDay(near, dayOf(firstYear, firstMonth, day)));
  take(NEAR_DAY + "(?:\\b(?:next|this) )?\\b(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*day|(mon|tue|wed|thu|fri))\\b", (near, full, short) => {
    const ahead = (WEEKDAYS.indexOf(full ?? short) - new Date(firstDay).getUTCDay() + 7) % 7;
    return setDay(near, shiftDay(firstDay, ahead));
  });

  rest = rest.replace(/(\d|m\.?) ?[-\u2013\u2014] ?(?=\d)/g, "$1 to "); // 2pm-4pm
  const between = (from, to) => setTime("timeFrom", from) && setTime("timeTo", to);
  take(`\\bbetween (${CLOCK}) and (${CLOCK})`, between);
  take(`(?:\\b(?:between|from) )?\\b(${CLOCK}) (?:to|until|till) (${CLOCK})`, between);
  take(`\\b(after|from|since|starting at|starting|at|around|about|before|until|till|by) (${CLOCK})`, (near, clock) =>
    setTime(["before", "until", "till", "by"].includes(near) ? "timeTo" : "timeFrom", clock));
  take(`\\b(${EXACT_CLOCK})`, (clock) => setTime("timeFrom", clock));
  const saidTime = window.timeFrom || window.timeTo;
  take("\\b(?:in the )?(morning|afternoon|evening)s?\\b", (part) => {
    if (saidTime) return true;
    return part === "morning" ? setTime("timeTo", "12:00") : setTime("timeFrom", part === "afternoon" ? "12:00" : "17:00");
  });
  return { window, unclear: unclear ?? LEFT_OVER.exec(rest)?.[0] ?? null, rest };
}

function readServices(text, partners) {
  const patterns = partners.map(({ id, words }) => [id, new RegExp(`\\b(?:${words.join("|")})(?:e?s)?\\b`)]);
  const wanted = new Map();
  const mark = (part, isWanted) => {
    if (isWanted && ALL.test(part)) for (const { id } of partners) wanted.set(id, true);
    for (const [id, pattern] of patterns) if (pattern.test(part)) wanted.set(id, isWanted);
  };
  for (const clause of text.split(NEXT_CLAUSE)) {
    const no = NO.exec(clause);
    if (NOT_NEEDED.test(clause)) {
      mark(clause, false);
    } else if (no) {
      // "no ride and an interpreter" ends at "and an"; "without a ride and an interpreter" does not.
      const after = clause.slice(no.index);
      const [refused, ...asked] = no[1] === "no" ? after.split(/\band (?=(?:an?|the|my|i|we|one)\b)/) : [after];
      mark(clause.slice(0, no.index), true);
      mark(refused, false);
      mark(asked.join(" "), true);
    } else {
      mark(clause, true);
    }
  }
  return partners.map((p) => p.id).filter((id) => wanted.get(id));
}

export function readRequest(text, partners) {
  const plain = SAME.reduce((words, [pattern, same]) => words.replace(pattern, same), String(text ?? "").slice(0, LONGEST).toLowerCase());
  const firstDay = partners.map((p) => p.slot.slice(0, 10)).sort()[0];
  const { window, unclear, rest } = readWindow(plain, firstDay);
  return { ids: readServices(rest, partners), window, unclear };
}

export const EXAMPLE = "Clinic visit and interpreter after 1 pm, no ride";

export function problemText({ ids, unclear }) {
  if (ids.length === 0) return `No matching service found. Try: "${EXAMPLE}".`;
  return unclear ? `I do not understand "${unclear}". Give a date, such as Jan 13, or a time, such as 1 pm.` : null;
}

export function suits({ dayFrom, dayTo, timeFrom, timeTo }, slot) {
  const [day, time] = slot.split(" ");
  return (!dayFrom || day >= dayFrom) && (!dayTo || day <= dayTo) && (!timeFrom || time >= timeFrom) && (!timeTo || time < timeTo);
}

export function windowText({ dayFrom, dayTo, timeFrom, timeTo }) {
  const day = dayFrom && dayFrom === dayTo
    ? ["on " + dayFrom]
    : [dayFrom && "from " + dayFrom, dayTo && "until " + dayTo];
  return [...day, timeFrom && "from " + timeFrom, timeTo && "before " + timeTo].filter(Boolean).join(", ") || "at any time";
}
