-- Immutable, shared picture uploads for the existing Global Admin correction editor.
begin;
do $$
begin
  if to_regprocedure('private.official_correction_span_signature(jsonb)') is null then
    raise exception 'Apply 202612130001_official_material_editor.sql and 202612140001_official_preview_editing.sql before the picture update';
  end if;
end;
$$;
create table private.official_editor_assets (
  storage_path text primary key,
  content_type text not null check(content_type in ('image/png','image/jpeg')),
  byte_size integer not null check(byte_size between 1 and 1572864),
  width integer not null check(width between 1 and 12000),
  height integer not null check(height between 1 and 12000),
  uploaded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  check(width::bigint*height<=40000000)
);
alter table private.official_editor_assets enable row level security;
revoke all on private.official_editor_assets from public,anon,authenticated;

create function public.official_material_image(action text,payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare raw bytea; path text:=payload->>'storagePath'; mime text:=payload->>'contentType'; asset private.official_editor_assets%rowtype;
  w integer; h integer; fingerprint text;
  cursor_at integer; marker integer; segment_size integer; jpeg_w integer; jpeg_h integer;
begin
  if not coalesce(private.is_global_admin(),false) then raise exception 'Only a Global Admin can upload official pictures'; end if;
  if action='prepare' then
    if octet_length(payload::text)>2200000 or not coalesce(mime in ('image/png','image/jpeg')
      and jsonb_typeof(payload->'base64')='string' and jsonb_typeof(payload->'width')='number' and jsonb_typeof(payload->'height')='number'
      and payload->>'width' ~ '^[1-9][0-9]{0,4}$' and payload->>'height' ~ '^[1-9][0-9]{0,4}$',false) then raise exception 'Invalid picture upload'; end if;
    w:=(payload->>'width')::integer; h:=(payload->>'height')::integer;
    if w>12000 or h>12000 or w::bigint*h>40000000 then raise exception 'Picture dimensions are too large'; end if;
    raw:=decode(payload->>'base64','base64');
    if octet_length(raw) not between 24 and 1572864 then raise exception 'Picture must be 1.5 MB or smaller'; end if;
    fingerprint:=encode(sha256(raw),'hex');
    if path is distinct from ('sha256/' || fingerprint || (case mime when 'image/png' then '.png' else '.jpg' end)) then raise exception 'Picture checksum does not match'; end if;
    if mime='image/png' then
      if encode(substring(raw from 1 for 8),'hex')<>'89504e470d0a1a0a'
        or get_byte(raw,16)::bigint*16777216+get_byte(raw,17)*65536+get_byte(raw,18)*256+get_byte(raw,19)<>w
        or get_byte(raw,20)::bigint*16777216+get_byte(raw,21)*65536+get_byte(raw,22)*256+get_byte(raw,23)<>h then raise exception 'Invalid PNG picture'; end if;
    else
      if encode(substring(raw from 1 for 3),'hex')<>'ffd8ff' then raise exception 'Invalid JPEG picture'; end if;
      -- Read SOF dimensions before accepting a JPEG, not just its magic bytes.
      cursor_at:=2;
      while cursor_at<octet_length(raw) loop
        if get_byte(raw,cursor_at)<>255 then raise exception 'Invalid JPEG header'; end if;
        while cursor_at<octet_length(raw) and get_byte(raw,cursor_at)=255 loop cursor_at:=cursor_at+1; end loop;
        if cursor_at>=octet_length(raw) then exit; end if;
        marker:=get_byte(raw,cursor_at); cursor_at:=cursor_at+1;
        exit when marker in (217,218);
        if marker=1 or marker=216 or marker between 208 and 215 then continue; end if;
        if cursor_at+1>=octet_length(raw) then raise exception 'Invalid JPEG header'; end if;
        segment_size:=get_byte(raw,cursor_at)*256+get_byte(raw,cursor_at+1);
        if segment_size<2 or cursor_at+segment_size>octet_length(raw) then raise exception 'Invalid JPEG segment'; end if;
        if marker=any(array[192,193,194,195,197,198,199,201,202,203,205,206,207]) then
          if segment_size<8 then raise exception 'Invalid JPEG dimensions'; end if;
          jpeg_h:=get_byte(raw,cursor_at+3)*256+get_byte(raw,cursor_at+4);
          jpeg_w:=get_byte(raw,cursor_at+5)*256+get_byte(raw,cursor_at+6);
          exit;
        end if;
        cursor_at:=cursor_at+segment_size;
      end loop;
      if jpeg_w is distinct from w or jpeg_h is distinct from h then raise exception 'Invalid JPEG dimensions'; end if;
    end if;
    insert into private.official_editor_assets(storage_path,content_type,byte_size,width,height,uploaded_by)
      values(path,mime,octet_length(raw),w,h,auth.uid()) on conflict(storage_path) do nothing;
    select * into asset from private.official_editor_assets where storage_path=path;
    if asset.content_type<>mime or asset.byte_size<>octet_length(raw) or asset.width<>w or asset.height<>h then raise exception 'An existing picture has different metadata'; end if;
  elsif action='finish' then
    select * into asset from private.official_editor_assets where storage_path=path for update;
    if not found then raise exception 'Prepare this picture before uploading'; end if;
    if not exists(select 1 from storage.objects o where o.bucket_id='official-learning-materials' and o.name=path
      and (o.metadata->>'size')::bigint=asset.byte_size and o.metadata->>'mimetype'=asset.content_type) then
      raise exception 'Picture upload has not completed'; end if;
    update private.official_editor_assets set ready_at=coalesce(ready_at,now()) where storage_path=path;
  else raise exception 'Unknown picture action'; end if;
  return jsonb_build_object('storagePath',path,'ready',action='finish' or asset.ready_at is not null);
end;
$$;

create function private.validate_official_editor_picture(picture jsonb,old_images jsonb)
returns void language plpgsql set search_path='' as $$
declare old_picture jsonb; trusted boolean:=false; registered boolean:=false;
begin
  -- Existing imports (including legacy embedded images) round-trip without conversion.
  if exists(select 1 from jsonb_array_elements(old_images) x where x=picture) then return; end if;
  for old_picture in select value from jsonb_array_elements(old_images) loop
    if (old_picture-array['alt','displayWidth','alignment','imageId'])=(picture-array['alt','displayWidth','alignment','imageId']) then trusted:=true; exit; end if;
  end loop;
  select exists(select 1 from private.official_editor_assets a join storage.objects o on o.bucket_id='official-learning-materials' and o.name=a.storage_path
    where a.storage_path=picture->>'storagePath' and a.ready_at is not null and a.width::text=picture->>'width' and a.height::text=picture->>'height'
      and a.byte_size=(o.metadata->>'size')::bigint and a.content_type=o.metadata->>'mimetype') into registered;
  -- An original picture may predate current size/description rules. Restore that exact audited version.
  if not trusted and exists(select 1 from private.official_material_revisions r,
    lateral jsonb_array_elements(jsonb_build_array(r.before_state->'document',r.after_state->'document')) d,
    lateral jsonb_array_elements(coalesce(d->'blocks','[]') || coalesce((select jsonb_agg(b) from jsonb_array_elements(coalesce(d->'footnotes','[]')) n,lateral jsonb_array_elements(n->'blocks') b),'[]')) x
    where x=picture and x->>'kind'='image') then return; end if;
  if jsonb_typeof(picture) is distinct from 'object' or picture->>'kind'<>'image'
    or not coalesce(jsonb_typeof(picture->'alt')='string' and length(trim(picture->>'alt')) between 1 and 500,false)
    or (picture ? 'alignment' and not coalesce(picture->>'alignment' in ('left','center','right'),false)) then raise exception 'Invalid picture description or alignment'; end if;
  if not coalesce(jsonb_typeof(picture->'displayWidth')='number' and picture->>'displayWidth' ~ '^[1-9][0-9]{0,3}$'
    and (picture->>'displayWidth')::integer between 40 and 816,false) then raise exception 'Picture width must be between 40 and 816 pixels'; end if;
  if not coalesce(jsonb_typeof(picture->'paragraph')='number' and picture->>'paragraph' ~ '^[0-9]{1,6}$',false) then raise exception 'Invalid picture paragraph'; end if;
  if not trusted then
    if picture ? 'uri' or not coalesce(picture->>'storagePath' ~ '^sha256/[a-f0-9]{64}\.(png|jpg)$'
      and jsonb_typeof(picture->'width')='number' and jsonb_typeof(picture->'height')='number',false) then raise exception 'Use an approved picture upload, not an external image URL'; end if;
    if not registered then raise exception 'Picture upload is missing or not approved'; end if;
    -- Replacement retains the Word/provenance metadata of the original image.
    if not exists(select 1 from jsonb_array_elements(old_images) old where
      old-array['storagePath','uri','width','height','displayWidth','alignment','alt','imageId']=picture-array['storagePath','uri','width','height','displayWidth','alignment','alt','imageId'])
      and picture-array['kind','paragraph','storagePath','width','height','displayWidth','alignment','alt','imageId']<>'{}'::jsonb then raise exception 'Invalid added picture metadata'; end if;
  end if;
  if picture ? 'imageId' and not coalesce(jsonb_typeof(picture->'imageId')='string' and length(picture->>'imageId') between 1 and 200,false) then raise exception 'Invalid picture identity'; end if;
end;
$$;

create or replace function private.validate_official_correction_blocks(old_blocks jsonb,new_blocks jsonb)
returns void language plpgsql set search_path='' as $$
declare old_text jsonb; new_text jsonb; old_images jsonb; a jsonb; b jsonb; i integer;
begin
  if jsonb_typeof(new_blocks) is distinct from 'array' or jsonb_array_length(new_blocks)>2200 then raise exception 'Invalid document blocks'; end if;
  select coalesce(jsonb_agg(value order by ord),'[]') into old_text from jsonb_array_elements(old_blocks) with ordinality x(value,ord) where value->>'kind'<>'image';
  select coalesce(jsonb_agg(value order by ord),'[]') into new_text from jsonb_array_elements(new_blocks) with ordinality x(value,ord) where value->>'kind' is distinct from 'image';
  select coalesce(jsonb_agg(value),'[]') into old_images from jsonb_array_elements(old_blocks) where value->>'kind'='image';
  if jsonb_array_length(new_text)<>jsonb_array_length(old_text) then raise exception 'Paragraphs cannot be added or removed in the correction editor'; end if;
  if (select count(*) from jsonb_array_elements(new_blocks) where value->>'kind'='image')>200 then raise exception 'Too many pictures in one chunk'; end if;
  for b in select value from jsonb_array_elements(new_blocks) where value->>'kind'='image' loop perform private.validate_official_editor_picture(b,old_images); end loop;
  for i in 0..jsonb_array_length(old_text)-1 loop
    a:=old_text->i; b:=new_text->i;
    if (a-array['spans','text','rtl','alignment']) is distinct from (b-array['spans','text','rtl','alignment']) then raise exception 'Keep paragraph structure, numbering, indents and tabs unchanged'; end if;
    if (b ? 'rtl' and jsonb_typeof(b->'rtl')<>'boolean') or (b ? 'alignment' and not coalesce(b->>'alignment' in ('left','right','center'),false)) then raise exception 'Invalid paragraph direction or alignment'; end if;
    if private.official_correction_span_signature(a->'spans') is distinct from private.official_correction_span_signature(b->'spans') then raise exception 'Keep footnote reference markers, text links, colors and reference metadata unchanged'; end if;
    if b ? 'text' and b->>'text' is distinct from (select coalesce(string_agg(value->>'text','' order by ord),'') from jsonb_array_elements(b->'spans') with ordinality x(value,ord)) then raise exception 'Paragraph text must match its formatted text'; end if;
  end loop;
end;
$$;

-- Locate corresponding text by non-image ordinal, since adding a picture shifts JSON indexes.
-- Preserve question-only answer blanks and do not expose new answer illustrations there.
create function private.official_question_image_index(old_doc jsonb,new_doc jsonb,old_index integer)
returns integer language plpgsql set search_path='' as $$
declare result integer; original jsonb:=old_doc->'blocks'->old_index;
begin
  if original->>'kind'='image' then
    select ord::integer-1 into result from jsonb_array_elements(new_doc->'blocks') with ordinality x(value,ord)
      where value->>'kind'='image' and (value->>'imageId'=coalesce(original->>'imageId','body-' || old_index || ':' || coalesce(original->>'storagePath','embedded')) or value->'storagePath'=original->'storagePath' or value->'uri'=original->'uri')
      order by case when value->>'imageId'=coalesce(original->>'imageId','body-' || old_index || ':' || coalesce(original->>'storagePath','embedded')) then 0 when value=original then 1 else 2 end,ord limit 1;
  else
    select ord::integer-1 into result from jsonb_array_elements(new_doc->'blocks') with ordinality x(value,ord)
      where value->>'kind'<>'image' order by ord offset (select count(*) from jsonb_array_elements(old_doc->'blocks') with ordinality y(value,ord) where ord<=old_index and value->>'kind'<>'image') limit 1;
  end if;
  return result;
end;
$$;
create function private.official_question_picture(original jsonb,replacement jsonb)
returns jsonb language sql set search_path='' as $$
  select (original-array['uri','storagePath','width','height','displayWidth','alignment','alt','imageId']) ||
    coalesce((select jsonb_object_agg(key,value) from jsonb_each(replacement) where key=any(array['uri','storagePath','width','height','displayWidth','alignment','alt','imageId'])),'{}');
$$;
-- Install the existing question synchronizer with index-aware lookups, retaining its blank-run handling.
do $$
declare definition text;
begin
  definition:=pg_get_functiondef('private.official_correction_question(jsonb,jsonb,jsonb)'::regprocedure);
  if position($find$n:=new_doc->'blocks'->at_index;$find$ in definition)=0 then raise exception 'Apply the preview-editing migration before the picture migration'; end if;
  definition:=replace(definition,$find$n:=new_doc->'blocks'->at_index;$find$,$replace$n:=new_doc->'blocks'->private.official_question_image_index(old_doc,new_doc,at_index); if n is null then continue; end if;$replace$);
  definition:=replace(definition,$find$old_doc->'blocks'->i is distinct from new_doc->'blocks'->i$find$,$replace$old_doc->'blocks'->i is distinct from new_doc->'blocks'->private.official_question_image_index(old_doc,new_doc,i)$replace$);
  definition:=replace(definition,$find$where value=b or ($find$,$replace$where value=b or (value->>'kind'='image' and b->>'kind'='image' and value->'storagePath'=b->'storagePath') or ($replace$);
  definition:=replace(definition,$find$if a=b then replacement:=n;$find$,$replace$if a->>'kind'='image' then replacement:=private.official_question_picture(b,n); elsif a=b then replacement:=n;$replace$);
  execute definition;
end;
$$;
revoke all on function public.official_material_image(text,jsonb) from public,anon,authenticated;
grant execute on function public.official_material_image(text,jsonb) to authenticated;
revoke all on function private.validate_official_editor_picture(jsonb,jsonb),private.validate_official_correction_blocks(jsonb,jsonb),private.official_question_image_index(jsonb,jsonb,integer),private.official_question_picture(jsonb,jsonb) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
