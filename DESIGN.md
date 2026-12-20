# Shared Klondike — design

A daily draw-one Klondike deal that a family, office or friend group plays
against each other. Born 2026-12-19 when Windows Solitaire went
subscription-only and the family revolted. This file records *why* things
are the way they are so a later contributor (human or AI) does not re-litigate
them. Decisions below were made in an interview with Paul on 2026-12-19.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Variant | Klondike, draw one, unlimited passes through the stock | The Windows default everyone already knows |
| Daily deal | Derived from the calendar date; the URL carries the date and a group code | No server needed to agree on "today's deal"; a link is self-describing |
| Groups | **The link is the group.** `?day=2026-12-20&g=hubbards` is one scoreboard. No accounts, no signup | A group exists the moment someone mints a link and mails it |
| Result card | Finishing also produces copyable text (result + link) for iMessage / reply-all | Some people prefer pasting to a shared board |
| Ranking | **No single rank.** Board shows won/lost, moves, time, undos per person with sortable columns | Each group argues about what counts; the app does not decide |
| Replays | Unlimited. **First attempt is the official entry**; later runs update a "best" shown beside it, plus an attempts count | Honest competition without punishing practice |
| Daily email | Phase 1: a person forwards the link (share sheet / `mailto:`). Phase 2: opt-in subscriber list + Worker cron + Cloudflare Email Service. Data model leaves room for it | Ship without a sending domain, unsubscribe handling or stored addresses |
| What is a move | Every card action is one move **and every flip from stock to waste is one move**; recycling the waste back to the stock is one move. Undo reverts the counter but is counted separately and shown | Matches Microsoft Solitaire; going through the stock is expensive so par rewards planning |
| Par | From a **time-boxed, deterministic solver**, labelled *par*, never *optimal*. Any verified winning game that beats par becomes the new par ("best known") | Exact minimum moves is impractical; a shared best-known number is what people actually want |
| Winnable days | The daily deal is the first of up to 10 candidate shuffles for that date that the solver can win | Nobody should lose a whole day to an impossible deal |
| Hosting | Cloudflare Pages + Pages Functions + D1, same scaffold as HappyJump / Reflecting Swamp | Known pattern, free tier, zero servers |
| Privacy | No telemetry, no third-party scripts or fonts. The only data that leaves the device is what the player posts to the board: 3 initials, result numbers, and the winning move list (for par verification) | House rule across all of Paul's web work |

## Identity

A player is a random 16-hex `player` id generated once per device and kept in
`localStorage`, plus 3 chosen initials. The board is keyed by
`(deal, group, player)`, so two people with the same initials on different
phones get two rows, and one person replaying on the same phone updates one
row. There is no way to prove who someone is; this is a family game.

## Deal determinism

```
dealKey  = "day:2026-12-20"            (or "seed:<text>" for a custom deal)
seed(i)  = fnv1a32(dealKey + "#" + i)   i = candidate index 0..9
shuffle  = Fisher–Yates driven by xoshiro128** seeded from seed(i)
layout   = standard Klondike: 7 columns, column c gets c+1 cards, last face up;
           24 cards to the stock
```

The **daily deal index** is the smallest `i` for which the solver (fixed node
budget, deterministic tie-breaking, no clocks, no `Math.random`) wins. Every
client therefore computes the same index offline. Online, clients first ask
`GET /api/deal` and adopt the stored index if one exists, which also skips the
solve.

## Solver

Thoughtful Klondike (the whole deck is known) as best-first search:

- State: stock, waste, 4 foundation heights, 7 columns (face-down list +
  face-up run). Key = canonical string without the move count.
- Draw macro: with draw-one and unlimited passes every stock/waste card is
  reachable; "bring card at cyclic position p to the waste top, then play it"
  costs p draws (+1 if a recycle is crossed). This is what makes the search
  tractable and makes par honest about draws.
- Moves generated: waste→foundation, waste→tableau, tableau→foundation,
  tableau→tableau (whole or partial face-up run). Foundation→tableau is legal
  for the player but not searched.
- Pruning: a card that can go to the foundation and is "safe" (both opposite
  colour foundations are at least rank−1) is forced. A King-led run that sits
  on no face-down cards never moves to an empty column.
- f = g + 2·h where h = cards not yet on the foundation. Node budget ~150k.
  Returns the move list, so `moves.length` is par.

The server never runs the solver. It **replays** a submitted move list
against the deterministic deal (milliseconds) and accepts it only if it ends
in a win; that is how par improvements are verified.

## Move encoding

One token per move, space separated, so a whole game fits in a few hundred
bytes:

