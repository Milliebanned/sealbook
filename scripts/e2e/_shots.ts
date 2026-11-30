import { chromium } from "playwright";
import { spawn } from "node:child_process";
const S = "/private/tmp/claude-501/-Users-Apple-qorechain-hack/80545e79-681b-450b-8623-3635a0434713/scratchpad/shots2";
const proc = spawn("npx", ["vite", "preview", "--port", "4319", "--strictPort"], { cwd: "../app", stdio: "pipe" });
await new Promise((r) => setTimeout(r, 4000));
const base = "http://localhost:4319/";
const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const routes = (process.env.ROUTES ?? "app,a/11,a/2,verify,drill,me").split(",");
for (const [tag, vp] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]] as const) {
  const ctx = await b.newContext({ viewport: vp });
  const p = await ctx.newPage();
  const errs: string[] = [];
  p.on("pageerror", (e) => errs.push(e.message));
  for (const r of routes) {
    await p.goto(base + "#/" + r, { waitUntil: "networkidle" });
    await p.waitForTimeout(4000);
    await p.screenshot({ path: `${S}/${tag}-${r.replace("/", "")}.png`, fullPage: true });
  }
  console.log(tag, "errors:", errs.slice(0, 5));
  await ctx.close();
}
await b.close(); proc.kill();
