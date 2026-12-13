-- A person's first and last name: at most 50 characters each; their
-- organization: at most 100.
--
-- Nothing bounded them. The welcome dialog and the Account page took any
-- length, and profiles is written straight from the browser under its owner's
-- policy, so a client could store a name of any size. The name is the
-- dashboard's greeting, the sidebar's account menu, a row in the IAM user
-- list and the actor in the audit log, so a long one ran across all of them.
-- Both forms now stop at these numbers and check what a name may hold
-- (src/lib/personName.ts); SCIM tidies and cuts an identity provider's names
-- to them before storing (src/lib/scim.ts). char_length counts characters, so
-- a Devanagari vowel sign or an accent is one.
--
-- display_name is left as it is: the signup trigger fills it from the
-- provider's full name or the email, and a limit there could fail a signup.

-- Existing values are fixed first, so the constraints can be validated rather
-- than added NOT VALID (a NOT VALID check still applies to every later UPDATE
-- of an old row, so a long-named person could no longer save their profile at
-- all). A long value is cut and its end trimmed; if nothing visible is left it
-- becomes NULL, and for a name the welcome dialog then asks for it again.
UPDATE public.profiles
SET first_name = NULLIF(btrim(left(first_name, 50)), '')
WHERE char_length(first_name) > 50;

UPDATE public.profiles
SET last_name = NULLIF(btrim(left(last_name, 50)), '')
WHERE char_length(last_name) > 50;

UPDATE public.profiles
SET organization = NULLIF(btrim(left(organization, 100)), '')
WHERE char_length(organization) > 100;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_first_name_max_length,
  DROP CONSTRAINT IF EXISTS profiles_last_name_max_length,
  DROP CONSTRAINT IF EXISTS profiles_organization_max_length;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_first_name_max_length CHECK (char_length(first_name) <= 50),
  ADD CONSTRAINT profiles_last_name_max_length CHECK (char_length(last_name) <= 50),
  ADD CONSTRAINT profiles_organization_max_length CHECK (char_length(organization) <= 100);
