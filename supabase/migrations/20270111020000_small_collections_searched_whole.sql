-- A small knowledge base is searched passage by passage, not through the index.
--
-- FOUND ON THE PAGE (2026-12-22), checking the test team's samples: the first
-- question to a sample of 3 passages waited 6.8 seconds for this function; the
-- same question to a handbook of 3,441 passages on the same instance, 0.8.
--
-- Every knowledge base shares one vector index, which cannot start from the
-- knowledge base asked about: it walks outwards from the question and keeps the
-- passages that belong. Since 20270105000000 it goes on until it has as many as
-- were asked for. A collection that holds fewer than that never has enough, so
-- one question to a small sample read the index of everything else on the
-- instance, from disk where the database has little memory.
--
-- Up to a thousand passages are now compared one by one, found by their
-- knowledge base. That reads those passages and nothing else, and it misses
-- none, which the index may. Larger collections use the index as before.
CREATE OR REPLACE FUNCTION public.match_kb_chunk_ids(
  query_embedding vector(1536),
  kb_ids uuid[],
  match_count int DEFAULT 8
)
RETURNS TABLE(
  id uuid,
  similarity float
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_small constant int := 1000;
  v_held int;
BEGIN
  IF kb_ids IS NULL OR cardinality(kb_ids) = 0 THEN RETURN; END IF;

  -- Counted up to the limit and no further.
  SELECT count(*) INTO v_held FROM (
    SELECT 1 FROM public.kb_chunks c
    WHERE c.knowledge_base_id = ANY(kb_ids)
    LIMIT v_small + 1
  ) s;

  IF v_held <= v_small THEN
    -- MATERIALIZED: taken first and ordered after, so that the vector index
    -- cannot be chosen to do the ordering.
    RETURN QUERY
      WITH held AS MATERIALIZED (
        SELECT c.id AS chunk_id, c.embedding AS e
        FROM public.kb_chunks c
        WHERE c.knowledge_base_id = ANY(kb_ids) AND c.embedding IS NOT NULL
      )
      SELECT held.chunk_id, (1 - (held.e <=> query_embedding))::float
      FROM held
      ORDER BY held.e <=> query_embedding
      LIMIT match_count;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT c.id, (1 - (c.embedding <=> query_embedding))::float
    FROM public.kb_chunks c
    WHERE c.knowledge_base_id = ANY(kb_ids)
    ORDER BY c.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

COMMENT ON FUNCTION public.match_kb_chunk_ids(vector, uuid[], int) IS
  'pgvector nearest-neighbour search returning chunk ids and similarities. Hydrate with kb_chunks_by_ids.';

-- Replacing a function drops the settings attached to it, so they are attached
-- again, as 20270105000000 did: a database that cannot take one keeps the rest.
DO $$
BEGIN
  PERFORM '[1]'::vector <=> '[1]'::vector;
  ALTER FUNCTION public.match_kb_chunk_ids(vector, uuid[], int) SET hnsw.ef_search = 100;
  BEGIN
    ALTER FUNCTION public.match_kb_chunk_ids(vector, uuid[], int)
      SET hnsw.iterative_scan = 'relaxed_order';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector before 0.8: no iterative scan (%)', SQLERRM;
  END;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'vector search settings left as they are (%)', SQLERRM;
END;
$$;
