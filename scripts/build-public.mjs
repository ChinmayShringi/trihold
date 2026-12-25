// Builds the public copy: the four sites, the coordinator and the booking cards as plain
// files that work on any address, also below a folder such as https://example.org/trihold/.
// Local test addresses, tests, recorded evidence and files that git does not know stay out.
// Usage: node scripts/build-public.mjs [folder]     default folder: dist
// It replaces only the files it makes, so the copy can live in a repository of its own, next to a
// README and a LICENSE. It refuses a folder that is neither empty nor an earlier copy. The new copy is
// built and checked beside the old one, so a build that fails changes nothing.
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARTNERS = ["clinic", "interpreter", "ride"];
const SITES = ["planner", ...PARTNERS];
// What the planner loads from the two shared folders. Nothing else there is published.
const SHARED = {
  coordinator: ["index.mjs", "later-time.mjs"],
  ui: ["components.mjs", "model.mjs", "replay.mjs", "sample-events.mjs", "styles.css"],
};
// The folders and files of this repo that the copy is made from.
const SOURCES = [
  ...SITES.map((site) => "sites/" + site),
  ...Object.entries(SHARED).flatMap(([folder, names]) => names.map((name) => folder + "/" + name)),
];
const TEXT = new Set([".html", ".js", ".mjs", ".json", ".css", ".hocon", ".md", ".txt"]);

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n");

async function files(folder) {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
}

// Only files that git knows are published, so a private note or a key that lies in a site folder stays
// private. `added` are those files, `notAdded` are new ones that git neither knows nor ignores.
async function sources() {
  const git = async (...args) => (await promisify(execFile)("git", ["-C", repo, ...args], { maxBuffer: 2 ** 26 })).stdout;
  const isCheckout = await git("rev-parse", "--show-prefix").then((below) => below.trim() === "", () => false);
  if (!isCheckout) {
    throw new Error(repo + " is not a git checkout, or git does not work here. Only files that git knows are published, so nothing was built.");
  }
  const list = async (...options) =>
    (await git("ls-files", "-z", ...options, "--", ...SOURCES)).split("\0").filter((name) => name && !name.includes("/screenshots/"));
  return { added: await list(), notAdded: await list("--others", "--exclude-standard") };
}

// The separate local addresses are for tests. In public all four sites share one address.
async function publishPlanner(out) {
  const file = path.join(out, "planner", "partners.json");
  const list = await readJson(file);
  await writeJson(file, {
    ...list,
    note: "Synthetic partner list. One list of partner addresses.",
    partners: list.partners.map(({ origins, ...partner }) => partner),
  });
}

// In public all four sites share one address, so a partner's list names just that address. A partner
// compares scheme, host and port, never folders: it answers every page on its own address that shows it
// in a frame, and no page on another address. Publish nothing else on that address.
async function publishPartner(out, name) {
  await writeJson(path.join(out, name, "planners.json"), { plannerOrigins: ["../planner/"] });
}

const START = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Trihold</title>
    <meta http-equiv="refresh" content="0; url=./planner/">
    <link rel="canonical" href="./planner/">
    <link rel="agent-manifest" href="./planner/agent-manifest.json">
    <link rel="icon" href="data:,">
  </head>
  <body><p><a href="./planner/">Open the Trihold planner</a></p></body>
