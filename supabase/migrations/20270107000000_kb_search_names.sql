-- Keyword search that knows a name when it sees one.
--
-- FOUND IN A UI TEST (2026-12-20): an agent was asked what NOTEBOOK_EGRESS_MODE
-- does, over a handbook of 3,441 passages in which ONE names that setting. It
-- answered with a value the handbook does not give. Text search stores the name
-- as three ordinary words, and the question's other words are ordinary too, so
-- six passages that merely repeat "notebook", "mode" and "value" ranked above
-- the one that has the name, and the answer reads four of this list.
--
-- A word of the question that is joined by _ . / : # or - (a setting, a part
-- number, a clause, a file) is now also looked for whole, its parts side by side
-- in that order, and counts by its own rarity like any other word. The name in
-- one passage of thousands outweighs every common word in the question.
--
-- Nothing else changes: the same arguments and columns, the same limits, and a
-- question with no such name is searched as before.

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

  -- The names in the question first, at most six, then its own words, longest
  -- first, at most twelve. How many passages hold each is counted up to the
  -- limit and no further.
  FOR w IN
    (SELECT DISTINCT n.q
     FROM (
       SELECT phraseto_tsquery('english', m[1]) AS q
       FROM regexp_matches(
         coalesce(query_text, ''),
         '([[:alnum:]]+(?:[_./:#-]+[[:alnum:]]+)+)', 'g'
       ) WITH ORDINALITY AS f(m, at)
       ORDER BY f.at
       LIMIT 6
     ) n
     -- One word is already among the words below; none is nothing to search.
     WHERE numnode(n.q) > 1)
    UNION ALL
    -- A cast, not to_tsquery: the word is already as it is stored, and parsing
    -- "cost-plus" or "52.212" a second time would split it.
    (SELECT ('''' || replace(replace(t.lexeme, '\', '\\'), '''', '''''') || '''')::tsquery AS q
     FROM unnest(to_tsvector('english', coalesce(query_text, ''))) AS t
     ORDER BY length(t.lexeme) DESC, t.lexeme
     LIMIT 12)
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

NOTIFY pgrst, 'reload schema';
