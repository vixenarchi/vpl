-- The theme (paper / ink / comic) was only in localStorage, and every app is
-- its own origin: switching to dark in vn left vr light. It now rides with the
-- account, next to the language.
alter table public.user_settings
  add column if not exists theme text;
alter table public.user_settings
  drop constraint if exists user_settings_theme_len;
alter table public.user_settings
  add constraint user_settings_theme_len check (theme is null or char_length(theme) between 2 and 8);
