-- Extends the private archive in place. Never restages data or changes sender matches.
begin;
alter table private.bm_archive_senders add column public_alias bigint generated always as identity;
create table private.bm_archive_reviews (
 batch_id uuid not null references private.bm_archive_batches(id),thread_key text not null,
 draft jsonb not null,revision integer not null default 1,
 published_thread_id uuid references public.bm_threads(id),published_revision integer,publication_approval jsonb,
 updated_by uuid not null references public.profiles(id),updated_at timestamptz not null default now(),
 primary key(batch_id,thread_key)
);
create table private.bm_archive_publications (
 batch_id uuid not null,message_id text not null,reply_id uuid not null unique references public.bm_replies(id),
 primary key(batch_id,message_id),foreign key(batch_id,message_id) references private.bm_archive_messages(batch_id,message_id)
);
alter table private.bm_archive_reviews enable row level security;
alter table private.bm_archive_publications enable row level security;
revoke all on private.bm_archive_reviews,private.bm_archive_publications from public,anon,authenticated;
alter table public.bm_threads add column archive_author_label text;
alter table public.bm_replies add column archive_author_label text,add column archive_timestamp_label text;

create function private.bm_archive_safe_text(value text) returns text
language sql immutable set search_path='' as $$
 select regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(value,''),
 '(?in)^.*(password|passcode|api[ _-]?key|verification code)[[:space:]]*[:=].*$', '[credential hidden]', 'g'),
 'https?://[^[:space:]<>]+','[external link withheld pending review]','gi'),
 '[[:alnum:]_.+%-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}','[contact detail hidden]','g'),
 '[+]?[0-9]([ .()\-]*[0-9]){8,}','[contact detail hidden]','g');
$$;
revoke all on function private.bm_archive_safe_text(text) from public,anon,authenticated;
create function private.bm_archive_contains_identifier(value text) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from private.bm_archive_senders s where
  length(regexp_replace(coalesce(nullif(s.phone_normalized,''),s.phone_original,''),'[^0-9]','','g'))>=9
  and position(regexp_replace(coalesce(nullif(s.phone_normalized,''),s.phone_original,''),'[^0-9]','','g')
   in regexp_replace(coalesce(value,''),'[^0-9]','','g'))>0);
$$;
revoke all on function private.bm_archive_contains_identifier(text) from public,anon,authenticated;

