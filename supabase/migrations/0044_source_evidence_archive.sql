-- Keeping the document a figure came from, not only its checksum.
--
-- crop_economic_evidence has stored source_checksum since 0041, but nothing
-- ever checked it against real bytes — it was an assertion in the JSON a
-- human typed, not a verified fact. And even a correct checksum proves a
-- byte count matched; it cannot show a farmer or an auditor what the number
-- actually was a year later, once the publisher's page has moved on or the
-- certificate has lapsed again.
--
-- 'source-evidence' holds the original file the importer verified against.
-- No service but this one writes to it, and the key is the checksum itself —
-- the same document imported twice lands on the same object rather than a
-- duplicate, and the path is reconstructable from the row alone.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'source-evidence',
  'source-evidence',
  false,
  26214400, -- 25 MB: a state cost-study PDF, not a video.
  array[
    'application/pdf',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv'
  ]
)
on conflict (id) do nothing;

alter table public.crop_economic_evidence
  add column if not exists source_path text;

comment on column public.crop_economic_evidence.source_path is
  'Path in the source-evidence bucket, set once the importer has verified '
  'source_checksum against the actual file and archived it. Null for a row '
  'imported before this column existed, or whose document was not supplied.';
