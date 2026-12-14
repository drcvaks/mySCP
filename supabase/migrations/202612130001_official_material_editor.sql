-- Corrections only: stable chunk IDs, language records, links and assets are never replaced.
begin;
create table private.official_material_revisions (
  id uuid primary key default gen_random_uuid(),
  chunk_id uuid not null references public.content_chunks(id) on delete restrict,
  language text not null check(language in ('en','he')),
  edited_by uuid not null references public.profiles(id),
  edited_at timestamptz not null default now(),
  reason text not null,
  before_state jsonb not null,
  after_state jsonb not null
);
alter table private.official_material_revisions enable row level security;
revoke all on private.official_material_revisions from public,anon,authenticated;
create index official_material_revision_history on private.official_material_revisions(chunk_id,language,edited_at desc);

create function private.validate_official_correction_blocks(old_blocks jsonb,new_blocks jsonb)
returns void language plpgsql set search_path='' as $$
declare i integer; j integer; a jsonb; b jsonb; s jsonb; t jsonb; prop text;
begin
  if jsonb_typeof(new_blocks) is distinct from 'array' or jsonb_array_length(old_blocks)<>jsonb_array_length(new_blocks)
    then raise exception 'Paragraphs, images and footnotes cannot be added or removed in the correction editor'; end if;
  for i in 0..jsonb_array_length(old_blocks)-1 loop
    a:=old_blocks->i; b:=new_blocks->i;
    if a->>'kind'='image' then
      if a is distinct from b then raise exception 'Images must remain unchanged'; end if;
      continue;
    end if;
    if (a-array['spans','text','rtl','alignment']) is distinct from (b-array['spans','text','rtl','alignment'])
      or jsonb_typeof(b->'spans') is distinct from 'array'
      or jsonb_array_length(a->'spans')<>jsonb_array_length(b->'spans') then
      raise exception 'Keep paragraph structure, numbering, indents, tabs and links unchanged';
    end if;
    if (b ? 'rtl' and jsonb_typeof(b->'rtl')<>'boolean') or
      (b ? 'alignment' and not coalesce(b->>'alignment' in ('left','right','center'),false)) then
      raise exception 'Invalid paragraph direction or alignment'; end if;
    for j in 0..jsonb_array_length(a->'spans')-1 loop
      s:=a->'spans'->j; t:=b->'spans'->j;
      if s ? 'footnote' then
        if s is distinct from t then raise exception 'Footnote reference markers must remain unchanged'; end if;
      elsif (s-array['text','bold','italic','underline']) is distinct from (t-array['text','bold','italic','underline']) then
        raise exception 'Keep text links, colors and reference metadata unchanged';
      end if;
      if jsonb_typeof(t->'text') is distinct from 'string' or length(t->>'text')>20000 then raise exception 'Invalid text'; end if;
      foreach prop in array array['bold','italic','underline'] loop
        if t ? prop and jsonb_typeof(t->prop)<>'boolean' then raise exception 'Invalid text formatting'; end if;
      end loop;
    end loop;
    if b ? 'text' and b->>'text' is distinct from (select coalesce(string_agg(value->>'text','' order by ord),'') from jsonb_array_elements(b->'spans') with ordinality x(value,ord)) then
      raise exception 'Paragraph text must match its formatted text'; end if;
  end loop;
end;
$$;