create function public.bm_archive_review(action text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare bid uuid;tk text;t jsonb;r private.bm_archive_reviews;d jsonb;v jsonb;m record;
 ids uuid[];matched uuid;label text;tid uuid;rid uuid;ordinal integer:=0;code text;
begin
 if auth.uid() is null or not private.is_global_admin() then raise exception 'Global Admin access required'; end if;
 if action='list' then
  return coalesce((select jsonb_agg(to_jsonb(x)) from (
   select b.id as batch_id,topic->>'thread_id' as thread_key,topic->>'title' as title,
    jsonb_array_length(topic->'source_messages') as messages,b.created_at,
    coalesce(rv.revision,0) as revision,rv.published_thread_id,rv.published_revision
   from private.bm_archive_batches b cross join lateral jsonb_array_elements(b.archive->'threads') topic
   left join private.bm_archive_reviews rv on rv.batch_id=b.id and rv.thread_key=topic->>'thread_id'
   order by b.created_at desc,topic->>'thread_id' limit 500
  ) x),'[]');
 end if;
 bid:=(payload->>'batch_id')::uuid;tk:=payload->>'thread_key';
 -- Serialize creation, editing and repeat publication of this specific archived topic.
 perform pg_advisory_xact_lock(hashtextextended(bid::text||':'||tk,11002));
 select x into t from private.bm_archive_batches b cross join lateral jsonb_array_elements(b.archive->'threads') x
  where b.id=bid and x->>'thread_id'=tk;
 if t is null then raise exception 'Archived discussion not found'; end if;
 select * into r from private.bm_archive_reviews where batch_id=bid and thread_key=tk for update;
 if not found then
  d:=jsonb_build_object('title',private.bm_archive_safe_text(t->>'title'),
   'body',private.bm_archive_safe_text(t->>'summary_for_editor'),
   'category',case when t->>'type'='Notes clarification' then 'notes' else 'torah' end,
   'chunk_ids',coalesce((select jsonb_agg(distinct c.id) from public.content_chunks c where c.program_id='winter-5787'
    and c.language='en' and c.is_selectable and (
     (c.source_type='notes' and exists(select 1 from jsonb_array_elements(t->'notes_chunk_suggestions') x where x->>'code'=c.chunk_code))
     or (c.source_type='qa' and exists(select 1 from jsonb_array_elements(t->'official_qa_suggestions') x where x->>'code'=c.chunk_code))
     or (c.source_type='source' and exists(select 1 from jsonb_array_elements(t->'marei_mekomos_suggestions') x where ('source:'||(x->>'source_number'))=any(c.tags)))
    )),'[]'),
   'messages',coalesce((select jsonb_agg(jsonb_build_object('id',am.message_id,'body',private.bm_archive_safe_text(am.original_message->>'original_text'),
    'include',true,'use_name',false) order by am.original_message->>'date',to_timestamp(am.original_message->>'time','HH12:MI AM'),am.message_id)
    from private.bm_archive_messages am where am.batch_id=bid and am.thread_key=tk),'[]'));
  insert into private.bm_archive_reviews(batch_id,thread_key,draft,updated_by) values(bid,tk,d,auth.uid()) returning * into r;
 end if;
 if action='save' then
  if (payload->>'revision')::integer is distinct from r.revision then raise exception 'Review changed. Reload before saving'; end if;
  if r.published_thread_id is not null then raise exception 'Published archives cannot be replaced through this importer'; end if;
  d:=payload->'draft';
  if not coalesce(jsonb_typeof(d)='object' and length(btrim(d->>'title')) between 1 and 160
   and length(btrim(d->>'body')) between 1 and 20000 and d->>'category' in ('notes','questions','torah')
   and jsonb_typeof(d->'messages')='array' and jsonb_typeof(d->'chunk_ids')='array',false)
   then raise exception 'Invalid review draft'; end if;
  if jsonb_array_length(d->'messages')<>jsonb_array_length(r.draft->'messages')
   or (select count(distinct x->>'id') from jsonb_array_elements(d->'messages') x)<>jsonb_array_length(d->'messages')
   then raise exception 'Keep each original message once; use Include to omit one from publication'; end if;
   for v in select value from jsonb_array_elements(d->'messages') loop
   if not exists(select 1 from private.bm_archive_messages where batch_id=bid and thread_key=tk and message_id=v->>'id')
    or jsonb_typeof(v->'include') is distinct from 'boolean' or jsonb_typeof(v->'use_name') is distinct from 'boolean'
    or jsonb_typeof(v->'body') is distinct from 'string' or length(v->>'body')>20000
    then raise exception 'Invalid original message reference or display settings'; end if;
  end loop;
  d:=jsonb_set(d,'{messages}',(select jsonb_agg(x||jsonb_build_object('approved_profile_id',s.matched_profile_id,'approved_name',p.full_name))
   from jsonb_array_elements(d->'messages') x join private.bm_archive_messages a on a.batch_id=bid and a.thread_key=tk and a.message_id=x->>'id'
   join private.bm_archive_senders s on s.id=a.sender_id left join public.profiles p on p.id=s.matched_profile_id));
  update private.bm_archive_reviews set draft=d,revision=revision+1,updated_by=auth.uid(),updated_at=now()
   where batch_id=bid and thread_key=tk returning * into r;
 elsif action='publish' then
  if (payload->>'revision')::integer is distinct from r.revision then raise exception 'Review changed. Reload before publishing'; end if;
  if r.published_thread_id is not null then return jsonb_build_object('thread_id',r.published_thread_id,'already_published',true); end if;
  if payload->'content_approved' is distinct from 'true'::jsonb or payload->'permission_approved' is distinct from 'true'::jsonb
   then raise exception 'Confirm content, links, displayed authors and contributor/SCP permission before publishing'; end if;
  d:=r.draft;
  if not private.can_access_learning_program('winter-5787') then raise exception 'Program access denied'; end if;
  select coalesce(array_agg(distinct value::uuid),'{}') into ids from jsonb_array_elements_text(d->'chunk_ids');
  if cardinality(ids)>60 or (select count(*) from public.content_chunks c where c.id=any(ids) and c.program_id='winter-5787'
   and c.language='en' and c.is_selectable and c.source_type in ('notes','qa','source'))<>cardinality(ids)
   then raise exception 'An approved material link is missing or inaccessible'; end if;
  if d->>'category' in ('notes','questions') and not exists(select 1 from public.content_chunks where id=any(ids)
   and source_type::text=case when d->>'category'='notes' then 'notes' else 'qa' end)
   then raise exception 'Official Notes/Questions require an appropriate material link'; end if;
  if not exists(select 1 from jsonb_array_elements(d->'messages') x where x->'include'='true'::jsonb)
   then raise exception 'Include at least one original message'; end if;
  if private.bm_archive_safe_text(d->>'title')<>d->>'title' or private.bm_archive_safe_text(d->>'body')<>d->>'body'
   or private.bm_archive_contains_identifier(d->>'title') or private.bm_archive_contains_identifier(d->>'body')
   then raise exception 'Remove contact details, credentials and unverified URLs from the public draft'; end if;
  insert into public.bm_threads(author_id,title,body,category,program_id,language,archive_author_label)
   values(auth.uid(),d->>'title',d->>'body',d->>'category','winter-5787','mixed','Curated WhatsApp Discussion') returning id into tid;
  for v in select value from jsonb_array_elements(d->'messages') loop
   if v->'include'<>'true'::jsonb then continue; end if;
   select a.*,s.matched_profile_id,s.public_alias,p.full_name into m from private.bm_archive_messages a
    join private.bm_archive_senders s on s.id=a.sender_id left join public.profiles p on p.id=s.matched_profile_id
    where a.batch_id=bid and a.thread_key=tk and a.message_id=v->>'id' for share of s;
   if not found then raise exception 'Original message is missing'; end if;
   if length(btrim(v->>'body')) not between 1 and 20000 or private.bm_archive_safe_text(v->>'body')<>v->>'body'
    or private.bm_archive_contains_identifier(v->>'body')
    then raise exception 'Remove contact details, credentials and unverified URLs from each included message'; end if;
   label:='Contributor '||m.public_alias::text;
   if v->'use_name'='true'::jsonb then
    if m.matched_profile_id is null or coalesce(btrim(m.full_name),'')='' then raise exception 'A named contributor must have a registered account match'; end if;
    if v->>'approved_profile_id' is distinct from m.matched_profile_id::text or v->>'approved_name' is distinct from m.full_name
     then raise exception 'Contributor match or name changed. Reload and save a fresh review before publishing'; end if;
    label:=m.full_name;
    if private.bm_archive_safe_text(label)<>label then raise exception 'Contributor display name contains private contact information'; end if;
   end if;
   ordinal:=ordinal+1;
   if not coalesce(m.original_message->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and m.original_message->>'time' ~ '^(1[0-2]|[1-9]):[0-5][0-9] [AP]M$',false)
    then raise exception 'Invalid original timestamp'; end if;
   insert into public.bm_replies(thread_id,author_id,body,archive_author_label,archive_timestamp_label,created_at,updated_at)
    values(tid,auth.uid(),v->>'body',label,(m.original_message->>'date')||' '||(m.original_message->>'time')||' (WhatsApp local time)',
     now()+(ordinal-jsonb_array_length(d->'messages'))*interval '1 millisecond',
     now()+(ordinal-jsonb_array_length(d->'messages'))*interval '1 millisecond') returning id into rid;
   insert into private.bm_archive_publications(batch_id,message_id,reply_id) values(bid,m.message_id,rid);
  end loop;
  insert into public.bm_thread_chunks(thread_id,content_chunk_id) select tid,unnest(ids);
  update private.bm_archive_reviews set published_thread_id=tid,published_revision=revision,updated_by=auth.uid(),updated_at=now(),
   publication_approval=jsonb_build_object('content_approved',true,'permission_approved',true,'approved_by',auth.uid(),'approved_at',now())
   where batch_id=bid and thread_key=tk;
  return jsonb_build_object('thread_id',tid,'already_published',false);
 elsif action<>'get' then raise exception 'Unsupported archive review action'; end if;
 return jsonb_build_object('batch_id',bid,'thread_key',tk,'revision',r.revision,'draft',r.draft,'published_thread_id',r.published_thread_id,
  'original',t,'contributors',coalesce((select jsonb_agg(to_jsonb(x)) from (
   select a.message_id,s.id as sender_id,s.public_alias,s.original_label,s.phone_original,s.matched_profile_id,p.full_name as matched_name
   from private.bm_archive_messages a join private.bm_archive_senders s on s.id=a.sender_id
   left join public.profiles p on p.id=s.matched_profile_id where a.batch_id=bid and a.thread_key=tk
  ) x),'[]'),
  'materials',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'code',c.chunk_code,'title',c.chunk_title,'section',c.section_key,'source_type',c.source_type,'tags',c.tags))
   from public.content_chunks c where c.program_id='winter-5787' and c.language='en' and c.is_selectable and (
    c.id in (select value::uuid from jsonb_array_elements_text(r.draft->'chunk_ids'))
    or (c.source_type='notes' and exists(select 1 from jsonb_array_elements(t->'notes_chunk_suggestions') x where x->>'code'=c.chunk_code))
    or (c.source_type='qa' and exists(select 1 from jsonb_array_elements(t->'official_qa_suggestions') x where x->>'code'=c.chunk_code))
    or (c.source_type='source' and exists(select 1 from jsonb_array_elements(t->'marei_mekomos_suggestions') x where ('source:'||(x->>'source_number'))=any(c.tags)))
   )),'[]'));
end;
$$;
revoke all on function public.bm_archive_review(text,jsonb) from public,anon;
grant execute on function public.bm_archive_review(text,jsonb) to authenticated;

-- Both RPCs and direct readable rows carry only approved, non-sensitive labels.
do $$
declare definition text;
begin
 definition:=pg_get_functiondef('public.bm_get_thread(uuid,integer)'::regprocedure);
 definition:=replace(definition,'''author_name'',p.full_name','''author_name'',coalesce(t.archive_author_label,p.full_name)');
 definition:=replace(definition,'r.*,p.full_name as author_name','r.*,coalesce(r.archive_author_label,p.full_name) as author_name');
 execute definition;
 definition:=pg_get_functiondef('public.bm_list_threads(jsonb)'::regprocedure);
 definition:=replace(definition,'t.*,p.full_name as author_name','t.*,coalesce(t.archive_author_label,p.full_name) as author_name');
 definition:=replace(definition,'in lower(p.full_name)','in lower(coalesce(t.archive_author_label,p.full_name))');
 execute definition;
end;
$$;
notify pgrst,'reload schema';
commit;
