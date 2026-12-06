-- Sites that may send data. The host is the page's hostname (www.example.com).
CREATE TABLE IF NOT EXISTS sites (
  host TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;

-- Clicks, already added up: no row describes a single visitor.
-- (ex, ey) is the position inside the clicked element on a 10 x 10 grid.
CREATE TABLE IF NOT EXISTS clicks (
  host TEXT NOT NULL,
  path TEXT NOT NULL,
  device TEXT NOT NULL,
  day TEXT NOT NULL,
  selector TEXT NOT NULL,
  ex INTEGER NOT NULL,
  ey INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (host, path, device, day, selector, ex, ey)
) WITHOUT ROWID;

-- How far page views scrolled: bucket b means "reached b * 5 % of the page".
-- The sum over the buckets is the number of page views.
CREATE TABLE IF NOT EXISTS scrolls (
  host TEXT NOT NULL,
  path TEXT NOT NULL,
  device TEXT NOT NULL,
  day TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (host, path, device, day, bucket)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_clicks_day ON clicks(day);
CREATE INDEX IF NOT EXISTS idx_scrolls_day ON scrolls(day);
