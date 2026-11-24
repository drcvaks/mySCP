-- Reviewed JSON imports only. Does not modify existing library content or publish chaburah packets.
begin;
create table public.content_import_batches (
  id uuid primary key default gen_random_uuid(),
  package_hash text not null unique,
  package jsonb not null,
  status text not null default 'draft' check(status in ('draft','imported','discarded')),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  receipt jsonb
);
alter table public.content_import_batches enable row level security;
revoke all on public.content_import_batches from public,anon,authenticated;
grant select on public.content_import_batches to authenticated;
create policy content_import_admin_read on public.content_import_batches for select to authenticated
using(private.is_global_admin());

create function private.validate_content_import_document(doc jsonb, assets jsonb)
returns void language plpgsql set search_path='' as $$
declare b jsonb; s jsonb; n jsonb; prop text; all_blocks jsonb; ids text[]:='{}';
begin
  if not coalesce(jsonb_typeof(doc)='object' and doc->>'version'='1' and doc->>'language'='en'
    and jsonb_typeof(doc->'blocks')='array' and jsonb_typeof(doc->'footnotes')='array',false) then
    raise exception 'Invalid English rich document';
  end if;
  if jsonb_array_length(doc->'blocks') not between 1 and 2000 or jsonb_array_length(doc->'footnotes')>200 then
    raise exception 'Document exceeds block or footnote limits';
  end if;
  all_blocks:=doc->'blocks';
  for n in select value from jsonb_array_elements(doc->'footnotes') loop
    if not coalesce(jsonb_typeof(n->'id')='number' and n->>'id' ~ '^[1-9][0-9]{0,4}$'
      and jsonb_typeof(n->'blocks')='array',false) then raise exception 'Invalid footnote'; end if;
    if n->>'id'=any(ids) or jsonb_array_length(n->'blocks') not between 1 and 100 then
      raise exception 'Duplicate or empty footnote';
    end if;
    ids:=array_append(ids,n->>'id');
    all_blocks:=all_blocks || (n->'blocks');
  end loop;
  for b in select value from jsonb_array_elements(all_blocks) loop
    if not coalesce(jsonb_typeof(b)='object' and b->>'kind' in ('paragraph','heading','list','question','answer','image'),false)
      then raise exception 'Unsupported document block'; end if;
    if b ? 'uri' then raise exception 'Images must use package assets, not external URLs'; end if;
    foreach prop in array array['paragraph','level','leadingTabs','width','height','displayWidth'] loop
      if b ? prop and not coalesce(jsonb_typeof(b->prop)='number' and b->>prop ~ '^[0-9]{1,5}$'
        and (b->>prop)::numeric between 0 and 10000,false) then raise exception 'Invalid document dimension or number'; end if;
    end loop;
    foreach prop in array array['indent','firstLine','hanging','rightIndent','defaultTabWidth'] loop
      if b ? prop and (jsonb_typeof(b->prop)<>'number' or (b->>prop)::numeric not between -500 and 2000)
        then raise exception 'Invalid paragraph layout'; end if;
    end loop;
    if b ? 'marker' and (jsonb_typeof(b->'marker')<>'string' or length(b->>'marker')>128) then raise exception 'Invalid list marker'; end if;
    if b ? 'rtl' and jsonb_typeof(b->'rtl')<>'boolean' then raise exception 'Invalid writing direction'; end if;
    if b ? 'alignment' and b->>'alignment' not in ('left','right','center') then raise exception 'Invalid alignment'; end if;
    if b ? 'tabStops' then
      if jsonb_typeof(b->'tabStops')<>'array' or jsonb_array_length(b->'tabStops')>40 then raise exception 'Invalid tab stops'; end if;
      for s in select value from jsonb_array_elements(b->'tabStops') loop
        if not coalesce(jsonb_typeof(s->'position')='number' and (s->>'position')::numeric between 0 and 2000
          and s->>'alignment' in ('left','right','center','clear','decimal','bar'),false) then raise exception 'Invalid tab stop'; end if;
      end loop;
    end if;
    if b->>'kind'='image' then
      if not exists(select 1 from jsonb_array_elements(assets) a where a->>'storagePath'=b->>'storagePath')
        or jsonb_typeof(b->'alt') is distinct from 'string' or coalesce(b->>'alt','')='' then raise exception 'Unresolved image asset'; end if;
    else
      if jsonb_typeof(b->'spans') is distinct from 'array' then raise exception 'Missing text spans'; end if;
      for s in select value from jsonb_array_elements(b->'spans') loop
        if jsonb_typeof(s->'text') is distinct from 'string' then raise exception 'Invalid text span'; end if;
        foreach prop in array array['bold','italic','underline'] loop
          if s ? prop and jsonb_typeof(s->prop)<>'boolean' then raise exception 'Invalid text formatting'; end if;
        end loop;
        if s ? 'color' and s->>'color' !~ '^#[a-fA-F0-9]{6}$' then raise exception 'Invalid text color'; end if;
        if s ? 'href' and s->>'href' !~ '^https?://' then raise exception 'Unsafe resource link'; end if;
        if s ? 'footnote' and not (s->>'footnote'=any(ids)) then raise exception 'Unresolved footnote reference'; end if;
      end loop;
    end if;
  end loop;
