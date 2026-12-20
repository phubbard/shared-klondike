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

### Changed
- `wrangler.toml` points at the production D1 database (created 2026-12-19).
