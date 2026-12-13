# Interactive preview

`pnpm preview` turns the app into a set of static files that work as a Claude artifact. You get a clickable copy of Pulse on demo data, with real navigation, sheets, charts and animations. It is not a set of screenshots.

## Run it

```bash
docker compose -f compose.dev.yaml up -d   # Postgres, the same one pnpm e2e uses
pnpm preview                               # or: pnpm preview --skip-build
```

`pnpm preview` does the following:

1. Makes a production build into `.next/preview`, with asset URLs pointing at a marker host (`PREVIEW_ASSET_PREFIX`).
2. Starts it on :3400 in demo mode, using a throwaway `pulse_preview` database. `clock.mjs` sets the server's clock to the latest 21:30 in the demo's time zone (Asia/Kolkata), so every run shows a full day: last night's sleep, the day's workouts, meals and mood.
3. Signs in with "Continue with demo data" and stops if the session isn't the demo account. It then calls "Sync now" (`POST /sync`) and waits for the generated 180 days to land, and only then captures every screen it can reach from Home. Each screen is saved as the server rendered it. The tool caps how many query variants and id pages it keeps, so the output stays around 200 screens.
4. Rewrites asset URLs to relative paths and moves `_next/static` to `n/static`, because the artifact server reserves names that start with `_`. It also adds `shim.js` to every page.
5. Writes the files to `.preview/out`, and writes the publish lists (at most 256 files each) to `.preview/batches.json`.

## Sample data only

- **Generated data only.** The preview only ever shows the generated demo person: `DATA_SOURCE=demo`, its own throwaway database, and a check that the session is `demo@pulse.local`. No real account or Fitbit data can reach it.
- **Every screen filled.** After capture, the tool scans every screen for empty states ("Waiting for sleep", "No data", "Not worn", "Nothing logged", …) and lists them in `.preview/empty.json`. The goal is 0. If a change makes a screen empty, give the demo data in `src/server/sources/seed/` what that screen needs, rather than hiding the state.

## What the shim does

- Makes the router believe it is on the app route (`/recovery`, not `recovery.html`), so hydration matches the server render.
- Answers client navigations from the flight data already inlined in the target page's HTML.
- Shows a "Preview only" toast for anything that would write (Server Actions, forms), and "Not in this preview" for links to screens that weren't captured.
- Disables the service worker.

## Limits

- Data is frozen at capture time, and nothing is saved.
- Sign-in, onboarding, admin, export and API routes are left out.
- Only screens linked from Home, and their links, are included. Query variants and id pages are capped (see `PER_SCREEN` and `FAMILY` in `build.mjs`).

## Publish

Publish the first batch in `.preview/batches.json` as a new artifact. Then republish each remaining batch to the same artifact, in patch mode.
