// Builds a static, interactive preview of Pulse for a Claude artifact: the real production build on demo data,
// every screen reachable from Home captured as the server renders it, plus a small shim (shim.js) that lets Next's
// client router run from the artifact's own files. See scripts/preview/README.md.
//
//   pnpm preview                 build, serve, capture, write .preview/out and .preview/batches.json
//   pnpm preview --skip-build    reuse the last preview build in .next/preview
//
// Needs the compose.dev.yaml Postgres (or E2E_PG_ADMIN_URL), like pnpm e2e. Nothing is saved anywhere else.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, ".preview/out");
const DIST = ".next/preview";
const DB = "pulse_preview";
const PORT = 3400;
const BASE = `http://localhost:${PORT}`;
// A marker host for asset URLs, rewritten to relative paths after capture. Never fetched by the artifact.
const PREFIX = "https://pulse-asset.invalid";
const CRAWL = 400; // screens at most
const PER_SCREEN = 3; // query variants per screen (?d= days, ?r= ranges)
const FAMILY = { activity: 8, "sleep/nap": 4, reports: 6 }; // screens with an id: the first few linked
const SKIP = /^\/(logout|login|signup|forgot|onboarding|setup|admin|dev|api|oauth|sync|healthz|export|_next)(\/|$|\?)|\.(png|svg|ico|webmanifest|json|js|css|txt|html|xml)(\?|$)/;
const BATCH = 256; // files per artifact publish call

// Same Postgres server as the e2e tests (e2e/days.ts), its own throwaway database.
const PG = process.env.E2E_PG_ADMIN_URL ?? "postgres://pulse:pulse@localhost:5432/postgres";
const e2eUrl = (db) => Object.assign(new URL(PG), { pathname: `/${db}` }).toString();

// The demo person lives in Asia/Kolkata (DEMO_PROFILE in src/server/sources/seed/generate.ts). Captures are taken
// as if it were the latest DEMO_HOUR there: last night's sleep, the day's workouts, meals and mood are all in, so a
// run at any real time of day fills every screen the same way.
const DEMO_TZ = "Asia/Kolkata";
const DEMO_HOUR = 21.5;
const DEMO_EMAIL = "demo@pulse.local"; // src/server/demo.ts
function clockOffsetMs(now = Date.now()) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: DEMO_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(now)
    .split(":")
    .map(Number);
  return -(((h * 60 + m - Math.round(DEMO_HOUR * 60) + 1440) % 1440) * 60_000);
}

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: "1",
  PREVIEW_ASSET_PREFIX: PREFIX,
  NEXT_DIST_DIR: DIST,
  DATA_SOURCE: "demo",
  DATABASE_URL: e2eUrl(DB),
  APP_URL: BASE,
  PORT: String(PORT),
  BETTER_AUTH_SECRET: "preview-only-secret-0123456789abcdefghij",
};

/** Artifact file name for an app route: letters, digits, "-", "_" and "." only, never starting with "_". */
export const fileOf = (p) => {
  const [pathname, query] = p.split("?");
  let name = pathname === "/" ? "index" : pathname.slice(1).replace(/\//g, "--");
  if (query) name += "__" + query.replace(/=/g, "-").replace(/&/g, "_");
  return name.replace(/[^a-zA-Z0-9._-]/g, "_") + ".html";
};

const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, env, stdio: "inherit" });

async function waitFor(url, server, ms = 180_000) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (server.exitCode !== null) throw new Error(`the preview server exited (${server.exitCode})`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} did not come up`);
}

async function capture() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ baseURL: BASE, timezoneId: "Asia/Kolkata" });
  const page = await ctx.newPage();
  // Asset URLs carry the marker host during capture; the browser fetches them from this server instead.
  await page.route(`${PREFIX}/**`, async (r) => r.fulfill({ response: await ctx.request.get(r.request().url().replace(PREFIX, BASE)) }));
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with demo data" }).click();
  await page.waitForURL(/\/$/, { timeout: 120_000 });
  // Sample data only: the session must be the generated demo account.
  const who = await (await ctx.request.get("/api/auth/get-session")).json();
  if (who?.user?.email !== DEMO_EMAIL) throw new Error(`signed in as ${who?.user?.email ?? "nobody"}, not the demo account`);
  // Signing in starts generating the demo's 180 days in the background. "Sync now" answers when that has landed, so
  // no screen is captured half-filled.
  const sync = await ctx.request.post("/sync", { timeout: 600_000 });
  if (!sync.ok() || !(await sync.json()).ok) throw new Error(`the demo data did not finish syncing (${sync.status()})`);

  const familyOf = (p) => Object.keys(FAMILY).find((f) => p.startsWith(`/${f}/`));
  const queue = ["/"];
  const seen = new Set(queue);
  const variants = {}, families = {}, pages = {};
  while (queue.length) {
    const p = queue.shift();
    const r = await ctx.request.get(p, { maxRedirects: 0 });
    if (r.status() !== 200) {
      console.log(`skip ${p} (${r.status()})`);
      continue;
    }
    const html = await r.text();
    pages[p] = fileOf(p);
    fs.writeFileSync(path.join(OUT, pages[p]), html);
    for (const m of html.matchAll(/href="(\/[^"#]*)/g)) {
      const next = m[1].replace(/&amp;/g, "&");
      if (seen.has(next) || SKIP.test(next)) continue;
      seen.add(next);
      const screen = next.split("?")[0];
      if (next.includes("?") && (variants[screen] = (variants[screen] ?? 0) + 1) > PER_SCREEN) continue;
      const fam = !next.includes("?") && familyOf(next);
      if (fam && (families[fam] = (families[fam] ?? 0) + 1) > FAMILY[fam]) continue;
      if (Object.keys(pages).length + queue.length < CRAWL) queue.push(next);
    }
  }
  await browser.close();
  return pages;
}

// Text the app shows when a metric has no value (src/lib/reasons.ts) or a list is empty.
const EMPTY = /Waiting for last night|Waiting for sleep|No data|Not worn|Not enough (heart-rate )?data|No HRV last night|Calibrating|No activities|No readings|No entries|Nothing logged/g;
// Pages that explain those states in prose rather than show one.
const EXPLAINS = /^\/more\/how-it-works\//;

/** Screens that still show empty states, with what they show, from the text a visitor sees. */
function audit(pages) {
  const found = [];
  for (const [route, f] of Object.entries(pages)) {
    if (EXPLAINS.test(route)) continue;
    const html = fs.readFileSync(path.join(OUT, f), "utf8").split("<script>(self.__next_f")[0];
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "|");
    const hits = {};
    for (const m of text.matchAll(EMPTY)) hits[m[0]] = (hits[m[0]] ?? 0) + 1;
    if (Object.keys(hits).length) found.push({ route, hits });
  }
  fs.writeFileSync(path.join(ROOT, ".preview/empty.json"), JSON.stringify(found, null, 1));
  return found;
}

