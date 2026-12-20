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
- Status bar under the header: a board button showing the group, par and the current leader (best official win, moves and time), and a Give up button, so neither needs the menu.
- Card movement is animated: on every move, undo and auto-finish step, each card that changed place slides from where it was to where it is (FLIP over the re-render), and a card that turns face up in place flips. Honours `prefers-reduced-motion`.
- "Your stats (this device)": deals, attempts, wins, total time, average attempt, cards moved, undos, best win and longest daily win streak, computed entirely from local storage behind a "do you really want to look?" confirmation (beta-tester request). Records now keep running totals per deal; earlier records are reconstructed from first and best attempts.
- "Group stats": per-person totals across every deal on a board (deals, wins, tries, time, best win) from `GET /api/stats?g=`; the sheet unlocks once this device has won a deal on that board (beta-tester request). Privacy page, About and `DESIGN.md` updated.
- "New challenge deal": mints an `adjective-noun-NN` seed word and shares the link; seed deals show up in the group's history once anyone posts.

### Changed
- `wrangler.toml` points at the production D1 database (created 2026-12-19).
- Best-of now means best *winning* attempt, on the server and on the device; a lost replay with fewer moves no longer displaces it, and the Best column is blank unless a win adds something to the official entry.
- The menu is a floating dropdown that closes on outside tap or Escape; it no longer pushes the card table down (beta-tester feedback).
- The subhead now shows the deal, who set par and the attempt number; group and par moved to the board button.
- The deal and attempt line now sits in the header beside the title, saving a row of vertical space; the title shortens to "Klondike" on narrow phones (beta-tester feedback).
- Dropping a dragged card is judged by where the card is, not where the finger is, and a column accepts a drop anywhere below its fan down to the bottom of the table (beta-tester feedback: "dropping is a little finicky").
- Escape closes the board, history, challenge and other sheets; Enter submits the group name (beta-tester feedback).
- The share text for a link names the day or challenge word instead of always saying "today".