| Token | Meaning |
|---|---|
| `D` | draw one from stock to waste |
| `R` | recycle waste back to stock (stock must be empty) |
| `WF` | waste top → foundation |
| `W3` | waste top → tableau column 3 |
| `T3F` | tableau 3 top → foundation |
| `T3-2-5` | move 2 face-up cards from column 3 to column 5 |
| `F1T4` | foundation of suit 1 (hearts) top → tableau 4 |

Suits: 0 ♠ 1 ♥ 2 ♦ 3 ♣. Card id = suit·13 + (rank−1), rank 1 = Ace.

## URL scheme

```
/                               today's deal (device-local date), no group
/?day=2026-12-20                that day's deal, no group (solo)
/?day=2026-12-20&g=hubbards     that day's deal on the "hubbards" board
/?seed=grandma&g=hubbards       a custom deal on that board
```

Group codes are `[a-z0-9-]{2,24}`. The app lowercases and strips anything
else. Seed words are `[a-z0-9-]{1,32}`; the "New challenge deal" action mints
`adjective-noun-NN` from a small vendored word list, but any word in the URL
works and is a fixed deal forever. Old days are playable from the History
sheet or by editing `day=`; a first attempt on an old deal is still the
official entry for that day on that board. The day is pinned in the URL so a family across time zones plays the
same deal; a link with no day uses the device's local date at open time.

## API (Pages Functions, JSON)

`GET /api/deal?key=day:2026-12-20`
→ `{ known: true, key, index, par, parBy, parSource: "solver" | "player" }`
or `{ known: false }`.

`POST /api/deal` body `{ key, index, solution }`
Server replays `solution` on `deal(key, index)`; must win. If no row exists
for `key`, it is created with `par = tokens`. If a row exists with the same
index and a longer par, par is lowered (`parSource = "player"` when it came
from the board, `"solver"` when the client's solver posted it). A different
index than the stored one is rejected with 409 and the stored index returned,
and the client adopts it.

`GET /api/board?key=day:2026-12-20&g=hubbards`
→ `{ key, group, par, rows: [{ initials, won, moves, secs, undos, attempts,
bestWon, bestMoves, bestSecs, ts }] }`

`POST /api/board` body `{ key, g, player, initials, won, moves, secs, undos,
solution? }`
First post for `(key, g, player)` creates the official row. Later posts only
bump `attempts` and update `best*` when the run is a win that beats the
stored best (fewer moves, then less time). A loss is never a best: fewer
moves in a lost game does not mean a better game. `best*` columns of a row
whose `best_won = 0` are the official attempt's numbers and are not shown.

`GET /api/history?g=hubbards`
→ `{ group, items: [{ key, players, won, bestMoves, bestBy, lastTs, par }] }`,
one item per deal the group has any result for, newest activity first, at
most 200. Aggregates only; nothing a player did not already post. The
client merges this with its own `localStorage` results and the calendar of
days since launch (`LAUNCH_DAY` in `src/main.ts`) into the History sheet. A winning `solution` is also run through
the par path above. Validation: initials `^[A-Z]{3}$` plus the template's
blocklist; `moves ≥ 52` when `won`; `secs ≥ 0`; body ≤ 8 KB.

`GET /api/stats?g=hubbards`
→ `{ group, deals, rows: [{ initials, deals, wins, attempts, secs, moves,
undos, bestMoves, bestSecs, lastTs }] }`, one row per device (shown by its
latest initials; the device id is never returned), sums of the official
attempt fields plus the best win. The client shows this "Group stats" sheet
only once the device has won a deal on that board (a courtesy gate, checked
in `localStorage`; the endpoint itself is as open as the board). The
device-only "Your stats" sheet, by contrast, is computed from `localStorage`
and makes no request.

Everything fails soft on the client: with no backend (dev server, offline,
D1 unbound) the board shows only this device's results from `localStorage`.

## Phase 2 placeholders (not built)

- `subscribers (email, group, created_at, unsubscribe_token)` and a scheduled
  Worker that sends the day's link each morning through Cloudflare Email
  Service. Needs a sending domain and a one-click unsubscribe.
- Draw-three, Spider, FreeCell as further `dealKey` prefixes.
- Weekly / monthly group summaries.

## Repo layout

```
shared/engine.ts      pure rules, deal, move encoding (browser + Functions + tests)
shared/solver.ts      deterministic best-first solver (browser Web Worker + tests)
src/                  the PWA: DOM-rendered cards, game host, board, share
functions/api/        Pages Functions: deal, board, history, stats
db/schema.sql         D1 schema
tests/                node --test over shared/
```
