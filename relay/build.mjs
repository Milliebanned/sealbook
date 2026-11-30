// Builds the relay into Vercel's prebuilt output (.vercel/output) so the
// deployment needs no build step on Vercel: one Node function serves /api/*.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
// esbuild comes with the scripts package (through tsx).
const { build } = createRequire(path.join(repo, "scripts", "package.json"))("esbuild");
const out = path.join(here, ".vercel", "output");
const fn = path.join(out, "functions", "api.func");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(fn, "data", "deployments"), { recursive: true });
fs.mkdirSync(path.join(fn, "data", "scripts", "abi"), { recursive: true });

await build({
  entryPoints: [path.join(here, "handler.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: path.join(fn, "index.mjs"),
  nodePaths: [path.join(repo, "scripts", "node_modules")],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
fs.copyFileSync(path.join(repo, "deployments", "diana.json"), path.join(fn, "data", "deployments", "diana.json"));
for (const f of fs.readdirSync(path.join(repo, "scripts", "abi"))) fs.copyFileSync(path.join(repo, "scripts", "abi", f), path.join(fn, "data", "scripts", "abi", f));
fs.writeFileSync(path.join(fn, ".vc-config.json"), JSON.stringify({ runtime: "nodejs20.x", handler: "index.mjs", launcherType: "Nodejs", maxDuration: 60 }, null, 2));
fs.writeFileSync(path.join(out, "config.json"), JSON.stringify({ version: 3, routes: [{ src: "/api/(.*)", dest: "/api" }] }, null, 2));
console.log("built", path.relative(repo, fn), `${(fs.statSync(path.join(fn, "index.mjs")).size / 1e6).toFixed(1)} MB`);
