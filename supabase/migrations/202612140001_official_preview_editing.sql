-- Selection formatting may split/merge text runs. Paragraphs and immutable run
-- metadata remain protected; the existing save, revision and permission API stays intact.
begin;
create function private.official_correction_span_signature(spans jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare s jsonb; meta jsonb; previous jsonb; result jsonb:='[]'; prop text;
begin
  if jsonb_typeof(spans) is distinct from 'array' or jsonb_array_length(spans)>10000 then raise exception 'Invalid text spans'; end if;
  for s in select value from jsonb_array_elements(spans) loop
    if jsonb_typeof(s) is distinct from 'object' or jsonb_typeof(s->'text') is distinct from 'string' or length(s->>'text')>20000 then raise exception 'Invalid text'; end if;
    foreach prop in array array['bold','italic','underline'] loop
      if s ? prop and jsonb_typeof(s->prop)<>'boolean' then raise exception 'Invalid text formatting'; end if;
    end loop;
    if s ? 'footnote' then
      result:=result || jsonb_build_array(jsonb_build_object('reference',s)); previous:=null;
    else
      meta:=s-array['text','bold','italic','underline'];
      if meta<>'{}'::jsonb and meta is distinct from previous then result:=result || jsonb_build_array(meta); end if;
      previous:=meta;
    end if;
  end loop;
  return result;
end;
$$;

create or replace function private.validate_official_correction_blocks(old_blocks jsonb,new_blocks jsonb)
returns void language plpgsql set search_path='' as $$
declare i integer; a jsonb; b jsonb;
begin
  if jsonb_typeof(new_blocks) is distinct from 'array' or jsonb_array_length(old_blocks)<>jsonb_array_length(new_blocks)
    then raise exception 'Paragraphs, images and footnotes cannot be added or removed in the correction editor'; end if;
  for i in 0..jsonb_array_length(old_blocks)-1 loop
    a:=old_blocks->i; b:=new_blocks->i;
    if a->>'kind'='image' then
      if a is distinct from b then raise exception 'Images must remain unchanged'; end if;
      continue;
    end if;
    if (a-array['spans','text','rtl','alignment']) is distinct from (b-array['spans','text','rtl','alignment']) then
      raise exception 'Keep paragraph structure, numbering, indents and tabs unchanged'; end if;
    if (b ? 'rtl' and jsonb_typeof(b->'rtl')<>'boolean') or
      (b ? 'alignment' and not coalesce(b->>'alignment' in ('left','right','center'),false)) then
      raise exception 'Invalid paragraph direction or alignment'; end if;
    if private.official_correction_span_signature(a->'spans') is distinct from private.official_correction_span_signature(b->'spans') then
      raise exception 'Keep footnote reference markers, text links, colors and reference metadata unchanged'; end if;
    if b ? 'text' and b->>'text' is distinct from (select coalesce(string_agg(value->>'text','' order by ord),'') from jsonb_array_elements(b->'spans') with ordinality x(value,ord)) then
      raise exception 'Paragraph text must match its formatted text'; end if;
  end loop;
end;
$$;

create or replace function private.official_correction_question(question_doc jsonb,old_doc jsonb,new_doc jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare result jsonb:=question_doc; i integer; at_index integer; b jsonb; n jsonb; a jsonb;
  old_text text; question_text text; suffix text; spans jsonb; replacement jsonb; synced integer[]:='{}';
  qspan jsonb; offset_count integer; remaining integer; piece text;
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
      select coalesce(string_agg(value->>'text','' order by ord),'') into old_text from jsonb_array_elements(a->'spans') with ordinality x(value,ord);
      select coalesce(string_agg(value->>'text','' order by ord),'') into question_text from jsonb_array_elements(b->'spans') with ordinality x(value,ord);
      suffix:=substring(question_text from length(old_text)+1);
      if left(question_text,length(old_text)) is distinct from old_text or suffix !~ '^[[:space:]_]*$' then
        raise exception 'Question-only layout needs review before this correction can be saved'; end if;
      spans:=n->'spans'; offset_count:=0;
      -- Append the original answer-blank runs, retaining their own formatting.
      for qspan in select value from jsonb_array_elements(b->'spans') loop
        remaining:=greatest(0,length(old_text)-offset_count);
        if length(qspan->>'text')>remaining then
          piece:=substring(qspan->>'text' from remaining+1);
          spans:=spans || jsonb_build_array(qspan || jsonb_build_object('text',piece));
        end if;
        offset_count:=offset_count+length(qspan->>'text');
      end loop;
      replacement:=b || jsonb_build_object('spans',spans);
      if b ? 'text' then replacement:=jsonb_set(replacement,'{text}',to_jsonb((select coalesce(string_agg(value->>'text','' order by ord),'') from jsonb_array_elements(spans) with ordinality x(value,ord)))); end if;
      if n ? 'rtl' then replacement:=jsonb_set(replacement,'{rtl}',n->'rtl'); end if;
      if n ? 'alignment' then replacement:=jsonb_set(replacement,'{alignment}',n->'alignment'); end if;
    end if;
    result:=jsonb_set(result,array['blocks',i::text],replacement); synced:=array_append(synced,at_index);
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
revoke all on function private.official_correction_span_signature(jsonb),private.validate_official_correction_blocks(jsonb,jsonb),
  private.official_correction_question(jsonb,jsonb,jsonb) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
