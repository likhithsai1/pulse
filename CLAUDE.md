# Working on this fork (likhithsai1/pulse)

Read AGENTS.md for the codebase. The rules below are for this fork and override AGENTS.md's **Git** section, which is written for the upstream project.

## The workflow for every change

1. **Branch.** Work on a `claude/<topic>` branch and never commit straight to `main`.
2. **Check.** Run `pnpm typecheck && pnpm lint && pnpm test`. After UI changes, also run `pnpm e2e`, or the relevant projects of it.
3. **Commit** as `likhithsai1 <likhithsai1@users.noreply.github.com>`, with a conventional commit message. Keep `LICENSE` and `NOTICE` unchanged; the original work is by Aditya Jindal.
4. **Preview.** Run `pnpm preview`, then republish `.preview/out` to the "Pulse preview" artifact (see `scripts/preview/README.md`). The preview must always match the branch's app, including its design and animations. It uses generated sample data only, never a real account. Every screen must be filled: the run must end with "0 screens with empty states". If a change adds a screen or metric, extend the demo generator (`src/server/sources/seed/`) so it has data.
5. **Push the branch** to `origin` without asking. This is standing permission for `claude/*` branches only.
6. **Merge to `main` only when the owner says so.** Never merge or push to `main` on your own.

## Testing on the phone

This comes after the owner approves a merge. It needs real Fitbit data from the Google Health API.

- A Pulse server must be reachable from the phone, with Google OAuth credentials in its `.env`.
- The phone runs the Capacitor app in `mobile/`, which asks for a server URL at first launch (see `docs/mobile.md`).
