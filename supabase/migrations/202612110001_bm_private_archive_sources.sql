-- Private archive staging and reversible author matching; never publishes discussions.
begin;
create table private.bm_archive_batches (
 id uuid primary key default gen_random_uuid(), fingerprint text not null unique,
 archive jsonb not null, created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now()
);
create table private.bm_archive_senders (
 id uuid primary key default gen_random_uuid(), identity_key text not null unique,
 original_label text not null, phone_original text, phone_normalized text,
 matched_profile_id uuid references public.profiles(id) on delete set null,
 matched_by uuid references public.profiles(id), matched_at timestamptz
);
create table private.bm_archive_messages (
 batch_id uuid not null references private.bm_archive_batches(id), message_id text not null,
 sender_id uuid not null references private.bm_archive_senders(id), thread_key text not null,
 original_message jsonb not null, primary key(batch_id,message_id)
);
create table private.bm_archive_match_log (
 id uuid primary key default gen_random_uuid(),sender_id uuid not null references private.bm_archive_senders(id),
 previous_profile_id uuid,profile_id uuid,actor_id uuid not null references public.profiles(id),created_at timestamptz not null default now()
);
alter table private.bm_archive_batches enable row level security;
alter table private.bm_archive_senders enable row level security;
alter table private.bm_archive_messages enable row level security;
alter table private.bm_archive_match_log enable row level security;
revoke all on private.bm_archive_batches,private.bm_archive_senders,private.bm_archive_messages,private.bm_archive_match_log from public,anon,authenticated;

create function public.bm_archive_admin(action text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b uuid;v_fingerprint text;t jsonb;m jsonb;s uuid;k text;target uuid;targets uuid[];previous uuid;result jsonb;
begin
 if auth.uid() is null or not private.is_global_admin() then raise exception 'Global Admin access required'; end if;
 if action='stage' then
  if octet_length(payload::text)>2097152 or payload->'manifest'->>'format' is distinct from 'myscp.beis_midrash.whatsapp_curated.v4'
   or payload->'manifest'->'auto_publish' is distinct from 'false'::jsonb or jsonb_typeof(payload->'threads') is distinct from 'array'
   then raise exception 'Choose a curated v4 unpublished archive (maximum 2 MB)'; end if;
  if jsonb_array_length(payload->'threads') not between 1 and 100 then raise exception 'Invalid discussion count'; end if;
  if (select count(distinct x->>'thread_id') from jsonb_array_elements(payload->'threads') x)<>jsonb_array_length(payload->'threads')
   then raise exception 'Duplicate or missing discussion identifiers'; end if;
  v_fingerprint:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('bm-archive-stage',0));
  select id into b from private.bm_archive_batches x where x.fingerprint=v_fingerprint;
  if b is not null then return jsonb_build_object('id',b,'reused',true,'published',false); end if;
  insert into private.bm_archive_batches(fingerprint,archive,created_by) values(v_fingerprint,payload,auth.uid()) returning id into b;
  for t in select value from jsonb_array_elements(payload->'threads') loop
   if t->>'status' is distinct from 'draft_admin_review' or coalesce(t->>'thread_id','')='' or
    jsonb_typeof(t->'source_messages') is distinct from 'array' then raise exception 'Only private draft discussions can be staged'; end if;
   if jsonb_array_length(t->'source_messages') not between 1 and 500 then raise exception 'Invalid message count'; end if;
   for m in select value from jsonb_array_elements(t->'source_messages') loop
    if coalesce(m->>'message_id','')='' or jsonb_typeof(m->'original_text') is distinct from 'string'
     or coalesce(m->>'sender_original','')='' or m->>'reply_to_message_id' is not null
     or m->>'author_account_id' is not null then raise exception 'Invalid original message or unverified attribution'; end if;
    k:=coalesce(nullif(m->>'sender_phone_normalized',''),nullif(m->>'sender_phone_original',''));
    k:=encode(sha256(convert_to(case when k is null then v_fingerprint||':'||(m->>'sender_original') else 'phone:'||k end,'UTF8')),'hex');
    insert into private.bm_archive_senders(identity_key,original_label,phone_original,phone_normalized)
     values(k,m->>'sender_original',m->>'sender_phone_original',m->>'sender_phone_normalized') on conflict(identity_key) do nothing;
    select id into s from private.bm_archive_senders where identity_key=k;
    insert into private.bm_archive_messages(batch_id,message_id,sender_id,thread_key,original_message)
     values(b,m->>'message_id',s,t->>'thread_id',m);
   end loop;
  end loop;
  return jsonb_build_object('id',b,'reused',false,'published',false);
 elsif action in ('match','unmatch') then
  select matched_profile_id into previous from private.bm_archive_senders where id=(payload->>'sender_id')::uuid for update;
  if not found then raise exception 'Contributor not found'; end if;
  if action='match' then
   select array_agg(id) into targets from public.profiles where lower(email)=lower(btrim(payload->>'email'));
   if coalesce(cardinality(targets),0)=0 then raise exception 'No registered account has this email. Leave this contributor unmatched and try after registration.'; end if;
   if cardinality(targets)<>1 then raise exception 'More than one account has this email; resolve the duplicate before matching'; end if;
   target:=targets[1];
  end if;
  update private.bm_archive_senders set matched_profile_id=target,matched_by=auth.uid(),matched_at=now() where id=(payload->>'sender_id')::uuid;
  insert into private.bm_archive_match_log(sender_id,previous_profile_id,profile_id,actor_id)
   values((payload->>'sender_id')::uuid,previous,target,auth.uid());
  return jsonb_build_object('matched',target is not null,'published',false);
 elsif action='list' then
  return coalesce((select jsonb_agg(to_jsonb(x)) from (
   select s.id,s.original_label,s.phone_original,s.phone_normalized,s.matched_profile_id,p.full_name as matched_name,p.email as matched_email,
    (select count(*) from private.bm_archive_messages m where m.sender_id=s.id) as message_count
   from private.bm_archive_senders s left join public.profiles p on p.id=s.matched_profile_id order by s.original_label,s.id limit 500
  ) x),'[]');
 else raise exception 'Unsupported archive action'; end if;
