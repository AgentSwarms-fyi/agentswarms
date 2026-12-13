-- A profile's current role and designation: at most 100 characters each; its
-- bio: at most 300.
--
-- The Account page took any length for them, and profiles is written straight
-- from the browser under its owner's policy, so a client could store any
-- size. The page now stops at these numbers and checks them
-- (src/lib/profileFields.ts). The names and organization are limited by
-- 20261221000000_profile_name_max_length; display_name is left unlimited here
-- for the reason given there (the signup trigger fills it).
--
-- Existing values are cut first, as there, so the checks are validated.
UPDATE public.profiles
SET role = NULLIF(btrim(left(role, 100)), '')
WHERE char_length(role) > 100;

UPDATE public.profiles
SET designation = NULLIF(btrim(left(designation, 100)), '')
WHERE char_length(designation) > 100;

UPDATE public.profiles
SET bio = NULLIF(btrim(left(bio, 300)), '')
WHERE char_length(bio) > 300;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_max_length,
  DROP CONSTRAINT IF EXISTS profiles_designation_max_length,
  DROP CONSTRAINT IF EXISTS profiles_bio_max_length;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_max_length CHECK (char_length(role) <= 100),
  ADD CONSTRAINT profiles_designation_max_length CHECK (char_length(designation) <= 100),
  ADD CONSTRAINT profiles_bio_max_length CHECK (char_length(bio) <= 300);
