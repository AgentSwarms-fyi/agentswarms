-- Agent Chat: a conversation whose agent asked a question waits on its person
-- (2026-12-15).
--
-- An agent in Agent Chat may end its turn on one clarifying question
-- (src/lib/askUser.ts). The chat list marks such a conversation "Waiting on
-- you" until the person replies. Messages are sealed under their owner's key,
-- so the list cannot read the question itself; the server sets this flag when
-- it saves a message (src/utils/chatHistory.functions.ts): true for a reply
-- that asked, false for any other reply and for the person's own message.
--
-- Additive: until it is applied, the chat list reads without it and shows no
-- mark, and messages save as before.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS waiting_on_user boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.conversations.waiting_on_user IS
  'The agent''s latest reply asked the person a question they have not answered yet.';
