-- Automatic copies keep the existing participant quiz, session and first-answer contracts.
begin;

alter table public.chaburah_programs
  add column auto_model_questions boolean not null default true;
grant update (auto_model_questions) on public.chaburah_programs to authenticated;
alter table public.review_questions
  add column is_automatic_model boolean not null default false;
alter table public.review_questions add constraint automatic_model_scope check (
  not is_automatic_model or (chaburah_id is not null and not is_library_question
    and visibility = 'chaburah' and publication_status = 'published' and not is_model_question)
);
create unique index review_questions_automatic_source
  on public.review_questions(chaburah_id, program_id, source_question_id)
  where is_automatic_model;

-- Only the synchronization functions may write automatic copies or their keys.
create policy automatic_model_no_insert on public.review_questions as restrictive
  for insert to authenticated with check (not is_automatic_model);
create policy automatic_model_no_update on public.review_questions as restrictive
  for update to authenticated using (not is_automatic_model) with check (not is_automatic_model);
create policy automatic_model_no_delete on public.review_questions as restrictive
  for delete to authenticated using (not is_automatic_model);
create policy automatic_model_key_no_insert on public.review_question_answers as restrictive
  for insert to authenticated with check (
    exists(select 1 from public.review_questions q where q.id = question_id and not q.is_automatic_model));
create policy automatic_model_key_no_update on public.review_question_answers as restrictive
  for update to authenticated using (
    exists(select 1 from public.review_questions q where q.id = question_id and not q.is_automatic_model))
  with check (
    exists(select 1 from public.review_questions q where q.id = question_id and not q.is_automatic_model));
create policy automatic_model_key_no_delete on public.review_question_answers as restrictive
  for delete to authenticated using (
    exists(select 1 from public.review_questions q where q.id = question_id and not q.is_automatic_model));

create function private.sync_automatic_model_questions(cid uuid, pid text)
returns void language plpgsql security definer set search_path = '' as $$
declare auto_enabled boolean;
begin
  -- Serialize settings changes and imports for this chaburah/program.
  select auto_model_questions into auto_enabled from public.chaburah_programs
    where chaburah_id = cid and program_id = pid for update;
  if not found then return; end if;

  -- Retain IDs and all answer history when switching off or withdrawing a source.
  update public.review_questions copy set enabled = false
    where copy.chaburah_id = cid and copy.program_id = pid and copy.is_automatic_model and copy.enabled
    and (not auto_enabled or not exists (
      select 1 from public.review_questions q join public.review_question_answers a on a.question_id = q.id
      where q.id = copy.source_question_id and q.program_id = pid and q.is_library_question
        and q.is_model_question and q.enabled and q.publication_status = 'published'
    ) or exists (
      select 1 from public.review_questions manual where manual.chaburah_id = cid and manual.program_id = pid
        and not manual.is_automatic_model and not manual.is_library_question and manual.enabled
        and manual.publication_status = 'published' and manual.source_question_id = copy.source_question_id
        and manual.week = copy.week
    ));
  if not auto_enabled then return; end if;

  insert into public.review_questions(chaburah_id, program_id, topic, week, prompt, kind, choices,
    visibility, enabled, created_by, publication_status, source_question_id,
    is_library_question, is_model_question, is_automatic_model, published_at)
  select cid, q.program_id, q.topic, q.week, q.prompt, q.kind, q.choices,
    'chaburah', not exists (
      select 1 from public.review_questions manual
      where manual.chaburah_id = cid and manual.program_id = pid and not manual.is_automatic_model
        and not manual.is_library_question and manual.source_question_id = q.id
        and manual.week = q.week and manual.enabled and manual.publication_status = 'published'
    ), q.created_by, 'published', q.id, false, false, true, now()
  from public.review_questions q
  join public.review_question_answers a on a.question_id = q.id
  where q.program_id = pid and q.is_library_question and q.is_model_question
    and q.chaburah_id is null and q.visibility = 'everyone' and q.enabled
    and q.publication_status = 'published'
  on conflict (chaburah_id, program_id, source_question_id) where is_automatic_model
  do update set topic = excluded.topic, week = excluded.week, prompt = excluded.prompt,
    kind = excluded.kind, choices = excluded.choices, enabled = excluded.enabled
  where (review_questions.topic,review_questions.week,review_questions.prompt,review_questions.kind,
    review_questions.choices,review_questions.enabled) is distinct from
    (excluded.topic,excluded.week,excluded.prompt,excluded.kind,excluded.choices,excluded.enabled);

  insert into public.review_question_answers(question_id, correct_choice_index, explanation)
  select copy.id, a.correct_choice_index, a.explanation
  from public.review_questions copy
  join public.review_question_answers a on a.question_id = copy.source_question_id
  where copy.chaburah_id = cid and copy.program_id = pid and copy.is_automatic_model
  on conflict (question_id) do update
    set correct_choice_index = excluded.correct_choice_index, explanation = excluded.explanation
  where (review_question_answers.correct_choice_index,review_question_answers.explanation)
    is distinct from (excluded.correct_choice_index,excluded.explanation);
end;
$$;

create function private.sync_automatic_models_for_program(pid text)
returns void language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  for cid in select chaburah_id from public.chaburah_programs where program_id = pid order by chaburah_id
  loop perform private.sync_automatic_model_questions(cid, pid); end loop;
end;
$$;

create function private.automatic_model_settings_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.sync_automatic_model_questions(new.chaburah_id, new.program_id);
  return new;
end;
$$;
create trigger automatic_model_settings_changed
  after insert or update of auto_model_questions on public.chaburah_programs
  for each row execute function private.automatic_model_settings_changed();

create function private.automatic_model_question_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and not old.is_automatic_model then
    if old.is_library_question and old.is_model_question then
      perform private.sync_automatic_models_for_program(old.program_id);
    elsif old.chaburah_id is not null and old.source_question_id is not null then
      perform private.sync_automatic_model_questions(old.chaburah_id, old.program_id);
    end if;
  end if;
  if tg_op <> 'DELETE' and not new.is_automatic_model then
    if new.is_library_question and new.is_model_question then
      perform private.sync_automatic_models_for_program(new.program_id);
    elsif new.chaburah_id is not null and new.source_question_id is not null then
      perform private.sync_automatic_model_questions(new.chaburah_id, new.program_id);
    end if;
  end if;
  return null;
end;
$$;
create trigger automatic_model_question_changed after insert or update or delete on public.review_questions
  for each row execute function private.automatic_model_question_changed();

create function private.automatic_model_answer_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare q public.review_questions;
begin
  select * into q from public.review_questions where id =
    case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  if found and q.is_library_question and q.is_model_question then
    perform private.sync_automatic_models_for_program(q.program_id);
  end if;
  return null;
end;
$$;
create trigger automatic_model_answer_changed after insert or update or delete on public.review_question_answers
  for each row execute function private.automatic_model_answer_changed();

revoke all on function private.sync_automatic_model_questions(uuid,text),
  private.sync_automatic_models_for_program(text), private.automatic_model_settings_changed(),
  private.automatic_model_question_changed(), private.automatic_model_answer_changed()
  from public, anon, authenticated;

-- Existing and future chaburah/program rows start enabled. No manual content is changed.
do $$ declare pid text; begin
  for pid in select id from public.learning_programs order by id
  loop perform private.sync_automatic_models_for_program(pid); end loop;
end $$;
notify pgrst, 'reload schema';
commit;
