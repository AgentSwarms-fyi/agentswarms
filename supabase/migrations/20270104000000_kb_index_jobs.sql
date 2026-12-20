-- Indexing a knowledge base document is a job of its own.
--
-- FOUND ON THE FIRST REAL AWS INSTALL. Indexing ran inside the browser's
-- request: about seven minutes for a 2,026-page document, while the load
-- balancer gives up at two. The page then showed a raw 504, and when the
-- database ran out of time on one write, 7,808 of about 8,400 passages were
-- stored and the page read "Indexed 2/2 documents".
--
-- One row per document, for its latest indexing: how many passages it makes,
-- how many are stored, and why it stopped if it did. The app writes it
-- (src/utils/kb/indexJobs.server.ts); whoever can read the document can read
-- how far its indexing is. A job left behind by a server that went away is
-- picked up by the maintenance pass and goes on from what is stored.

CREATE TABLE IF NOT EXISTS public.kb_index_jobs (
  document_id uuid PRIMARY KEY REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  knowledge_base_id uuid NOT NULL REFERENCES public.knowledge_bases(id) ON DELETE CASCADE,
  -- Who is indexing: their provider embeds it, and their budget pays for it.
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed')),
  -- The provider and model chosen for it; empty: the knowledge base's own.
  provider text NOT NULL DEFAULT '' CHECK (length(provider) <= 100),
  model text NOT NULL DEFAULT '' CHECK (length(model) <= 300),
  surface text NOT NULL DEFAULT '' CHECK (length(surface) <= 100),
  -- Passages the document makes (null until it has been read) and stored.
  expected integer CHECK (expected >= 0),
  stored integer NOT NULL DEFAULT 0 CHECK (stored >= 0),
  -- What the stored ones were made from: text, settings and model. A try with
  -- the same goes on from there; one with another starts again.
  fingerprint text NOT NULL DEFAULT '',
  attempts integer NOT NULL DEFAULT 0,
  -- In the app's words, for the page.
  error text,
  warning text,
  -- The worker that holds it, and when it last said it was alive.
  claim uuid,
  heartbeat_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  queued_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS kb_index_jobs_kb_idx ON public.kb_index_jobs (knowledge_base_id);
CREATE INDEX IF NOT EXISTS kb_index_jobs_due_idx
  ON public.kb_index_jobs (next_attempt_at)
  WHERE state IN ('queued', 'running');

COMMENT ON TABLE public.kb_index_jobs IS
  'The latest indexing of each knowledge base document: passages expected and stored, and why it stopped. Written by the app (service role); readable by whoever can read the document.';

ALTER TABLE public.kb_index_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.kb_index_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.kb_index_jobs TO authenticated;
GRANT ALL ON public.kb_index_jobs TO service_role;

-- knowledge_documents' own policies decide: the subquery runs as the reader.
DROP POLICY IF EXISTS "Read the indexing of documents you can read" ON public.kb_index_jobs;
CREATE POLICY "Read the indexing of documents you can read"
  ON public.kb_index_jobs FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.knowledge_documents d WHERE d.id = document_id));

-- Take jobs that are due: queued ones, and ones whose worker has not been
-- heard from for p_lease_seconds. SKIP LOCKED, so two servers never take the
-- same one. p_documents: only these, whatever else is waiting.
CREATE OR REPLACE FUNCTION public.kb_claim_index_jobs(
  p_claim uuid,
  p_limit integer,
  p_lease_seconds integer,
  p_documents uuid[] DEFAULT NULL
)
RETURNS SETOF public.kb_index_jobs
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.kb_index_jobs j
     SET state = 'running',
         claim = p_claim,
         attempts = j.attempts + 1,
         heartbeat_at = now(),
         error = NULL
   WHERE j.document_id IN (
     SELECT k.document_id
       FROM public.kb_index_jobs k
      WHERE (p_documents IS NULL OR k.document_id = ANY (p_documents))
        AND ((k.state = 'queued' AND k.next_attempt_at <= now())
          OR (k.state = 'running' AND k.heartbeat_at < now() - make_interval(secs => p_lease_seconds)))
      ORDER BY k.queued_at
      LIMIT greatest(1, least(p_limit, 100))
      FOR UPDATE SKIP LOCKED)
  RETURNING j.*;
$$;

REVOKE ALL ON FUNCTION public.kb_claim_index_jobs(uuid, integer, integer, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kb_claim_index_jobs(uuid, integer, integer, uuid[]) TO service_role;