end;
$$;
revoke all on function public.bm_archive_admin(text,jsonb) from public,anon;
grant execute on function public.bm_archive_admin(text,jsonb) to authenticated;

-- Preserve existing posting/resource validation, adding source IDs in the same transaction.
alter function public.bm_mutate(text,uuid,jsonb) set schema private;
alter function private.bm_mutate(text,uuid,jsonb) rename to bm_mutate_without_sources;
revoke all on function private.bm_mutate_without_sources(text,uuid,jsonb) from public,anon,authenticated;
create function public.bm_mutate(action text,target_id uuid default null,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ids uuid[];result jsonb;pid text;
begin
 if not private.can_access_bm() then raise exception 'Rabbi access required'; end if;
 if action in ('create_thread','edit_thread') then
  pid:=nullif(payload->>'program_id','');
  if payload ? 'source_ids' then
   select coalesce(array_agg(distinct value::uuid),'{}') into ids from jsonb_array_elements_text(payload->'source_ids');
  elsif action='edit_thread' then
   select coalesce(array_agg(c.id),'{}') into ids from public.bm_thread_chunks j join public.content_chunks c on c.id=j.content_chunk_id
    where j.thread_id=target_id and c.source_type='source';
  else ids:='{}'; end if;
  if cardinality(ids)>40 or (select count(*) from public.content_chunks c where c.id=any(ids) and c.source_type='source'
   and c.is_selectable and private.can_access_learning_program(c.program_id) and (pid is null or c.program_id=pid))<>cardinality(ids)
   then raise exception 'Invalid or inaccessible source sheets'; end if;
 end if;
 result:=private.bm_mutate_without_sources(action,target_id,payload-'source_ids');
 if action in ('create_thread','edit_thread') then
  insert into public.bm_thread_chunks(thread_id,content_chunk_id) select (result->>'id')::uuid,unnest(ids) on conflict do nothing;
 end if;
 return result;
end;
$$;
revoke all on function public.bm_mutate(text,uuid,jsonb) from public,anon;
grant execute on function public.bm_mutate(text,uuid,jsonb) to authenticated;
create or replace function public.bm_find_material(search_text text default '',target_program text default null,material_type text default 'notes') returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.can_access_bm() then raise exception 'Rabbi access required'; end if;
 if material_type is null or material_type not in ('notes','qa','source','all') then raise exception 'Invalid material type'; end if;
 return coalesce((select jsonb_agg(to_jsonb(c)) from (
  select c.id,c.chunk_code as code,c.chunk_title as title,c.section_key as section,c.section_title,c.workbook_title,c.program_id,c.source_type
  from public.content_chunks c where c.source_type in ('notes','qa','source') and c.is_selectable and c.language='en'
   and ((material_type='all' and c.source_type in ('notes','qa')) or c.source_type::text=material_type)
   and private.can_access_learning_program(c.program_id) and (target_program is null or c.program_id=target_program)
   and position(lower(left(coalesce(search_text,''),200)) in lower(c.chunk_code||' '||c.chunk_title))>0
  order by c.program_id,c.workbook_title,c.section_key,c.sort_order,c.id limit 500
 ) c),'[]');
end;
$$;
notify pgrst,'reload schema';
commit;
