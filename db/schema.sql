-- Shared Klondike D1 schema.
-- Apply once (see the comments in wrangler.toml):
--   npx wrangler d1 create shared_klondike      # paste database_id into wrangler.toml
--   npx wrangler d1 execute shared_klondike --remote --file db/schema.sql
-- Add `--local` instead of `--remote` for `wrangler pages dev`.

CREATE TABLE IF NOT EXISTS deals (
  key        TEXT PRIMARY KEY,                 -- 'day:2026-12-20' or 'seed:<text>'
  idx        INTEGER NOT NULL,                 -- winnable candidate index 0..9
  par        INTEGER,                          -- fewest verified winning moves
  par_by     TEXT,                             -- initials of the player who set par, if any
  par_source TEXT CHECK (par_source IN ('solver', 'player')),
  solution   TEXT,                             -- move list that achieves par
  created_ts INTEGER,
  updated_ts INTEGER
);

CREATE TABLE IF NOT EXISTS results (
  key        TEXT,
  grp        TEXT,
  player     TEXT,                             -- random per-device 16-hex id
  initials   TEXT,
  won        INTEGER,                          -- official first attempt
  moves      INTEGER,
  secs       INTEGER,
  undos      INTEGER,
  attempts   INTEGER DEFAULT 1,
  best_won   INTEGER,                          -- best attempt so far
  best_moves INTEGER,
  best_secs  INTEGER,
  ts         INTEGER,                          -- time of the official attempt
  PRIMARY KEY (key, grp, player)
);

CREATE INDEX IF NOT EXISTS results_key_grp ON results (key, grp);
-- Group history (GET /api/history): all deals a group has played, newest first.
-- The schema is idempotent; re-run the execute command above after pulling to
-- pick up new indexes.
CREATE INDEX IF NOT EXISTS results_grp_ts ON results (grp, ts);