end;
$$;

create function private.validate_content_import(pkg jsonb)
returns void language plpgsql set search_path='' as $$
declare c jsonb; a jsonb; l jsonb; raw bytea; codes text[]:='{}'; paths text[]:='{}'; pair_keys text[]:='{}'; k text;
begin
  if octet_length(pkg::text)>12582912 then raise exception 'Package must be 12 MB or smaller'; end if;
  if not coalesce(pkg->>'format'='myscp.content-package.v1' and pkg->>'language'='en'
    and jsonb_typeof(pkg->'workbook_title')='string' and length(pkg->>'workbook_title') between 1 and 200
    and jsonb_typeof(pkg->'chunks')='array' and jsonb_typeof(pkg->'links')='array'
    and jsonb_typeof(pkg->'assets')='array',false) then raise exception 'Invalid content package format'; end if;
  if not exists(select 1 from public.learning_programs where id=pkg->>'program_id' and not archived)
    then raise exception 'Choose an available non-archived learning program'; end if;
  if jsonb_array_length(pkg->'chunks') not between 1 and 200 or jsonb_array_length(pkg->'links')>4000
    or jsonb_array_length(pkg->'assets')>200 then raise exception 'Package exceeds import limits'; end if;
  for a in select value from jsonb_array_elements(pkg->'assets') loop
    if not coalesce(a->>'sha256' ~ '^[a-f0-9]{64}$' and a->>'contentType' in ('image/png','image/jpeg','image/webp')
      and a->>'storagePath' ~ '^sha256/[a-f0-9]{64}\.(png|jpg|webp)$'
      and jsonb_typeof(a->'base64')='string' and length(a->>'base64') between 4 and 2097152
      and a->>'base64' ~ '^[A-Za-z0-9+/]+={0,2}$',false) then raise exception 'Invalid image asset'; end if;
    raw:=decode(a->>'base64','base64');
    if octet_length(raw)>1572864 or encode(sha256(raw),'hex')<>a->>'sha256'
      or a->>'storagePath'<>('sha256/' || (a->>'sha256') || (case a->>'contentType' when 'image/png' then '.png' when 'image/jpeg' then '.jpg' else '.webp' end))
      or a->>'storagePath'=any(paths) then raise exception 'Image checksum, size or path mismatch'; end if;
    if (a->>'contentType'='image/png' and encode(substring(raw from 1 for 8),'hex')<>'89504e470d0a1a0a')
      or (a->>'contentType'='image/jpeg' and encode(substring(raw from 1 for 3),'hex')<>'ffd8ff')
      or (a->>'contentType'='image/webp' and (encode(substring(raw from 1 for 4),'hex')<>'52494646'
        or encode(substring(raw from 9 for 4),'hex')<>'57454250')) then raise exception 'Image content type mismatch'; end if;
    paths:=array_append(paths,a->>'storagePath');
  end loop;
  for c in select value from jsonb_array_elements(pkg->'chunks') loop
    if c->>'chunk_code' like 'EXAMPLE-%' then raise exception 'Replace the example codes and source text before importing the template'; end if;
    foreach k in array array['program_id','language','chunk_code','source_type','siman','workbook_title','section_key',
      'section_title','chunk_title','content_markdown','source_file_name','difficulty'] loop
      if jsonb_typeof(c->k) is distinct from 'string' then raise exception 'Invalid chunk string field: %',k; end if;
    end loop;
    if jsonb_typeof(c->'chunk_summary') is distinct from 'string' and c->'chunk_summary' is distinct from 'null'::jsonb
      then raise exception 'Invalid chunk summary'; end if;
    if exists(select 1 from jsonb_object_keys(c) key where key not in
      ('program_id','language','chunk_code','source_type','siman','workbook_title','section_key','section_title','chunk_title',
       'chunk_summary','content_markdown','content_document','sort_order','official_shiur_number','estimated_minutes','difficulty',
       'tags','source_file_name','source_start_page','source_end_page','is_selectable')) then raise exception 'Unsupported chunk field'; end if;
    if not coalesce(c->>'program_id'=pkg->>'program_id' and c->>'workbook_title'=pkg->>'workbook_title'
      and c->>'siman'=pkg->>'workbook_title' and c->>'language'='en'
      and c->>'chunk_code' ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$'
      and c->>'source_type' in ('notes','qa','source')
      and length(c->>'section_key') between 1 and 30 and length(c->>'section_title') between 1 and 200
      and length(c->>'chunk_title') between 1 and 500
      and length(c->>'content_markdown') between 1 and 500000
      and length(c->>'source_file_name') between 1 and 255
      and c->>'difficulty' in ('core','advanced','practical')
      and c->'is_selectable'='true'::jsonb and jsonb_typeof(c->'tags')='array'
      and jsonb_typeof(c->'sort_order')='number' and c->>'sort_order' ~ '^[0-9]{1,8}$',false) then
      raise exception 'Invalid chunk metadata: %',coalesce(c->>'chunk_code','unknown');
    end if;
    if c->>'chunk_code'=any(codes) then raise exception 'Duplicate chunk code'; end if;
    codes:=array_append(codes,c->>'chunk_code');
    foreach k in array array['official_shiur_number','estimated_minutes'] loop
      if not(c ? k) then raise exception 'Missing shiur or duration metadata'; end if;
      if c ? k and c->k <> 'null'::jsonb and not coalesce(jsonb_typeof(c->k)='number'
        and c->>k ~ '^[1-9][0-9]{0,2}$' and (c->>k)::int<=32767,false) then raise exception 'Invalid shiur or duration'; end if;
    end loop;
    if c->'source_start_page' is distinct from 'null'::jsonb or c->'source_end_page' is distinct from 'null'::jsonb then
      raise exception 'This package version uses paragraph provenance, not page numbers';
    end if;
    if exists(select 1 from jsonb_array_elements(c->'tags') t where jsonb_typeof(t)<>'string') then raise exception 'Invalid tags'; end if;
    perform private.validate_content_import_document(c->'content_document',pkg->'assets');
    if c->>'source_type'='qa' and (
      not exists(select 1 from jsonb_array_elements(c->'content_document'->'blocks') b,jsonb_array_elements(b->'spans') s where b->>'kind'='question' and length(btrim(s->>'text'))>0)
      or not exists(select 1 from jsonb_array_elements(c->'content_document'->'blocks') b,jsonb_array_elements(b->'spans') s where b->>'kind'='answer' and length(btrim(s->>'text'))>0))
      then raise exception 'Official Q&A needs separate question and answer blocks'; end if;
  end loop;
  for l in select value from jsonb_array_elements(pkg->'links') loop
    k:=(l->>'parent') || ':' || (l->>'related') || ':' || (l->>'relation_type');
    if not coalesce(l->>'parent'=any(codes) and l->>'related'=any(codes) and l->>'parent'<>l->>'related'
      and l->>'relation_type' in ('related_qa','related_note','related_source'),false) or k=any(pair_keys) then
      raise exception 'Duplicate or unresolved package link';
    end if;
    if not exists(select 1 from jsonb_array_elements(pkg->'chunks') p,jsonb_array_elements(pkg->'chunks') r
      where p->>'chunk_code'=l->>'parent' and r->>'chunk_code'=l->>'related' and (
        (l->>'relation_type'='related_qa' and p->>'source_type'='notes' and r->>'source_type'='qa')
        or (l->>'relation_type'='related_note' and p->>'source_type' in ('qa','source') and r->>'source_type'='notes')
        or (l->>'relation_type'='related_source' and p->>'source_type' in ('notes','qa') and r->>'source_type'='source')))
      then raise exception 'Link material types do not match'; end if;
    pair_keys:=array_append(pair_keys,k);
  end loop;
