-- Change feeds on lakehouse tables (SQL round 2, 2026-12-13).
--
-- A change feed remembers how far into one table's changes its owner has
-- read. A statement reads what the feed has not consumed yet with
-- `changes(feed => 'name')`; a write that reads it moves the feed on in the
-- same transaction as the write, so each change is consumed exactly once.
--
-- This table holds what a feed IS: its owner, its name and its table. Where
-- it has read to lives in the lakehouse itself, in
-- _agentswarms.change_feed_positions, because only a row the write's own
-- transaction updates can move with the write: a position kept here would be
-- written after the lakehouse had committed, and a crash between the two would
-- read the same changes twice.
--
-- Owner-read; written only by the server, which checks the owner can read the
-- table each time the feed is created and each time it is read.

CREATE TABLE IF NOT EXISTS public.lakehouse_change_feeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  schema_name text NOT NULL CHECK (schema_name ~ '^[a-z_][a-z0-9_]{0,62}$'),
  table_name text NOT NULL CHECK (table_name ~ '^[a-z_][a-z0-9_]{0,62}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);

CREATE INDEX IF NOT EXISTS lakehouse_change_feeds_table_idx
  ON public.lakehouse_change_feeds (schema_name, table_name);

ALTER TABLE public.lakehouse_change_feeds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their change feeds" ON public.lakehouse_change_feeds;
CREATE POLICY "Owners read their change feeds" ON public.lakehouse_change_feeds
  FOR SELECT USING (auth.uid() IS NOT NULL AND owner_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.lakehouse_change_feeds FROM anon, authenticated;

COMMENT ON TABLE public.lakehouse_change_feeds IS
  'A change feed on a lakehouse table: owner, name, table. Its position lives in the lakehouse (_agentswarms.change_feed_positions) so a write moves it in its own transaction.';