</html>
`;

// GitHub Pages serves every file as it is when this file exists. Its text marks our own copies.
const MARK = ".nojekyll";
const MARK_START = "Made by scripts/build-public.mjs";
const MARK_TEXT = MARK_START + ". A new build replaces the files it made before, and no others.\n";

// All that a build makes, and so all that it may replace.
const MADE = [MARK, ...SITES, ...Object.keys(SHARED), "index.html"];

// Only an earlier copy or an empty folder, which may be a repository already, is built into. So a
// typing mistake cannot fill some other folder with these files.
async function replaceable(out) {
  const names = await readdir(out).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (names.every((name) => name === ".git")) return true;
  return names.includes(MARK) && (await readFile(path.join(out, MARK), "utf8")).startsWith(MARK_START);
}

async function writeCopy(out, names) {
  for (const name of names) await cp(path.join(repo, name), path.join(out, name.replace(/^sites\//, "")));
  await publishPlanner(out);
  for (const name of PARTNERS) await publishPartner(out, name);
  await writeFile(path.join(out, "index.html"), START);
  await writeFile(path.join(out, MARK), MARK_TEXT);
}

// Puts the new parts in place by renaming only. If one cannot be moved, the parts before it go back.
// A build that is killed right here can leave a mix. The mark goes first, so the next build repairs it.
async function swap(out, fresh, old) {
  const there = await readdir(out);
  let undo = [];
  const move = async (from, to) => {
    await rename(from, to);
    undo = [[to, from], ...undo];
  };
  try {
    for (const name of MADE) {
      if (there.includes(name)) await move(path.join(out, name), path.join(old, name));
      await move(path.join(fresh, name), path.join(out, name));
    }
  } catch (error) {
    for (const [from, to] of undo) await rename(from, to);
    throw error;
  }
}

export async function buildPublic(folder) {
  const out = path.resolve(folder);
  if (out === repo || repo.startsWith(out + path.sep) || !(await replaceable(out))) {
    throw new Error("refusing to replace " + out + ": it is not an earlier public copy");
  }
  const { added, notAdded } = await sources();
  for (const name of notAdded) console.error("NOT PUBLISHED " + name + ": it is new. If it belongs in the public copy, add it to git first.");
  await mkdir(path.dirname(out), { recursive: true });
  const work = await mkdtemp(out + "-new-");
  try {
    const [fresh, old] = [path.join(work, "new"), path.join(work, "old")];
    await writeCopy(fresh, added);
    const bad = await problems(fresh);
    if (bad.length > 0) throw new Error(["The new copy has problems, so nothing was replaced.", ...bad.map((line) => "PROBLEM " + line)].join("\n"));
    await mkdir(old);
    await mkdir(out, { recursive: true });
    await swap(out, fresh, old);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return out;
}

// Problems a visitor would hit on a public address, as readable lines. Empty means none.
export async function problems(folder) {
  const out = path.resolve(folder);
  const found = [];
  const all = await files(out);
  // Exact names, as on GitHub Pages. Asking a Mac for a file also finds it in the wrong upper or lower case.
  const names = new Set(all.map((file) => path.relative(out, file)));
  for (const file of all) {
    const name = path.relative(out, file);
    if (/(^|\/)(screenshots|evidence|first-test)\/|\.test\.mjs$/.test(name)) found.push(name + ": does not belong in public");
    if (!TEXT.has(path.extname(file)) || name.includes("/runtime/")) continue;
    const text = await readFile(file, "utf8");
    if (/127\.0\.0\.1|localhost/.test(text)) found.push(name + ": names a local address");
    const links = [
      ...text.matchAll(/^\s*(?:import|export)\s(?:[\w$*{}\s,]+\sfrom\s+)?["']([^"']+)["']/gm),
      ...text.matchAll(/(?:import|fetch|new URL)\(\s*["'](\.{0,2}\/[^"']*)["']/g),
      ...(name.endsWith(".html") ? text.matchAll(/(?:src|href)="([^"#]+)"/g) : []),
      ...(name.endsWith(".json") ? text.matchAll(/"(\.{1,2}\/[^"]+)"/g) : []),
    ].map((m) => m[1]);
    for (const link of links) {
      if (/^[a-z]+:/i.test(link)) continue;
      if (link.startsWith("/")) { found.push(name + ": " + link + " only works at the root of an address"); continue; }
      const target = path.relative(out, path.resolve(path.dirname(file), link));
      if (!names.has(target) && !names.has(path.join(target, "index.html"))) found.push(name + ": " + link + " is missing");
    }
  }
  return found;
}

async function main() {
  const out = await buildPublic(process.argv[2] ?? path.join(repo, "dist"));
  const list = (await files(out)).filter((file) => MADE.includes(path.relative(out, file).split(path.sep)[0]));
  const bytes = (await Promise.all(list.map(async (file) => (await stat(file)).size))).reduce((a, b) => a + b, 0);
  console.log(`${list.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB, 0 problems, in ${out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