create function private.validate_official_correction(old_doc jsonb,new_doc jsonb)
returns void language plpgsql set search_path='' as $$
declare i integer; a jsonb; b jsonb;
begin
  if old_doc is null or jsonb_typeof(new_doc) is distinct from 'object' or octet_length(new_doc::text)>2097152
    or (old_doc-array['blocks','footnotes']) is distinct from (new_doc-array['blocks','footnotes'])
    or jsonb_typeof(new_doc->'footnotes') is distinct from 'array'
    or jsonb_array_length(old_doc->'footnotes')<>jsonb_array_length(new_doc->'footnotes') then
    raise exception 'Keep the document language, metadata and footnote structure unchanged'; end if;
  perform private.validate_official_correction_blocks(old_doc->'blocks',new_doc->'blocks');
  for i in 0..jsonb_array_length(old_doc->'footnotes')-1 loop
    a:=old_doc->'footnotes'->i; b:=new_doc->'footnotes'->i;
    if (a-'blocks') is distinct from (b-'blocks') then raise exception 'Footnote IDs must remain unchanged'; end if;
    perform private.validate_official_correction_blocks(a->'blocks',b->'blocks');
  end loop;
end;
$$;

create function private.official_correction_markdown(doc jsonb)
returns text language plpgsql set search_path='' as $$
declare b jsonb; s jsonb; n jsonb; line text; piece text; result text:='';
begin
  for b in select value from jsonb_array_elements(doc->'blocks') loop
    if b->>'kind'='image' then
      line:='![' || coalesce(b->>'alt','Image') || '](' || coalesce('storage://' || 'official-learning-materials/' || (b->>'storagePath'),b->>'uri','') || ')';
    else
      line:='';
      for s in select value from jsonb_array_elements(b->'spans') loop
        piece:=s->>'text';
        if s ? 'footnote' then piece:='[^' || (s->>'footnote') || ']';
        else
          if coalesce((s->>'bold')::boolean,false) then piece:='**' || piece || '**'; end if;
          if coalesce((s->>'italic')::boolean,false) then piece:='*' || piece || '*'; end if;
          if coalesce((s->>'underline')::boolean,false) then piece:='<u>' || piece || '</u>'; end if;
          if s ? 'href' then piece:='[' || piece || '](' || (s->>'href') || ')'; end if;
        end if;
        line:=line || piece;
      end loop;
      if coalesce(b->>'marker','')<>'' then line:=(b->>'marker') || ' ' || line; end if;
    end if;
    result:=result || case when result='' then '' else E'\n\n' end || line;
  end loop;
  for n in select value from jsonb_array_elements(doc->'footnotes') loop
    result:=result || E'\n\n[^' || (n->>'id') || ']: ' || private.official_correction_markdown(jsonb_build_object('blocks',n->'blocks','footnotes','[]'::jsonb));
  end loop;
  return result;
end;
$$;

