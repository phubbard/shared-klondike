# Shared Klondike

Draw-one Klondike, one deal per day, one scoreboard per link. Mail the link to
your family; everyone plays the same deal; the board shows who won, in how
many moves, how fast, with how many undos. Replay as often as you like; the
first attempt is the one that counts. The bar under the header shows the
group, par and the current leader's moves and time, and opens the board; History lists every
day since launch and every challenge deal the group has played; "New
challenge deal" mints a seed word anyone can play at any time. "Your stats"
adds up everything on this device, time included, behind a confirmation;
"Group stats" shows everyone's totals on a board once you have won there.

Controls: tap a card to send it where it can go, or drag it; tap the stock
to draw. Space or Enter draws, Cmd/Ctrl+Z undoes, Escape closes any sheet.

See `DESIGN.md` for the decisions and `AGENTS.md` for the contribution rules.

```bash
npm install
npm test          # engine + solver tests
npm run dev       # http://127.0.0.1:5173
npm run build
```

Backend (optional, the game works without it):

```bash
npx wrangler d1 create shared_klondike
# paste database_id into wrangler.toml, then
npx wrangler d1 execute shared_klondike --remote --file db/schema.sql   # idempotent; re-run after schema changes
npx wrangler pages dev dist   # local Functions + D1
```
