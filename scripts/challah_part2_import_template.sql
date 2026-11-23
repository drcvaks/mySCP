-- Approved English Challah Part 2: 31 Notes, 13 Q&A, 116 directional links.
-- Upload the six content-addressed assets first. No packets, quizzes or Part 1 rows are changed.
begin;
lock table public.content_chunks, public.content_chunk_links in share row exclusive mode;
do $hc2_import$
declare
  payload jsonb := $hc2_payload$__PAYLOAD__$hc2_payload$::jsonb;
  conflicts text;
  inserted_chunks integer;
  inserted_links integer;
begin
  if not exists (select 1 from public.learning_programs where id='winter-5787') then
    raise exception 'Winter 5787 is not configured';
  end if;
  if payload->>'program' is distinct from 'winter-5787'
    or payload->>'workbook' is distinct from 'Hafrashas Challah Part 2'
    or jsonb_array_length(payload->'chunks') <> 44
    or jsonb_array_length(payload->'links') <> 116
    or jsonb_array_length(payload->'assets') <> 6 then
    raise exception 'Invalid Part 2 payload';
  end if;
  if (select count(distinct r->>'chunk_code') from jsonb_array_elements(payload->'chunks') r) <> 44
    or (select count(*) from jsonb_array_elements(payload->'chunks') r where r->>'source_type'='notes') <> 31
    or (select count(*) from jsonb_array_elements(payload->'chunks') r where r->>'source_type'='qa') <> 13
    or exists (
      select 1 from jsonb_array_elements(payload->'chunks') r
      where not coalesce(r->>'program_id'='winter-5787' and r->>'language'='en'
        and r->>'workbook_title'='Hafrashas Challah Part 2'
        and ((r->>'source_type'='notes' and r->>'chunk_code' ~ '^HC2-[H-L][1-9][0-9]*$')
          or (r->>'source_type'='qa' and r->>'chunk_code' ~ '^HC2-Q([1-9]|1[0-3])$'))
        and r->'content_document'->>'version'='1'
        and r->'content_document'->>'language'='en',false)
    ) then raise exception 'The import contains invalid or out-of-scope chunks'; end if;
  if exists (
    select 1 from jsonb_array_elements(payload->'chunks') r
    where r->>'source_type'='notes' and not coalesce(
      (r->>'official_shiur_number')::int=case r->>'section_key' when 'H' then 5 when 'I' then 5 when 'J' then 6 when 'K' then 6 when 'L' then 7 end,false)
  ) then raise exception 'Invalid Part 2 pace mapping'; end if;
  if exists (
    select 1 from jsonb_array_elements(payload->'chunks') r where r->>'source_type'='qa'
      and (not exists (select 1 from jsonb_array_elements(r->'content_document'->'blocks') b where b->>'kind'='question')
        or not exists (select 1 from jsonb_array_elements(r->'content_document'->'blocks') b where b->>'kind'='answer'))
  ) then raise exception 'Q&A question or answer is missing'; end if;
  if exists (
    select 1 from jsonb_array_elements(payload->'links') l
    left join jsonb_array_elements(payload->'chunks') p on p->>'chunk_code'=l->>'parent'
    left join jsonb_array_elements(payload->'chunks') r on r->>'chunk_code'=l->>'related'
    where p is null or r is null or not coalesce(
      (l->>'relation_type'='related_qa' and p->>'source_type'='notes' and r->>'source_type'='qa')
      or (l->>'relation_type'='related_note' and p->>'source_type'='qa' and r->>'source_type'='notes'),false)
  ) then raise exception 'Invalid or unresolved Part 2 links'; end if;
  if (select count(distinct l) from jsonb_array_elements(payload->'links') l) <> 116 then
    raise exception 'Duplicate Part 2 links';
  end if;
  if not exists (select 1 from storage.buckets where id='official-learning-materials' and not public) then
    raise exception 'The private official-materials bucket is missing';
  end if;
  if exists (
    select 1 from jsonb_array_elements(payload->'assets') a where not exists (
      select 1 from storage.objects o where o.bucket_id='official-learning-materials' and o.name=a->>'storagePath')
  ) then raise exception 'Official images are missing. Run the Part 2 asset upload first.'; end if;

  -- Unchanged reimports are a no-op. Existing different content is never overwritten.
  select string_agg(existing.chunk_code, ', ' order by existing.chunk_code) into conflicts
  from public.content_chunks existing
  join jsonb_array_elements(payload->'chunks') r on existing.chunk_code=r->>'chunk_code'
  where not (to_jsonb(existing) @> r);
  if conflicts is not null then
    raise exception 'Existing Part 2 content differs: %. No records changed; review before replacing.', conflicts;
  end if;
  insert into public.content_chunks (
    program_id, language, chunk_code, source_type, siman, workbook_title, section_key, section_title,
    chunk_title, chunk_summary, content_markdown, content_document, sort_order, official_shiur_number,
    estimated_minutes, difficulty, tags, source_file_name, source_start_page, source_end_page, is_selectable
  )
  select program_id, language, chunk_code, source_type, siman, workbook_title, section_key, section_title,
    chunk_title, chunk_summary, content_markdown, content_document, sort_order, official_shiur_number,
    estimated_minutes, difficulty, tags, source_file_name, source_start_page, source_end_page, is_selectable
  from jsonb_to_recordset(payload->'chunks') as r (
    program_id text, language text, chunk_code text, source_type public.content_source_type,
    siman text, workbook_title text, section_key text, section_title text, chunk_title text, chunk_summary text,
    content_markdown text, content_document jsonb, sort_order integer, official_shiur_number smallint,
    estimated_minutes smallint, difficulty public.content_difficulty, tags text[], source_file_name text,
    source_start_page integer, source_end_page integer, is_selectable boolean
  )
  on conflict(chunk_code) do nothing;
  get diagnostics inserted_chunks = row_count;
  insert into public.content_chunk_links(parent_chunk_id,related_chunk_id,relation_type)
  select parent.id,related.id,l->>'relation_type'
  from jsonb_array_elements(payload->'links') l
  join public.content_chunks parent on parent.chunk_code=l->>'parent' and parent.program_id='winter-5787'
  join public.content_chunks related on related.chunk_code=l->>'related' and related.program_id='winter-5787'
  on conflict(parent_chunk_id,related_chunk_id,relation_type) do nothing;
  get diagnostics inserted_links = row_count;
  raise notice 'Part 2 import complete: % new chunks, % new links. Identical existing rows were retained.', inserted_chunks, inserted_links;
end;
$hc2_import$;
commit;
select count(*) as part2_chunks,
  count(*) filter(where source_type='notes') as notes,
  count(*) filter(where source_type='qa') as qa
from public.content_chunks where program_id='winter-5787' and workbook_title='Hafrashas Challah Part 2';
