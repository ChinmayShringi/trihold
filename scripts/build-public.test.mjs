// Tests for the public copy. Usage: node --test scripts/build-public.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { buildPublic, problems } from "./build-public.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const PARTNERS = ["clinic", "interpreter", "ride"];
let out;
const json = async (name) => JSON.parse(await readFile(path.join(out, name), "utf8"));

// Folders for one test. They are removed when it ends.
async function throwaway(t) {
  const folder = await mkdtemp(path.join(tmpdir(), "trihold-test-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

function git(folder, ...args) {
  const { status, stderr } = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
}

// The files of this repo without their history, so a test can add, remove or break one.
async function plainCopyOfRepo(t) {
  const folder = path.join(await throwaway(t), "repo");
  for (const name of [".gitignore", "scripts", "coordinator", "ui", "sites/planner", "sites/clinic", "sites/interpreter", "sites/ride"]) {
    await cp(path.join(repo, name), path.join(folder, name), { recursive: true });
  }
  return folder;
}
async function checkout(t) {
  const folder = await plainCopyOfRepo(t);
  git(folder, "init", "-q");
  git(folder, "add", "-A");
  return folder;
}

// Runs the script of that folder, as a person does.
function build(folder, out) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/build-public.mjs", out], { cwd: folder, encoding: "utf8" });
  return { status, said: stdout + stderr };
}

// Every file below a folder with a hash of what is in it, to compare two moments.
async function fingerprint(folder) {
  const entries = (await readdir(folder, { withFileTypes: true, recursive: true })).filter((entry) => entry.isFile());
  const hashes = entries.map(async (entry) => {
    const file = path.join(entry.parentPath, entry.name);
    return path.relative(folder, file) + " " + createHash("sha256").update(await readFile(file)).digest("hex");
  });
  return (await Promise.all(hashes)).sort();
}

before(async () => { out = await buildPublic(await mkdtemp(path.join(tmpdir(), "trihold-public-test-"))); });
after(() => rm(out, { recursive: true, force: true }));

test("holds the four sites, the two shared folders and a start page, and nothing else", async () => {
  assert.deepEqual((await readdir(out)).sort(), [".nojekyll", "clinic", "coordinator", "index.html", "interpreter", "planner", "ride", "ui"]);
  assert.deepEqual((await readdir(path.join(out, "coordinator"))).sort(), ["index.mjs", "later-time.mjs"]);
  assert.ok(!(await readdir(path.join(out, "planner"))).includes("screenshots"));
});

test("has no broken link, no link that needs the root of an address, and no local address", async () => {
  assert.deepEqual(await problems(out), []);
});

test("keeps the hidden discovery files that other agents read", async () => {
  for (const site of ["planner", ...PARTNERS]) {
    const names = await readdir(path.join(repo, "sites", site, ".well-known"));
    assert.ok(names.length > 0, site);
    assert.deepEqual((await readdir(path.join(out, site, ".well-known"))).sort(), names.sort(), site);
  }
});

// What a page names in its head: { rel: address }.
const headLinks = async (name) =>
  Object.fromEntries([...(await readFile(path.join(out, name), "utf8")).matchAll(/<link rel="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));

test("the start page leads another agent to the planner's manifest", async () => {
  const { "agent-manifest": address } = await headLinks("index.html");
  assert.ok(address, "the start page names no manifest");
  assert.deepEqual((await json(address)).networks.map((network) => network.name), ["all_or_none_planner"]);
});

test("no page makes a browser ask for an icon that does not exist", async () => {
  for (const name of ["index.html", ...["planner", ...PARTNERS].map((site) => site + "/index.html")]) {
    assert.equal((await headLinks(name)).icon, "data:,", name);
  }
});

test("a public partner answers its own address and no other", async () => {
  for (const name of PARTNERS) {
    const { plannerOrigins } = await json(name + "/planners.json");
    assert.deepEqual(plannerOrigins, ["../planner/"]);
    // partner.js keeps only the scheme, host and port of each entry.
    const here = "https://example.org/trihold/" + name + "/";
    assert.deepEqual(plannerOrigins.map((address) => new URL(address, here).origin), ["https://example.org"]);
  }
});

test("the planner lists its three partners by relative address only", async () => {
  const { partners, confirmOrder } = await json("planner/partners.json");
  assert.deepEqual(partners.map((p) => p.id).sort(), PARTNERS);
  assert.deepEqual([...confirmOrder].sort(), PARTNERS);
  for (const partner of partners) {
    assert.equal(partner.paths, `../${partner.id}/`);
    assert.ok(!("origins" in partner));
  }
});

test("finds a missing file, a root link and a local address", async () => {
  const copy = await buildPublic(await mkdtemp(path.join(tmpdir(), "trihold-public-bad-")));
  try {
    await appendFile(path.join(copy, "planner", "planner.js"), '\nimport "/ui/model.mjs";\nimport "./gone.mjs";\nconst here = "http://localhost:1/";\n');
    const found = await problems(copy);
    assert.equal(found.length, 3);
    assert.ok(found.some((line) => line.includes("/ui/model.mjs only works at the root")));
    assert.ok(found.some((line) => line.includes("./gone.mjs is missing")));
    assert.ok(found.some((line) => line.includes("names a local address")));
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
});

// Both work on a Mac or look right in the file, and are missing on GitHub Pages.
test("finds a name in the wrong upper or lower case, and a wrong address in a settings file", async (t) => {
  const copy = await buildPublic(await throwaway(t));
  const change = async (name, from, to) => {
    const text = await readFile(path.join(copy, name), "utf8");
    assert.ok(text.includes(from), name + " has no " + from);
    await writeFile(path.join(copy, name), text.replace(from, to));
  };
  await change("planner/planner.js", "../coordinator/index.mjs", "../Coordinator/index.mjs");
  await change("clinic/index.html", "./styles.css", "./Styles.css");
  await change("planner/partners.json", "../ride/", "../rides/");
  await change("ride/planners.json", "../planner/", "../plan/");
  await rm(path.join(copy, "interpreter/synthetic_interpreter.network.json"));
  assert.deepEqual((await problems(copy)).sort(), [
    "clinic/index.html: ./Styles.css is missing",
    "interpreter/agent-manifest.json: ./synthetic_interpreter.network.json is missing",
    "planner/partners.json: ../rides/ is missing",
    "planner/planner.js: ../Coordinator/index.mjs is missing",
    "ride/planners.json: ../plan/ is missing",
  ]);
});

test("never replaces the repo or a folder that holds it", async () => {
  await assert.rejects(buildPublic(repo), /refusing/);
  await assert.rejects(buildPublic(path.dirname(repo)), /refusing/);
});

test("never replaces a folder it did not make", async () => {
  const mine = await mkdtemp(path.join(tmpdir(), "not-a-copy-"));
  await writeFile(path.join(mine, "letter.txt"), "keep me");
  await assert.rejects(buildPublic(mine), /refusing to replace/);
  // GitHub Pages users write this file by hand too, and leave it empty.
  await writeFile(path.join(mine, ".nojekyll"), "");
  await assert.rejects(buildPublic(mine), /refusing to replace/);
  assert.equal(await readFile(path.join(mine, "letter.txt"), "utf8"), "keep me");
  await rm(mine, { recursive: true });
});

test("the copy can live in a repository of its own: only its own parts are replaced", async (t) => {
  const out = path.join(await throwaway(t), "public");
  const write = async (name, text) => {
    await mkdir(path.dirname(path.join(out, name)), { recursive: true });
    await writeFile(path.join(out, name), text);
  };
  await write(".git/HEAD", "ref: refs/heads/main");
  await buildPublic(out);
  const theirs = { "README.md": "about it", LICENSE: "the terms", CNAME: "trihold.example", "notes/next.md": "not committed yet" };
  for (const [name, text] of Object.entries(theirs)) await write(name, text);
  await write("planner/old.js", "from an earlier version");
  await buildPublic(out);
  for (const [name, text] of Object.entries({ ".git/HEAD": "ref: refs/heads/main", ...theirs })) {
    assert.equal(await readFile(path.join(out, name), "utf8"), text, name);
  }
  assert.ok(!(await readdir(path.join(out, "planner"))).includes("old.js"));
});

test("publishes only files that git knows, and names a new one that is not added yet", async (t) => {
  const from = await checkout(t);
  const out = path.join(await throwaway(t), "public");
  await writeFile(path.join(from, "sites/planner/notes.txt"), "for us only");
  await writeFile(path.join(from, "sites/planner/.env"), "KEY=for us only");
  const first = build(from, out);
  assert.equal(first.status, 0, first.said);
  const published = await readdir(path.join(out, "planner"));
  assert.ok(published.includes("planner.js"));
  assert.ok(!published.includes("notes.txt") && !published.includes(".env"), published.join());
  assert.match(first.said, /sites\/planner\/notes\.txt/);
  git(from, "add", "sites/planner/notes.txt");
  const second = build(from, out);
  assert.equal(second.status, 0, second.said);
  assert.doesNotMatch(second.said, /notes\.txt/);
  assert.equal(await readFile(path.join(out, "planner/notes.txt"), "utf8"), "for us only");
});

test("stops with a clear message when the folder is not a git checkout", async (t) => {
  const from = await plainCopyOfRepo(t);
  const parent = await throwaway(t);
  // Also when some folder further up is one, as a home folder can be.
  for (const prepare of [() => {}, () => git(path.dirname(from), "init", "-q")]) {
    prepare();
    const { status, said } = build(from, path.join(parent, "public"));
    assert.equal(status, 1, said);
    assert.match(said, /is not a git checkout/);
    assert.doesNotMatch(said, /^\s+at /m); // no stack trace
    assert.deepEqual(await readdir(parent), []);
  }
});

test("a build that fails leaves the old copy as it was", async (t) => {
  const from = await checkout(t);
  const parent = await throwaway(t);
  const out = path.join(parent, "public");
  assert.equal(build(from, out).status, 0);
  const before = await fingerprint(out);
  const breaks = [
    [/planner\/planner\.js: \.\/gone\.mjs is missing/, () => appendFile(path.join(from, "sites/planner/planner.js"), '\nimport "./gone.mjs";\n')],
    [/ui\/model\.mjs/, () => rm(path.join(from, "ui/model.mjs"))],
  ];
  for (const [reason, breakOne] of breaks) {
    await breakOne();
    const { status, said } = build(from, out);
    assert.equal(status, 1, said);
    assert.match(said, reason);
    assert.deepEqual(await fingerprint(out), before, String(reason));
    assert.deepEqual(await readdir(parent), ["public"]); // no unfinished copy is left beside it
  }
});

test("when a part cannot be moved into place, the parts before it go back", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root can move every folder");
  const parent = await throwaway(t);
  const out = path.join(parent, "public");
  await buildPublic(out);
  await writeFile(path.join(out, "planner/old.js"), "from an earlier version");
  const before = await fingerprint(out);
  await chmod(path.join(out, "ride"), 0o555);
  try {
    await assert.rejects(buildPublic(out), { code: "EACCES" });
    assert.deepEqual(await fingerprint(out), before);
    assert.deepEqual(await readdir(parent), ["public"]);
  } finally {
    await chmod(path.join(out, "ride"), 0o755);
  }
});