create function private.official_correction_question(question_doc jsonb,old_doc jsonb,new_doc jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare result jsonb:=question_doc; i integer; j integer; at_index integer; b jsonb; n jsonb; a jsonb;
  old_span jsonb; qspan jsonb; new_span jsonb; suffix text; spans jsonb; replacement jsonb; synced integer[]:='{}';
begin
  if question_doc is null then return null; end if;
  for i in 0..jsonb_array_length(question_doc->'blocks')-1 loop
    b:=question_doc->'blocks'->i;
    select ord::integer-1 into at_index from jsonb_array_elements(old_doc->'blocks') with ordinality x(value,ord)
      where value=b or (value->>'kind'='question' and b->>'kind'='question' and (
        (coalesce(value->>'marker','')<>'' and value->'marker'=b->'marker') or
        (value->'paragraph'=b->'paragraph' and value->'xmlIndex' is not distinct from b->'xmlIndex')))
      order by ord limit 1;
    if at_index is null then continue; end if;
    a:=old_doc->'blocks'->at_index; n:=new_doc->'blocks'->at_index;
    if a=n then continue; end if;
    if a=b then replacement:=n;
    else
      -- Hebrew question-only sheets append answer blanks to the final text run.
      -- Retain those blanks and their separate paragraphs, while syncing the question itself.
      if jsonb_array_length(a->'spans')<>jsonb_array_length(b->'spans') then raise exception 'Question-only layout needs review before this correction can be saved'; end if;
      spans:='[]'::jsonb;
      for j in 0..jsonb_array_length(a->'spans')-1 loop
        old_span:=a->'spans'->j; qspan:=b->'spans'->j; new_span:=n->'spans'->j;
        suffix:=substring(qspan->>'text' from length(old_span->>'text')+1);
        if left(qspan->>'text',length(old_span->>'text')) is distinct from old_span->>'text' or suffix !~ '^[[:space:]_]*$' then
          raise exception 'Question-only layout needs review before this correction can be saved'; end if;
        spans:=spans || jsonb_build_array(qspan || new_span || jsonb_build_object('text',(new_span->>'text') || suffix));
      end loop;
      replacement:=b || jsonb_build_object('spans',spans);
      if b ? 'text' then replacement:=jsonb_set(replacement,'{text}',to_jsonb((select string_agg(value->>'text','' order by ord) from jsonb_array_elements(spans) with ordinality x(value,ord)))); end if;
      if n ? 'rtl' then replacement:=jsonb_set(replacement,'{rtl}',n->'rtl'); end if;
      if n ? 'alignment' then replacement:=jsonb_set(replacement,'{alignment}',n->'alignment'); end if;
    end if;
    result:=jsonb_set(result,array['blocks',i::text],replacement);
    synced:=array_append(synced,at_index);
  end loop;
  for i in 0..jsonb_array_length(old_doc->'blocks')-1 loop
    if old_doc->'blocks'->i->>'kind'='question' and old_doc->'blocks'->i is distinct from new_doc->'blocks'->i
      and not (i=any(synced)) then raise exception 'Question-only layout needs review before this correction can be saved'; end if;
  end loop;
  for i in 0..jsonb_array_length(question_doc->'footnotes')-1 loop
    select value into n from jsonb_array_elements(new_doc->'footnotes') where value->'id'=question_doc->'footnotes'->i->'id';
    if n is not null then result:=jsonb_set(result,array['footnotes',i::text],n); end if;
  end loop;
  return result;
end;
$$;

create function public.official_material_editor(action text,target_id uuid default null,selected_language text default 'en',payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.content_chunks%rowtype; t public.content_chunk_translations%rowtype; state jsonb; next_state jsonb;
  fingerprint text; result jsonb; revision private.official_material_revisions%rowtype; qdoc jsonb;
begin
  if not coalesce(private.is_global_admin(),false) then raise exception 'Only a Global Admin can edit official material'; end if;
  if selected_language not in ('en','he') or selected_language is null then raise exception 'Choose English or Hebrew'; end if;
  if action='list' then
    select coalesce(jsonb_agg(jsonb_build_object('id',lib.id,'code',lib.chunk_code,'title',lib.chunk_title,'section',lib.section_key,
      'section_title',lib.section_title,'workbook',lib.workbook_title,'program_id',lib.program_id,'source_type',lib.source_type,
      'has_hebrew',exists(select 1 from public.content_chunk_translations tr where tr.chunk_id=lib.id and tr.language='he'))
      order by lib.program_id,lib.workbook_title,lib.sort_order,lib.chunk_code),'[]'::jsonb) into result
      from public.content_chunks lib where lib.source_type in ('notes','qa');
    return result;
  end if;
  select * into c from public.content_chunks where id=target_id for update;
  if not found or c.source_type not in ('notes','qa') then raise exception 'Choose an existing Notes or Q&A chunk'; end if;
  if selected_language='he' then
    select * into t from public.content_chunk_translations where chunk_id=c.id and language='he' for update;
    if not found then raise exception 'This chunk has no Hebrew version. English will not be substituted'; end if;
    state:=jsonb_build_object('title',t.chunk_title,'summary',coalesce(t.chunk_summary,''),'document',t.content_document);
    fingerprint:=md5(to_jsonb(t)::text);
  else
    state:=jsonb_build_object('title',c.chunk_title,'summary',coalesce(c.chunk_summary,''),'document',c.content_document);
    if c.content_document is null then state:=state || jsonb_build_object('markdown',c.content_markdown); end if;
    fingerprint:=md5(to_jsonb(c)::text);
  end if;
  if action='get' then
    return jsonb_build_object('id',c.id,'code',c.chunk_code,'language',selected_language,'state',state,'token',fingerprint);
  elsif action='history' then
    select coalesce(jsonb_agg(to_jsonb(r) order by r.edited_at desc,r.id),'[]'::jsonb) into result from (
      select id,edited_by,edited_at,reason from private.official_material_revisions where chunk_id=c.id and language=selected_language order by edited_at desc,id limit 30
    ) r;
    return result;
  elsif action='revision' then
    select * into revision from private.official_material_revisions where id=(payload->>'revision_id')::uuid and chunk_id=c.id and language=selected_language;
    if not found then raise exception 'Revision not found'; end if;
    return revision.before_state;
  elsif action<>'save' then raise exception 'Unknown editor action'; end if;
  if not coalesce(payload->'acknowledged'='true'::jsonb,false) then raise exception 'Confirm that existing published packets will also change'; end if;
  if payload->>'token' is distinct from fingerprint then raise exception 'This material changed since you opened it. Reload before saving'; end if;
  if not coalesce(jsonb_typeof(payload->'reason')='string' and length(trim(payload->>'reason')) between 1 and 500,false) then raise exception 'Enter a correction reason (up to 500 characters)'; end if;
  next_state:=payload->'state';
  if jsonb_typeof(next_state) is distinct from 'object' or next_state-array['title','summary','document','markdown']<>'{}'::jsonb
    or not coalesce(jsonb_typeof(next_state->'title')='string' and length(trim(next_state->>'title')) between 1 and 300
      and jsonb_typeof(next_state->'summary')='string' and length(next_state->>'summary')<=4000,false) then raise exception 'Invalid title or summary'; end if;
  if c.content_document is null and selected_language='en' then
    if next_state->'document' is distinct from 'null'::jsonb or not coalesce(jsonb_typeof(next_state->'markdown')='string'
      and length(trim(next_state->>'markdown')) between 1 and 200000,false) then raise exception 'Keep the legacy Markdown format'; end if;
  else
    if next_state ? 'markdown' then raise exception 'Rich material must retain its formatted document'; end if;
    perform private.validate_official_correction(state->'document',next_state->'document');
  end if;
  if next_state=state then return public.official_material_editor('get',c.id,selected_language); end if;
  insert into private.official_material_revisions(chunk_id,language,edited_by,reason,before_state,after_state)
    values(c.id,selected_language,auth.uid(),trim(payload->>'reason'),state,next_state);
  if selected_language='he' then
    qdoc:=private.official_correction_question(t.question_document,t.content_document,next_state->'document');
    update public.content_chunk_translations set chunk_title=next_state->>'title',chunk_summary=nullif(next_state->>'summary',''),
      content_document=next_state->'document',content_markdown=private.official_correction_markdown(next_state->'document'),
      question_document=qdoc,approved_hash=encode(sha256(convert_to(next_state::text,'UTF8')),'hex'),updated_at=clock_timestamp()
      where id=t.id;
  else
    update public.content_chunks set chunk_title=next_state->>'title',chunk_summary=nullif(next_state->>'summary',''),
      content_document=nullif(next_state->'document','null'::jsonb),content_markdown=case when c.content_document is null then next_state->>'markdown' else private.official_correction_markdown(next_state->'document') end,updated_at=clock_timestamp()
      where id=c.id;
  end if;
  return public.official_material_editor('get',c.id,selected_language);
end;
$$;
revoke all on function private.validate_official_correction_blocks(jsonb,jsonb),private.validate_official_correction(jsonb,jsonb),
  private.official_correction_markdown(jsonb),private.official_correction_question(jsonb,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.official_material_editor(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.official_material_editor(text,uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
