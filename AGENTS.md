# AGENTS.md — contribution rules for humans and AI assistants

Shared Klondike is a daily draw-one Klondike deal with a per-link group
scoreboard. Read `DESIGN.md` before changing rules, scoring or the API.

## Hard rules

### 1. Every commit must update `CHANGELOG.md`.

Append a bullet to `## [Unreleased]` under `### Added`, `### Changed`,
`### Fixed`, `### Removed` or `### Tuned` (solver budgets, timing constants).
A commit that touches code without a changelog bullet is not acceptable.

### 2. Build and verify before declaring a change shipped.

```bash
npm test            # node --test over shared/ (engine + solver)
npx tsc --noEmit    # app
npx tsc --noEmit -p functions
npm run build       # vite
```

### 3. Privacy is a feature.

No camera, microphone, accounts, cookies, fingerprinting, telemetry,
analytics, third-party scripts or fonts. Vendor everything in `public/`.
The **only** data that leaves the device is what the player chooses to post
to a group board: 3 initials, won/lost, moves, seconds, undo count, and the
winning move list (used to verify par). No IP or identifier is stored beyond
the random per-device `player` id, which exists so replays update one row.
Changing the stored fields requires updating `DESIGN.md`, this file,
`public/privacy.html` and the in-app About panel.

### 4. Determinism is load-bearing.

`shared/engine.ts` and `shared/solver.ts` must stay free of `Math.random`,
`Date`, timers, and iteration over objects with uncontrolled key order. Every
client must compute the same daily deal index and the same par from the same
date. Changing the solver's budget or heuristic changes which deal a date
produces: bump `DEAL_VERSION` in `shared/engine.ts` when you do, and note it
under `### Tuned`.

### 5. Node's type stripping runs the tests.

`shared/` is executed directly by Node 22+ (`node --test`). Use only erasable
TypeScript there: no `enum`, no parameter properties, no namespaces, and
import with explicit `.ts` extensions.

## Conventions

- TypeScript strict, 2-space indent, single quotes.
- Rules and deal: `shared/engine.ts`. Search: `shared/solver.ts`.
- UI host: `src/main.ts`; DOM rendering and input: `src/table.ts`;
  board + API client: `src/board.ts`; share: `src/share.ts`;
  storage: `src/store.ts`.
- CSS tokens `--bg --text --muted --border --panel --track --marker --error`
  as in the HappyJump template; cards carry their own colours in
  `src/styles.css` under `.card`.
