-- Run only after BOTH source-only packages have been imported into this project.
-- No schema, permissions, Notes/Q&A wording, packet contents or existing source images are changed.
begin;
lock table public.content_chunks, public.content_chunk_links in share row exclusive mode;
do $source_links$
declare
  payload jsonb := $source_payload$__PAYLOAD__$source_payload$::jsonb;
  old57 jsonb;
  id57 uuid;
  added integer;
begin
  if payload->>'program'<>'winter-5787' or jsonb_array_length(payload->'chunks')<>103
    or jsonb_array_length(payload->'links')<>281 or jsonb_array_length(payload->'assets')<>103
    or (select count(distinct c->>'chunk_code') from jsonb_array_elements(payload->'chunks') c)<>103
    then raise exception 'Unexpected source import manifest'; end if;
  if not exists(select 1 from public.learning_programs where id='winter-5787' and not archived)
    then raise exception 'Winter 5787 is unavailable'; end if;
  if not exists(select 1 from storage.buckets where id=payload->>'bucket' and not public)
    or exists(select 1 from jsonb_array_elements(payload->'assets') a where not exists(
      select 1 from storage.objects o where o.bucket_id=payload->>'bucket' and o.name=a->>'storagePath'
        and (o.metadata->>'size')::bigint=(a->>'bytes')::bigint and o.metadata->>'mimetype'=a->>'contentType'))
    then raise exception 'Source images are not completely uploaded'; end if;
  if exists(select 1 from jsonb_array_elements(payload->'chunks') incoming
    left join public.content_chunks existing on existing.chunk_code=incoming->>'chunk_code'
    where existing.id is null or not (to_jsonb(existing) @> incoming))
    then raise exception 'Source rows are missing or differ from the approved package. No links changed.'; end if;
  if exists(select 1 from jsonb_array_elements(payload->'references') incoming
    left join public.content_chunks existing on existing.chunk_code=incoming->>'chunk_code'
    where existing.id is null or not (to_jsonb(existing) @> incoming) or not existing.is_selectable)
    then raise exception 'An existing Notes/Q&A reference is missing, unavailable or belongs to a different program/language/workbook'; end if;
  select id,to_jsonb(c) into id57,old57 from public.content_chunks c where chunk_code='HC1-S57';
  if id57 is null or not (old57 @> (payload->'source57Before') or old57 @> (payload->'source57After'))
    then raise exception 'Source 57 differs from the reviewed original; no replacement permitted'; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id=payload->>'bucket'
      and o.name=old57->'content_document'->'blocks'->0->>'storagePath')
    then raise exception 'Existing source 57 image is missing'; end if;
  if exists(select 1 from jsonb_array_elements(payload->'links') l
    left join public.content_chunks p on p.chunk_code=l->>'parent'
    left join public.content_chunks r on r.chunk_code=l->>'related'
    where p.id is null or r.id is null or p.program_id<>'winter-5787' or r.program_id<>'winter-5787'
      or p.language<>'en' or r.language<>'en' or not coalesce(
        (l->>'relation_type'='related_source' and p.source_type::text in ('notes','qa') and r.source_type::text='source')
        or (l->>'relation_type'='related_note' and p.source_type::text='source' and r.source_type::text='notes'),false))
    then raise exception 'Invalid, unresolved or cross-program/language source link'; end if;
  if (select count(distinct l) from jsonb_array_elements(payload->'links') l)<>281
    or not (payload->'links' @> '[{"parent":"HC2-H2","related":"HC1-S57","relation_type":"related_source"},{"parent":"HC1-S57","related":"HC2-H2","relation_type":"related_note"}]'::jsonb)
    then raise exception 'Duplicate links or missing source 57 connection'; end if;

  -- Preserve source 57's primary key, original scan, wording and file/page provenance.
  update public.content_chunks c set
    siman=x.siman,workbook_title=x.workbook_title,section_key=x.section_key,section_title=x.section_title,
    chunk_summary=x.chunk_summary,sort_order=x.sort_order,official_shiur_number=x.official_shiur_number,tags=x.tags
  from jsonb_to_record(payload->'source57After') x(siman text,workbook_title text,section_key text,section_title text,
    chunk_summary text,sort_order integer,official_shiur_number smallint,tags text[])
  where c.id=id57 and not (to_jsonb(c) @> (payload->'source57After'));
  insert into public.content_chunk_links(parent_chunk_id,related_chunk_id,relation_type)
  select p.id,r.id,l->>'relation_type' from jsonb_array_elements(payload->'links') l
  join public.content_chunks p on p.chunk_code=l->>'parent'
  join public.content_chunks r on r.chunk_code=l->>'related'
  on conflict(parent_chunk_id,related_chunk_id,relation_type) do nothing;
  get diagnostics added = row_count;
  if exists(select 1 from jsonb_array_elements(payload->'links') l where not exists(
    select 1 from public.content_chunk_links j join public.content_chunks p on p.id=j.parent_chunk_id
    join public.content_chunks r on r.id=j.related_chunk_id
    where p.chunk_code=l->>'parent' and r.chunk_code=l->>'related' and j.relation_type=l->>'relation_type'))
    then raise exception 'Source link verification failed'; end if;
  raise notice 'Verified 103 new sources and all 281 links (% newly added). Existing source 57 linked to H2 and placed in Part 2.',added;
end;
$source_links$;
commit;
select c.workbook_title,count(*) as sources
from public.content_chunks c where c.program_id='winter-5787' and c.language='en' and c.source_type::text='source'
  and c.workbook_title in ('Hafrashas Challah Part 2','Hafrashas Challah Part 3')
group by c.workbook_title order by c.workbook_title;
select p.chunk_code as parent,r.chunk_code as related,j.relation_type
from public.content_chunk_links j join public.content_chunks p on p.id=j.parent_chunk_id
join public.content_chunks r on r.id=j.related_chunk_id
where p.chunk_code='HC1-S57' or r.chunk_code='HC1-S57' order by parent,related;