end;
$$;

create function private.content_import_row_matches(existing jsonb, incoming jsonb)
returns boolean language sql immutable set search_path='' as $$
  select coalesce((select jsonb_object_agg(key,existing->key) from jsonb_object_keys(incoming) key)=incoming,false);
$$;

create function private.content_import_plan(pkg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare added integer; unchanged integer; conflicts jsonb; links_added integer;
begin
  perform private.validate_content_import(pkg);
  select count(*) filter(where existing.id is null),count(*) filter(where existing.id is not null and private.content_import_row_matches(to_jsonb(existing),c)),
    coalesce(jsonb_agg(c->>'chunk_code') filter(where existing.id is not null and not private.content_import_row_matches(to_jsonb(existing),c)),'[]')
  into added,unchanged,conflicts from jsonb_array_elements(pkg->'chunks') c
  left join public.content_chunks existing on existing.chunk_code=c->>'chunk_code';
  select count(*) into links_added from jsonb_array_elements(pkg->'links') l where not exists(
    select 1 from public.content_chunk_links j join public.content_chunks p on p.id=j.parent_chunk_id
      join public.content_chunks r on r.id=j.related_chunk_id
    where p.chunk_code=l->>'parent' and r.chunk_code=l->>'related' and j.relation_type=l->>'relation_type');
  return jsonb_build_object('new_count',added,'unchanged_count',unchanged,'conflicts',conflicts,'new_links',links_added);
end;
$$;

create function public.content_library_import(action text, target_id uuid default null, package jsonb default null, expected_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare batch public.content_import_batches; plan jsonb; fingerprint text;
begin
  if (select auth.uid()) is null or not private.is_global_admin() then raise exception 'Only a Global Admin can import official material'; end if;
  if action='list' then
    return (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
      select b.id,b.status,b.package_hash,b.created_at,b.approved_at,b.package->>'workbook_title' as workbook,b.package->>'program_id' as program_id
      from public.content_import_batches b where b.status<>'discarded' order by b.created_at desc,b.id limit 30) t);
  elsif action in ('validate','save') then
    plan:=private.content_import_plan(package);
    if action='validate' then return plan; end if;
    fingerprint:=encode(sha256(convert_to(package::text,'UTF8')),'hex');
    insert into public.content_import_batches(package_hash,package,created_by) values(fingerprint,package,auth.uid())
      on conflict(package_hash) do nothing;
    update public.content_import_batches set status='draft' where package_hash=fingerprint and status='discarded';
    select * into batch from public.content_import_batches where package_hash=fingerprint;
    return jsonb_build_object('id',batch.id,'package_hash',batch.package_hash,'status',batch.status,'plan',plan);
  elsif action not in ('get','check','approve','discard') then raise exception 'Invalid content import action'; end if;
  select * into batch from public.content_import_batches where id=target_id for update;
  if not found then raise exception 'Import draft not found'; end if;
  if action='get' then return to_jsonb(batch); end if;
  if action='discard' then
    if batch.status<>'draft' then raise exception 'Only a draft can be discarded'; end if;
    update public.content_import_batches set status='discarded' where id=batch.id;
    return jsonb_build_object('discarded',true);
  end if;
  if action='approve' and expected_hash is distinct from batch.package_hash then raise exception 'Draft changed; reload before approving'; end if;
  if batch.status='imported' and action='approve' then return batch.receipt; end if;
  if batch.status<>'draft' then raise exception 'This import is not a draft'; end if;
  if action='approve' then lock table public.content_chunks,public.content_chunk_links in share row exclusive mode; end if;
  plan:=private.content_import_plan(batch.package);
  if action='check' then return plan; end if;
  if jsonb_array_length(plan->'conflicts')>0 then raise exception 'Import blocked: existing chunk codes contain different material'; end if;
  if not exists(select 1 from storage.buckets where id='official-learning-materials' and not public)
    or exists(select 1 from jsonb_array_elements(batch.package->'assets') a where not exists(
      select 1 from storage.objects o where o.bucket_id='official-learning-materials' and o.name=a->>'storagePath'
        and (o.metadata->>'size')::bigint=octet_length(decode(a->>'base64','base64'))
        and o.metadata->>'mimetype'=a->>'contentType')) then raise exception 'Approved images have not finished uploading'; end if;
  insert into public.content_chunks(program_id,language,chunk_code,source_type,siman,workbook_title,section_key,section_title,
    chunk_title,chunk_summary,content_markdown,content_document,sort_order,official_shiur_number,estimated_minutes,difficulty,
    tags,source_file_name,source_start_page,source_end_page,is_selectable)
  select program_id,language,chunk_code,source_type,siman,workbook_title,section_key,section_title,
    chunk_title,chunk_summary,content_markdown,content_document,sort_order,official_shiur_number,estimated_minutes,difficulty,
    tags,source_file_name,source_start_page,source_end_page,is_selectable
  from jsonb_to_recordset(batch.package->'chunks') c(program_id text,language text,chunk_code text,
    source_type public.content_source_type,siman text,workbook_title text,section_key text,section_title text,
    chunk_title text,chunk_summary text,content_markdown text,content_document jsonb,sort_order integer,
    official_shiur_number smallint,estimated_minutes smallint,difficulty public.content_difficulty,tags text[],
    source_file_name text,source_start_page integer,source_end_page integer,is_selectable boolean)
  on conflict(chunk_code) do nothing;
  insert into public.content_chunk_links(parent_chunk_id,related_chunk_id,relation_type)
  select p.id,r.id,l->>'relation_type' from jsonb_array_elements(batch.package->'links') l
    join public.content_chunks p on p.chunk_code=l->>'parent'
    join public.content_chunks r on r.chunk_code=l->>'related'
  on conflict(parent_chunk_id,related_chunk_id,relation_type) do nothing;
  plan:=plan || jsonb_build_object('committed',true);
  update public.content_import_batches set status='imported',approved_by=auth.uid(),approved_at=now(),receipt=plan where id=batch.id;
  return plan;
end;
$$;
revoke all on function private.validate_content_import_document(jsonb,jsonb),private.validate_content_import(jsonb),
  private.content_import_row_matches(jsonb,jsonb),private.content_import_plan(jsonb)
  from public,anon,authenticated;
revoke all on function public.content_library_import(text,uuid,jsonb,text) from public,anon;
grant execute on function public.content_library_import(text,uuid,jsonb,text) to authenticated;
commit;
