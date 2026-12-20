# Changelog

All notable changes to Shared Klondike. Format follows Keep a Changelog.

## [Unreleased]

### Added
- Project scaffold: Vite + TypeScript PWA, Cloudflare Pages Functions, D1 schema, `DESIGN.md` recording the 2026-12-19 design interview.
- `shared/engine.ts`: draw-one Klondike rules, deterministic deal from a date or seed, compact move encoding, replay verification.
- `shared/solver.ts`: deterministic best-first thoughtful-Klondike solver with a draw macro; picks the day's winnable deal and produces par.
- Game UI: DOM-rendered cards, tap-to-move and drag, undo, timer that pauses when the tab is hidden, auto-finish, give up.
- Dev-only `Shift+S` replays the stored par solution so the win path can be exercised without playing 100+ moves.
- Group boards keyed by the link (`?day=&g=`), first attempt official with best-of shown, result card for pasting, share sheet / `mailto:` for sending the daily link.
- History sheet: every day since launch plus every deal the group has played, with the group's tally, your own result and par; tap to play or replay an old deal, or open any date.
- `GET /api/history?g=` returning per-deal aggregates for a group (index `results_grp_ts`; re-run `db/schema.sql` to add it).
- "New challenge deal": mints an `adjective-noun-NN` seed word and shares the link; seed deals show up in the group's history once anyone posts.

### Changed
- `wrangler.toml` points at the production D1 database (created 2026-12-19).
- Best-of now means best *winning* attempt, on the server and on the device; a lost replay with fewer moves no longer displaces it, and the Best column is blank unless a win adds something to the official entry.
- The share text for a link names the day or challenge word instead of always saying "today".
