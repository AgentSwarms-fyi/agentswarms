-- Knowledge base search that looks further, and keyword search that survives a
-- whole sentence.
--
-- FOUND BY TESTERS on a 2,000-page regulation. Two causes were in here:
--
--   * Keyword search asked for passages holding EVERY word of the question
--     (websearch_to_tsquery joins them with AND). "How many times larger is the
--     simplified acquisition threshold than the standard micro-purchase
--     threshold?" matches nothing that way, so hybrid search was search by
--     meaning alone for anything longer than a few words.
--   * The vector index looked at 40 candidates across EVERY knowledge base on
--     the instance and filtered by knowledge base afterwards, so a small
--     collection beside a large one could get back fewer passages than asked
--     for, or none.
--
-- keyword_kb_chunks stays as it is for the release before this one.

-- ── Keyword search ───────────────────────────────────────────────────────────
-- Passages with every word first; then passages with the RARER words of the
-- question, ranked by how much of its rarity they hold. A word in more than
-- a thousand passages of the collection tells them apart from nothing and is
-- not searched, which also bounds what one question can read.
CREATE OR REPLACE FUNCTION public.kb_keyword_passages(
  query_text text,
  kb_ids uuid[],
  match_count int DEFAULT 8
)
RETURNS TABLE(
  id uuid,
  document_id uuid,
  knowledge_base_id uuid,
  chunk_index int,
  content text,
  question text,
  chunk_kind text,
  parent_id uuid,
  parent_content text,
  rank float,
  -- The whole question matched, not some of its words: evidence enough to
  -- answer from the collection whatever the vector search thinks.
  every_word boolean
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_limit int := greatest(1, least(coalesce(match_count, 8), 200));
  v_every tsquery := websearch_to_tsquery('english', coalesce(query_text, ''));
  v_common constant int := 1000;
  v_rare tsquery[] := '{}';
  v_weight float[] := '{}';
  v_any tsquery;
  v_total float := 0;
  v_found int;
  w record;
BEGIN
  IF kb_ids IS NULL OR cardinality(kb_ids) = 0 THEN RETURN; END IF;

  RETURN QUERY
    SELECT c.id, c.document_id, c.knowledge_base_id, c.chunk_index, c.content,
           c.question, c.chunk_kind, c.parent_id, p.content,
           (2 + ts_rank(c.fts, v_every))::float, true
    FROM public.kb_chunks c
    LEFT JOIN public.kb_chunk_parents p ON p.id = c.parent_id
    WHERE c.knowledge_base_id = ANY(kb_ids) AND c.fts @@ v_every
    ORDER BY ts_rank(c.fts, v_every) DESC
    LIMIT v_limit;
  GET DIAGNOSTICS v_found = ROW_COUNT;
  IF v_found >= v_limit THEN RETURN; END IF;

  -- The question's own words, longest first, at most twelve of them. How many
  -- passages hold each is counted up to the limit and no further.
  FOR w IN
    -- A cast, not to_tsquery: the word is already as it is stored, and parsing
    -- "cost-plus" or "52.212" a second time would split it.
    SELECT ('''' || replace(replace(t.lexeme, '\', '\\'), '''', '''''') || '''')::tsquery AS q
    FROM unnest(to_tsvector('english', coalesce(query_text, ''))) AS t
    ORDER BY length(t.lexeme) DESC, t.lexeme
    LIMIT 12
  LOOP
    SELECT count(*) INTO v_found FROM (
      SELECT 1 FROM public.kb_chunks c
      WHERE c.knowledge_base_id = ANY(kb_ids) AND c.fts @@ w.q
      LIMIT v_common
    ) s;
    CONTINUE WHEN v_found = 0 OR v_found >= v_common;
    v_rare := v_rare || w.q;
    v_weight := v_weight || ln(1 + v_common::float / v_found);
    v_any := CASE WHEN v_any IS NULL THEN w.q ELSE v_any || w.q END;
  END LOOP;
  IF v_any IS NULL THEN RETURN; END IF;
  SELECT sum(x) INTO v_total FROM unnest(v_weight) x;

  RETURN QUERY
    SELECT c.id, c.document_id, c.knowledge_base_id, c.chunk_index, c.content,
           c.question, c.chunk_kind, c.parent_id, p.content,
           s.share, false
    FROM (
      SELECT k.id AS chunk_id,
             (SELECT sum(v_weight[i]) FROM generate_subscripts(v_rare, 1) i
               WHERE k.fts @@ v_rare[i]) / v_total AS share,
             ts_rank(k.fts, v_any) AS tie
      FROM public.kb_chunks k
      WHERE k.knowledge_base_id = ANY(kb_ids)
        AND k.fts @@ v_any
        AND NOT k.fts @@ v_every
      ORDER BY 2 DESC, 3 DESC
      LIMIT v_limit
    ) s
    JOIN public.kb_chunks c ON c.id = s.chunk_id
    LEFT JOIN public.kb_chunk_parents p ON p.id = c.parent_id
    ORDER BY s.share DESC, s.tie DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.kb_keyword_passages(text, uuid[], int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kb_keyword_passages(text, uuid[], int) TO authenticated, service_role;

COMMENT ON FUNCTION public.kb_keyword_passages(text, uuid[], int) IS
  'Keyword search over a knowledge base''s passages: every word first, then the question''s rarer words.';

-- ── Vector search ────────────────────────────────────────────────────────────
-- Look at 100 candidates rather than 40, and keep looking (pgvector 0.8 and
-- later) until enough of them belong to the knowledge bases asked about. The
-- settings belong to the function, so nothing else on the connection changes.
--
-- The extension has to be loaded before a setting of its own may be attached,
-- and the one below exists from 0.8: a database that cannot take either keeps
-- the search it has.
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