function postProcess(pages) {
  // Next's static files, served from n/: the artifact server reserves names that start with "_". The pages
  // router's _*Manifest.js files aren't used by the app router.
  fs.cpSync(path.join(ROOT, DIST, "static"), path.join(OUT, "n/static"), { recursive: true, filter: (f) => !path.basename(f).startsWith("_") });

  for (const f of fs.globSync("**/*.{html,js,css}", { cwd: OUT })) {
    const full = path.join(OUT, f);
    let s = fs.readFileSync(full, "utf8");
    const was = s;
    // Next finds its asset prefix by looking for "/_next/" in its own script URL; here that folder is n/.
    if (f.endsWith(".js")) s = s.split('indexOf("/_next/")').join('indexOf("/n/static/")');
    // Marker host -> a path relative to the file (scripts resolve theirs against the page, so ".").
    const root = f.endsWith(".js") ? "." : path.relative(path.dirname(full), OUT) || ".";
    s = s.split(`${PREFIX}/_next/`).join(`${root}/n/`).split(PREFIX).join(root);
    if (s !== was) fs.writeFileSync(full, s);
  }

  // The artifact's search description, beside the title React already owns.
  const search =
    '<meta name="claude:search" content="A working preview of Pulse, a self-hosted health app for recovery, strain, sleep, stress and journal insights, running on generated demo data. Tap through the real screens, charts, sheets and animations; nothing is saved.">';
  const index = path.join(OUT, "index.html");
  fs.writeFileSync(index, fs.readFileSync(index, "utf8").replace(/(<title>[^<]*<\/title>)/, `$1${search}`));

  // The shim goes inside Next's own first inline script, so React's hydration sees no extra node in the document.
  const shim = fs.readFileSync(path.join(import.meta.dirname, "shim.js"), "utf8").replace("__PAGES__", JSON.stringify(pages));
  for (const f of Object.values(pages)) {
    const full = path.join(OUT, f);
    const s = fs.readFileSync(full, "utf8");
    const at = s.indexOf("<script>(self.__next_f");
    if (at < 0) throw new Error(`no __next_f script in ${f}`);
    fs.writeFileSync(full, `${s.slice(0, at + 8)}${shim};${s.slice(at + 8)}`);
  }
}

/** Publish lists: index.html first, then n/, then the screens, in calls of at most BATCH files. */
function batches() {
  const files = fs.readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.relative(OUT, path.join(d.parentPath, d.name)));
  const bad = files.filter((f) => f.split("/").some((part) => part.startsWith("_") || part.startsWith(".")));
  if (bad.length) throw new Error(`names the artifact server refuses: ${bad.slice(0, 5).join(", ")}`);
  const order = (f) => (f === "index.html" ? 0 : f.startsWith("n/") ? 1 : 2);
  files.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const out = [];
  for (let i = 0; i < files.length; i += BATCH) out.push(files.slice(i, i + BATCH).map((f) => ({ as: f, path: path.join(OUT, f) })));
  fs.writeFileSync(path.join(ROOT, ".preview/batches.json"), JSON.stringify(out, null, 1));
  return { files: files.length, batches: out.length };
}

const skipBuild = process.argv.includes("--skip-build");
if (!skipBuild) run("pnpm", ["exec", "next", "build"]);
run("node", ["e2e/db.mjs", "reset", DB]);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
// The server alone runs on the demo clock; the build does not need it.
const serverEnv = { ...env, PREVIEW_CLOCK_OFFSET_MS: String(clockOffsetMs()), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${path.join(import.meta.dirname, "clock.mjs")}`.trim() };
// Its own process group, so stopping it also stops the Next server under pnpm.
const server = spawn("pnpm", ["exec", "next", "start", "-p", String(PORT)], { cwd: ROOT, env: serverEnv, detached: true, stdio: ["ignore", "ignore", "inherit"] });
try {
  await waitFor(`${BASE}/healthz`, server);
  const pages = await capture();
  const empty = audit(pages);
  postProcess(pages);
  const { files, batches: n } = batches();
  for (const { route, hits } of empty) console.log(`  empty states on ${route}: ${Object.entries(hits).map(([k, n]) => `${k} ×${n}`).join(", ")}`);
  console.log(`preview: ${empty.length} screens with empty states (.preview/empty.json)`);
  console.log(`preview: ${Object.keys(pages).length} screens, ${files} files in .preview/out (${n} publish batch${n > 1 ? "es" : ""} in .preview/batches.json)`);
} finally {
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {}
}
