// The README shows this example and what it prints. Both must stay true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const at = (name) => fileURLToPath(new URL(name, import.meta.url));

test("the example prints what the README says, and exits by itself", async () => {
  const { stdout } = await run(process.execPath, [at("./example.mjs")], { timeout: 5000 });
  const readme = await readFile(at("../README.md"), "utf8");
  assert.ok(readme.includes("```\n" + stdout + "```"), "the README must show:\n" + stdout);
});

test("the README's code is a part of the example", async () => {
  const readme = await readFile(at("../README.md"), "utf8");
  const example = await readFile(at("./example.mjs"), "utf8");
  const block = /```js\n([\s\S]*?)```/.exec(readme)?.[1];
  assert.ok(block, "the README shows no code");
  for (const line of block.split("\n").filter((text) => text.trim() !== "")) assert.ok(example.includes(line.trim()), "not in the example: " + line);
});
