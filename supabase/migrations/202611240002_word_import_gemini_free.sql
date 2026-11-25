-- Preserve earlier OpenAI audit rows; all NEW claims use Gemini with no monetary reservation.
begin;
alter table public.content_import_ai_runs drop constraint content_import_ai_runs_model_check;
alter table public.content_import_ai_runs add constraint content_import_ai_runs_model_check
  check(model in ('gpt-6.1-terra','gemini-3.1-flash-lite'));
alter table public.content_import_ai_runs drop constraint content_import_ai_runs_prompt_version_check;
alter table public.content_import_ai_runs add constraint content_import_ai_runs_prompt_version_check
  check((model='gpt-6.1-terra' and prompt_version='word-chunks-v1')
    or (model='gemini-3.1-flash-lite' and prompt_version='word-chunks-v2-gemini'));
alter table public.content_import_ai_runs drop constraint content_import_ai_runs_reserved_microusd_check;
alter table public.content_import_ai_runs add constraint content_import_ai_runs_reserved_microusd_check
  check((model='gpt-6.1-terra' and reserved_microusd=200000)
    or (model='gemini-3.1-flash-lite' and reserved_microusd=0));
alter table public.content_import_ai_runs alter column reserved_microusd set default 0;

create or replace function public.word_import_ai_usage(
  action text, request_id uuid, source_batch uuid default null, source_hash text default null,
  result jsonb default null, input_tokens integer default null, output_tokens integer default null,
  failure_code text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare run public.content_import_ai_runs; day_start timestamptz;
begin
  if (select auth.uid()) is null or not private.is_global_admin() then
    raise exception 'Only a Global Admin can request AI suggestions';
  end if;
  if request_id is null then raise exception 'Missing AI request ID'; end if;
  perform pg_advisory_xact_lock(20261124,1);
  if action='reserve' then
    if source_batch is null or source_hash is null or source_hash !~ '^[a-f0-9]{64}$' then
      raise exception 'Invalid AI source metadata';
    end if;
    select * into run from public.content_import_ai_runs r where r.id=request_id;
    if found then
      if run.created_by<>(select auth.uid()) or run.source_hash<>source_hash or run.source_batch<>source_batch
        or run.model<>'gemini-3.1-flash-lite' or run.prompt_version<>'word-chunks-v2-gemini' then
        raise exception 'AI request belongs to a different source, user or provider. Start a new analysis.';
      end if;
      return jsonb_build_object('claimed',false,'run',to_jsonb(run));
    end if;
    select * into run from public.content_import_ai_runs r
      where r.created_by=(select auth.uid()) and r.source_hash=word_import_ai_usage.source_hash
        and (r.status='succeeded' or r.status='reserved' and r.created_at>now()-interval '2 minutes')
        and r.model='gemini-3.1-flash-lite' and r.prompt_version='word-chunks-v2-gemini'
      order by (r.status='succeeded') desc,r.created_at desc limit 1;
    if found then return jsonb_build_object('claimed',false,'run',to_jsonb(run)); end if;
    day_start:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
    if (select count(*) from public.content_import_ai_runs r
      where r.created_at>=day_start and r.model='gemini-3.1-flash-lite')>=5 then
      raise exception 'Shared daily AI limit reached (five analyses). Try again tomorrow UTC.';
    end if;
    if (select count(*) from public.content_import_ai_runs r
      where r.created_at>=day_start and r.created_by=(select auth.uid()) and r.model='gemini-3.1-flash-lite')>=3 then
      raise exception 'Your daily AI limit reached (three analyses). Try again tomorrow UTC.';
    end if;
    if exists(select 1 from public.content_import_ai_runs r where r.created_by=(select auth.uid())
      and r.model='gemini-3.1-flash-lite' and r.created_at>now()-interval '1 minute') then
      raise exception 'Please wait one minute between new AI analyses.';
    end if;
    insert into public.content_import_ai_runs(id,created_by,source_batch,source_hash,model,prompt_version,reserved_microusd)
      values(request_id,(select auth.uid()),source_batch,source_hash,'gemini-3.1-flash-lite','word-chunks-v2-gemini',0)
      returning * into run;
    return jsonb_build_object('claimed',true,'run',to_jsonb(run));
  elsif action in ('succeed','fail') then
    select * into run from public.content_import_ai_runs r where r.id=request_id for update;
    if not found or run.created_by<>(select auth.uid()) or run.model<>'gemini-3.1-flash-lite' then
      raise exception 'AI request not found';
    end if;
    if run.status<>'reserved' then raise exception 'AI request already finished'; end if;
    if action='succeed' and (jsonb_typeof(result) is distinct from 'object' or octet_length(result::text)>262144) then
      raise exception 'Invalid AI result';
    end if;
    if input_tokens is not null and input_tokens not between 0 and 1000000
      or output_tokens is not null and output_tokens not between 0 and 1000000 then
      raise exception 'Invalid AI token counts';
    end if;
    update public.content_import_ai_runs r set status=case when action='succeed' then 'succeeded' else 'failed' end,
      result=case when action='succeed' then word_import_ai_usage.result else null end,
      input_tokens=word_import_ai_usage.input_tokens,output_tokens=word_import_ai_usage.output_tokens,
      failure_code=case when action='fail' then left(coalesce(word_import_ai_usage.failure_code,'provider_error'),40) else null end,
      finished_at=now() where r.id=request_id returning * into run;
    return jsonb_build_object('claimed',false,'run',to_jsonb(run));
  else raise exception 'Unknown AI usage action';
  end if;
end;
$$;
revoke all on function public.word_import_ai_usage(text,uuid,uuid,text,jsonb,integer,integer,text) from public,anon;
grant execute on function public.word_import_ai_usage(text,uuid,uuid,text,jsonb,integer,integer,text) to authenticated;
commit;
