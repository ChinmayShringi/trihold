// Tests for the plain-code reader of the request box. Usage: node --test sites/request.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { EXAMPLE, problemText, readRequest, suits, windowText } from "./planner/request.js";

const { partners } = JSON.parse(await readFile(new URL("./planner/partners.json", import.meta.url), "utf8"));
const read = (text) => readRequest(text, partners);
const ids = (text) => [...read(text).ids].sort().join(" ");
const when = (text) => read(text).window;
const ANY = { dayFrom: null, dayTo: null, timeFrom: null, timeTo: null };

test("reads which services are asked for", () => {
  const cases = {
    "Clinic visit with a sign language interpreter and an accessible ride": "clinic interpreter ride",
    "CLINIC VISIT, INTERPRETER, RIDE": "clinic interpreter ride",
    "clinic and interpreter": "clinic interpreter",
    "I need to see a doctor and I use ASL": "clinic interpreter",
    "just the ride": "ride",
    "wheelchair transport to my appointment": "clinic ride",
    "everything please": "clinic interpreter ride",
    "all three on Jan 13": "clinic interpreter ride",
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(ids(text), expected, text);
});

test("leaves out what the visitor does not want", () => {
  const cases = {
    "clinic and interpreter, no ride": "clinic interpreter",
    "clinic visit without a ride": "clinic",
    "clinic with an interpreter but no ride": "clinic interpreter",
    "I don't need a ride but I need a clinic visit and an interpreter": "clinic interpreter",
    "I don’t need an interpreter, only the clinic and the ride": "clinic ride",
    "clinic visit without a ride and an interpreter": "clinic",
    "no ride and an interpreter, for my clinic visit": "clinic interpreter",
    "clinic and ride, an interpreter is not needed": "clinic ride",
    "no ride or interpreter, just a clinic visit": "clinic",
    "everything except the ride": "clinic interpreter",
    "clinic visit with an interpreter, not before 1 pm": "clinic interpreter",
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(ids(text), expected, text);
});

test("knows when it does not know any service in the text", () => {
  for (const text of ["", "   ", "a haircut", "hello", "no ride", "book a flight to Lisbon", "override the overdrive"]) {
    assert.equal(read(text).ids.length, 0, text);
    assert.match(problemText(read(text)), /^No matching service found\. Try: "[^"]+"\.$/, text);
  }
});

test("reads a time of day", () => {
  const cases = {
    "clinic after 1 pm": { timeFrom: "13:00" },
    "clinic after 1pm": { timeFrom: "13:00" },
    "clinic after 13:00": { timeFrom: "13:00" },
    "clinic after 1": { timeFrom: "13:00" },
    "clinic after 11": { timeFrom: "11:00" },
    "clinic at 1:30 p.m.": { timeFrom: "13:30" },
    "clinic not before 1 pm": { timeFrom: "13:00" },
    "clinic no earlier than 11 am": { timeFrom: "11:00" },
    "clinic before noon": { timeTo: "12:00" },
    "clinic by 3 pm": { timeTo: "15:00" },
    "clinic no later than 3 pm": { timeTo: "15:00" },
    "clinic between 1 pm and 4 pm": { timeFrom: "13:00", timeTo: "16:00" },
    "clinic from 11 to 2": { timeFrom: "11:00", timeTo: "14:00" },
    "clinic in the morning": { timeTo: "12:00" },
    "clinic in the afternoon": { timeFrom: "12:00" },
    "clinic at 12 am": { timeFrom: "00:00" },
    "clinic at 12 pm": { timeFrom: "12:00" },
  };
  for (const [text, expected] of Object.entries(cases)) assert.deepEqual(when(text), { ...ANY, ...expected }, text);
});

test("reads a day", () => {
  const on = (day) => ({ dayFrom: day, dayTo: day });
  const cases = {
    "clinic on Jan 13": on("2027-01-13"),
    "clinic January 13th": on("2027-01-13"),
    "clinic on 13 January 2027": on("2027-01-13"),
    "clinic on the 13th of January": on("2027-01-13"),
    "clinic on the 13th": on("2027-01-13"),
    "clinic 1/13": on("2027-01-13"),
    "clinic 2027-01-13": on("2027-01-13"),
    "clinic on Wednesday": on("2027-01-13"),
    "clinic on Tuesday": on("2027-01-12"),
    "clinic after Jan 12": { dayFrom: "2027-01-13" },
    "clinic from Jan 13": { dayFrom: "2027-01-13" },
    "clinic before Jan 14": { dayTo: "2027-01-13" },
    "clinic by Jan 14": { dayTo: "2027-01-14" },
    "clinic Jan 13 after 1 pm": { ...on("2027-01-13"), timeFrom: "13:00" },
    "clinic after 1 pm on Jan 13": { ...on("2027-01-13"), timeFrom: "13:00" },
    "clinic on Wednesday at 2 pm": { ...on("2027-01-13"), timeFrom: "14:00" },
    "clinic on Jan 5": on("2027-01-05"),
  };
  for (const [text, expected] of Object.entries(cases)) assert.deepEqual(when(text), { ...ANY, ...expected }, text);
});

test("says so when it cannot read a day or a time, instead of ignoring it", () => {
  for (const word of ["tomorrow", "today", "tonight", "next week", "this weekend"]) {
    const asked = read("clinic and ride " + word);
    assert.equal(asked.unclear, word);
    assert.match(problemText(asked), new RegExp(`^I do not understand "${word}"\\. Give a date, such as Jan 13, or a time, such as 1 pm\\.$`));
  }
  for (const text of ["clinic on Feb 30", "clinic on 2027-13-40", "clinic at 27:00", "clinic at 99 pm"]) {
    assert.ok(read(text).unclear, text);
  }
  assert.equal(read("clinic and ride").unclear, null);
  assert.equal(problemText(read("clinic and ride")), null);
});

test("never turns a wish into its opposite", () => {
  const cases = {
    "clinic not before Jan 13": { dayFrom: "2027-01-13" },
    "clinic no earlier than Jan 13": { dayFrom: "2027-01-13" },
    "clinic not after Jan 12": { dayTo: "2027-01-12" },
    "clinic not after 3 pm": { timeTo: "15:00" },
    "clinic earlier than noon": { timeTo: "12:00" },
    "clinic later than 1 pm": { timeFrom: "13:00" },
    "clinic 2pm-4pm": { timeFrom: "14:00", timeTo: "16:00" },
    "clinic 11 to 2": { timeFrom: "11:00", timeTo: "14:00" },
    "clinic 11:00-14:00": { timeFrom: "11:00", timeTo: "14:00" },
  };
  for (const [text, expected] of Object.entries(cases)) {
    assert.deepEqual(when(text), { ...ANY, ...expected }, text);
    assert.equal(read(text).unclear, null, text);
  }
  const refused = ["clinic, but not on Jan 12", "clinic any day except Jan 12", "clinic, not in the morning", "clinic, just not at 2 pm", "clinic, any day but Wednesday"];
  for (const text of refused) assert.match(read(text).unclear ?? "read as " + JSON.stringify(when(text)), /^not /, text);
});

test("never ignores a number or a time it does not understand", () => {
  const cases = {
    "clinic at half past two": "half past two",
    "clinic in 2 weeks": "2 weeks",
    "clinic within 3 days": "3 days",
    "clinic in March": "in march",
    "clinic visit 10": "10",
    "clinic at two o'clock": "two o'clock",
    "clinic late in the afternoon": "late",
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(read(text).unclear, expected, text);
  for (const text of ["clinic for 2 people after 3", "I may need a ride", "a clinic visit for the 3 of us", "clinic as soon as possible"]) assert.equal(read(text).unclear, null, text);
});

test("understands how people say what they already have or do not need", () => {
  const cases = {
    "I already have a ride, book the clinic and an interpreter": "clinic interpreter",
    "I already have a clinic visit and need an interpreter and a ride": "interpreter ride",
    "I dont need a ride, just clinic and interpreter": "clinic interpreter",
    "I won't need an interpreter, clinic and ride please": "clinic ride",
    "no need for a ride, clinic and interpreter": "clinic interpreter",
    "I have my own interpreter, so clinic and ride": "clinic ride",
    "the clinic, not the ride": "clinic",
    "I can't hear, so I need an interpreter at the clinic": "clinic interpreter",
    "Can you book everything for me without asking?": "clinic interpreter ride",
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(ids(text), expected, text);
});

test("the example offered to a lost visitor names what is wanted, when, and what is not", async () => {
  assert.deepEqual(read(EXAMPLE), { ids: ["interpreter", "clinic"], window: { ...ANY, timeFrom: "13:00" }, unclear: null });
  const page = await readFile(new URL("./planner/index.html", import.meta.url), "utf8");
  assert.ok(page.includes(`placeholder='Try: "${EXAMPLE}"'`));
});

test("the default request in the page asks for all three at any time", async () => {
  const page = await readFile(new URL("./planner/index.html", import.meta.url), "utf8");
  const asked = read(/<input id="request" value="([^"]+)"/.exec(page)[1]);
  assert.deepEqual({ ids: [...asked.ids].sort(), window: asked.window, unclear: asked.unclear }, { ids: ["clinic", "interpreter", "ride"], window: ANY, unclear: null });
});

test("checks a time against what was asked", () => {
  const afternoon = when("clinic after 1 pm");
  assert.equal(suits(afternoon, "2027-01-12 10:00"), false);
  assert.equal(suits(afternoon, "2027-01-12 13:00"), true);
  assert.equal(suits(afternoon, "2027-01-13 10:00"), false, "after 1 pm holds on every day");
  assert.equal(suits(when("clinic before noon"), "2027-01-12 12:00"), false, "before does not include the hour itself");
  assert.equal(suits(when("clinic before noon"), "2027-01-12 11:30"), true);
  assert.equal(suits(when("clinic on Jan 13"), "2027-01-12 14:00"), false);
  assert.equal(suits(when("clinic on Jan 13"), "2027-01-13 10:00"), true);
  assert.equal(suits(ANY, "2027-01-12 10:00"), true);
});

test("says in words what it understood", () => {
  assert.equal(windowText(when("clinic after 1 pm")), "from 13:00");
  assert.equal(windowText(when("clinic before noon")), "before 12:00");
  assert.equal(windowText(when("clinic between 1 pm and 4 pm")), "from 13:00, before 16:00");
  assert.equal(windowText(when("clinic on Jan 13")), "on 2027-01-13");
  assert.equal(windowText(when("clinic on Jan 13 after 1 pm")), "on 2027-01-13, from 13:00");
  assert.equal(windowText(when("clinic from Jan 13")), "from 2027-01-13");
  assert.equal(windowText(when("clinic before Jan 14")), "until 2027-01-13");
  assert.equal(windowText(ANY), "at any time");
});

test("stays fast and calm with hostile text", () => {
  const started = performance.now();
  for (const text of ["no ".repeat(50000), "after ".repeat(50000) + "1", "<img src=x onerror=alert(1)> clinic", "1".repeat(100000), "\u0000clinic\u202e"]) read(text);
  assert.ok(performance.now() - started < 500);
  assert.equal(ids("<img src=x onerror=alert(1)> clinic"), "clinic");
});

// Builds requests whose meaning is known, in many wordings and orders, and compares.
test("3,000 random requests are read as they were meant", () => {
  let seed = 7;
  const pick = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const names = {
    clinic: ["a clinic visit", "the clinic", "a doctor's appointment", "my check-up"],
    interpreter: ["an interpreter", "a sign language interpreter", "an ASL interpreter"],
    ride: ["a ride", "an accessible ride", "wheelchair transport", "a taxi"],
  };
  const days = [["", {}], [" on Jan 13", { dayFrom: "2027-01-13", dayTo: "2027-01-13" }], [" not before January 13", { dayFrom: "2027-01-13" }], [" after Jan 12", { dayFrom: "2027-01-13" }], [" by the 13th", { dayTo: "2027-01-13" }], [" on Wednesday", { dayFrom: "2027-01-13", dayTo: "2027-01-13" }]];
  const times = [["", {}], [" after 1 pm", { timeFrom: "13:00" }], [" not before 11", { timeFrom: "11:00" }], [" no later than 3 pm", { timeTo: "15:00" }], [" between 11 am and 2 pm", { timeFrom: "11:00", timeTo: "14:00" }], [" in the afternoon", { timeFrom: "12:00" }], [" before noon", { timeTo: "12:00" }]];
  const join = (list) => (list.length > 1 ? list.slice(0, -1).join(", ") + " and " + list.at(-1) : list[0]);
  for (let i = 0; i < 3000; i++) {
    const wanted = Object.keys(names).filter(() => pick([true, false]));
    if (wanted.length === 0) wanted.push(pick(Object.keys(names)));
    const refused = Object.keys(names).filter((id) => !wanted.includes(id) && pick([true, false]));
    const [dayWords, day] = pick(days);
    const [timeWords, time] = pick(times);
    const bare = (id) => pick(names[id]).replace(/^(?:an?|the|my) /, "");
    const when = pick([dayWords + timeWords, timeWords + dayWords]);
    const yes = pick(["", "I need ", "Please book ", "Can you get me "]) + join(wanted.map((id) => pick(names[id]))) + when;
    const no = refused.length ? pick(["no " + refused.map(bare).join(" or "), "I don't need " + join(refused.map((id) => pick(names[id]))), "without " + join(refused.map((id) => pick(names[id])))]) : "";
    const text = no ? pick([yes + ", " + no, no + ", but " + yes, yes + ". " + no + "."]) : yes;
    const asked = read(text);
    assert.deepEqual([[...asked.ids].sort(), asked.window, asked.unclear], [[...wanted].sort(), { ...ANY, ...day, ...time }, null], text);
  }
});
