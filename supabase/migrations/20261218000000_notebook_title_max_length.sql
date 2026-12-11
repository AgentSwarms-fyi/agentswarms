-- Notebook titles: at most 120 characters, as agent, swarm and knowledge-base
-- names are (20261130000000_names_max_length).
--
-- Nothing bounded them: the editor's title box took any length, and the table
-- is written straight from the browser under its owner's FOR ALL policy, so a
-- client could store a title of any size. The notebook list shows a title in
-- full, so a long one made its card as tall as the page, and every list that
-- loads notebooks (workflow steps, search, favourites) carried it. The
-- editor's box now stops at the same number (NAME_MAX_LENGTH in
-- src/lib/visibleName.ts), and an import from git cuts to it instead of to
-- 200. char_length counts characters, so an emoji is one.

-- Existing titles are fixed first, so the constraint can be validated rather
-- than added NOT VALID (a NOT VALID check still applies to every later UPDATE
-- of an old row, so a long-titled notebook could no longer be saved at all).
-- A long title is cut to 120; if what is left is blank (a title that began
-- with 120 spaces), it gets the title the editor gives a blank one. The
-- updated_at trigger marks only these notebooks changed: their title was.
UPDATE public.user_python_notebooks
SET title = CASE
  WHEN left(title, 120) ~ '\S' THEN left(title, 120)
  ELSE 'Untitled notebook'
END
WHERE char_length(title) > 120;

ALTER TABLE public.user_python_notebooks
  DROP CONSTRAINT IF EXISTS user_python_notebooks_title_max_length;
ALTER TABLE public.user_python_notebooks
  ADD CONSTRAINT user_python_notebooks_title_max_length CHECK (char_length(title) <= 120);
