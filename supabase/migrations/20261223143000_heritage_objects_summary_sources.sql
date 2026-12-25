-- References for summary_lv, kept beside the text instead of inside it.
-- Already applied to the dev project (heritage_objects_summary_sources).
-- Each entry: {"n": 1, "title": "...", "url": "https://..." | null,
-- "accessed_on": "YYYY-MM-DD" | null, "note": "..." | null}; n matches the
-- [n] markers in summary_lv.

alter table public.heritage_objects
  add column if not exists summary_sources jsonb not null default '[]'::jsonb;

alter table public.heritage_objects
  drop constraint if exists heritage_objects_summary_sources_is_array;
alter table public.heritage_objects
  add constraint heritage_objects_summary_sources_is_array
  check (jsonb_typeof(summary_sources) = 'array');

comment on column public.heritage_objects.summary_sources is
  'Apraksta (summary_lv) atsauces: [{n, title, url, accessed_on, note}]. n atbilst [n] apraksta tekstā; url ir null, ja avotam nav saites. Pašā summary_lv saites neraksta.';
