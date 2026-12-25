// Static server for the planner and the three partner sites.
// Usage:
//   node sites/serve.mjs paths [port]            planner, clinic, interpreter and ride on
//                                               base paths of one address (default 8100)
//   node sites/serve.mjs site <name> [port]      one site at the root of its own address
//   node sites/serve.mjs public <folder> [port]  a public copy, made by scripts/build-public.mjs,
//                                               below /trihold/ as on a project page
// The planner imports the coordinator from ../coordinator/index.mjs and the booking board
// from ../ui/replay.mjs, so every planner address also serves coordinator/ and ui/ there.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const sites = ["planner", "clinic", "interpreter", "ride"];
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const [mode = "paths", a = "", b = ""] = process.argv.slice(2);

function routesFor() {
  if (mode === "paths") {
    const port = Number(a || 8100);
    const routes = sites.map((s) => ["/" + s + "/", path.join(here, s)]);
    routes.push(["/ui/", path.join(repo, "ui")]);
    routes.push(["/coordinator/", path.join(repo, "coordinator")]);
    return { port, routes, label: "paths" };
  }
  if (mode === "site" && sites.includes(a)) {
    const port = Number(b || 8110);
    return {
      port,
      routes: [["/coordinator/", path.join(repo, "coordinator")], ["/ui/", path.join(repo, "ui")], ["/", path.join(here, a)]],
      label: a,
    };
  }
  if (mode === "public" && a) {
    return { port: Number(b || 8100), routes: [["/trihold/", path.resolve(a)]], label: "public" };
  }
  console.error("usage: node sites/serve.mjs paths [port] | site <planner|clinic|interpreter|ride> [port] | public <folder> [port]");
  process.exit(2);
}

const { port, routes, label } = routesFor();

async function resolve(urlPath) {
  for (const [prefix, dir] of routes) {
    if (!urlPath.startsWith(prefix) && urlPath + "/" !== prefix) continue;
    const rel = decodeURIComponent(urlPath.slice(prefix.length));
    let file = path.join(dir, rel);
    if (file !== dir && !file.startsWith(dir + path.sep)) return null;
    try {
      if ((await stat(file)).isDirectory()) file = path.join(file, "index.html");
      return file;
    } catch {
      return null;
    }
  }
  return null;
}

http.createServer(async (req, res) => {
  const urlPath = new URL(req.url, "http://x").pathname;
  if (mode === "paths" && urlPath === "/") {
    res.writeHead(302, { Location: "/planner/" }).end();
    return;
  }
  const file = await resolve(urlPath);
  if (!file) {
    res.writeHead(404).end("not found");
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, "127.0.0.1", () => console.log("serving " + label + " at http://127.0.0.1:" + port + "/"));
