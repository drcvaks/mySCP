// Isolated PostgreSQL only, never the live project.
const assert=require("node:assert/strict"),fs=require("node:fs");
const {createLegacyDatabase,A,B,USER,PARTICIPANT,RABBI}=require("./test_learning_programs.cjs");
async function main(){
  const db=await createLegacyDatabase();
  try {
    await db.exec(fs.readFileSync("supabase/migrations/202610070001_learning_programs.sql","utf8"));
    await db.exec([
      "alter table public.review_questions add column topic text default 'Topic', add column prompt text default 'Original question',add column kind text default 'true_false',add column created_by uuid default '"+USER+"',add column is_model_question boolean default false;",
      "alter table public.profiles add column full_name text default 'Participant';",
      "alter table public.review_session_answers add column id uuid default gen_random_uuid(), add column created_at timestamptz default now();",
      "create function private.can_access_learning_program(pid text,cid uuid) returns boolean language sql stable security definer as $$ select pid in ('winter-5787','summer-5786') $$;",
      "alter table public.review_questions enable row level security; alter table public.review_question_answers enable row level security;",
      "grant select,insert,update,delete on public.review_questions,public.review_question_answers to authenticated;",
      "create policy read_questions on public.review_questions for select to authenticated using (private.can_manage_chaburah(chaburah_id) or enabled and publication_status='published' and (chaburah_id is null or private.is_active_chaburah_member(chaburah_id)));",
      "create policy manage_questions on public.review_questions for all to authenticated using (private.can_manage_chaburah(chaburah_id)) with check (private.can_manage_chaburah(chaburah_id));",
      "create policy manage_answers on public.review_question_answers for all to authenticated using (exists(select 1 from public.review_questions q where q.id=question_id and private.can_manage_chaburah(q.chaburah_id))) with check (exists(select 1 from public.review_questions q where q.id=question_id and private.can_manage_chaburah(q.chaburah_id)));"
    ].join("\n"));
    await db.exec(fs.readFileSync("supabase/migrations/202610210002_chaburah_review_results.sql","utf8"));
    await db.exec(fs.readFileSync("supabase/migrations/202610210003_exclude_rabbis_review_results.sql","utf8"));
    const createSource=async(week,status="published")=>{
      const q=(await db.query("insert into public.review_questions(program_id,week,visibility,is_library_question,is_model_question,publication_status) values('winter-5787',$1,'everyone',true,true,$2) returning id",[week,status])).rows[0].id;
      await db.query("insert into public.review_question_answers values($1,0,'Explanation')",[q]);return q;
    };
    const source=await createSource(1);
    await db.exec(fs.readFileSync("supabase/migrations/202612070001_automatic_model_questions.sql","utf8"));
    await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({"x-myscp-learning-programs":"1"})]);
    const auto=async(cid=A)=>(await db.query("select * from public.review_questions where chaburah_id=$1 and is_automatic_model order by week",[cid])).rows;
    const asUser=async id=>{await db.exec("reset role");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??""]);await db.exec("set role authenticated");};
    const setting=async(cid,pid,value)=>db.query("update public.chaburah_programs set auto_model_questions=$3 where chaburah_id=$1 and program_id=$2 returning *",[cid,pid,value]);
    assert.equal((await auto()).length,1);
    const copy=(await auto())[0];assert(copy.enabled);assert.equal(copy.source_question_id,source);
    assert.equal((await auto(B)).length,1);
    assert.equal((await db.query("select count(*)::int n from public.review_questions where is_automatic_model and program_id='summer-5786'")).rows[0].n,0);
    await asUser(PARTICIPANT);assert.equal((await auto()).length,1);
    assert.equal((await setting(A,"winter-5787",false)).rows.length,0,"Participant cannot toggle");
    await db.query("select * from public.check_review_answer($1,1)",[copy.id]);
    await db.query("select * from public.check_review_answer($1,0)",[copy.id]);
    const session=(await db.query("select * from public.complete_review_session(1::smallint,$1,$2::jsonb)",
      [A,JSON.stringify([{question_id:copy.id,choice_index:0}])])).rows[0];
    assert.equal(session.total_questions,1,"Automatic questions work in completed review sessions");
    assert.equal(session.correct_answers,1);
    await asUser(RABBI);
    const results=async()=>(await db.query("select * from public.get_chaburah_review_results($1,'winter-5787',1::smallint)",[A])).rows;
    let participant=(await results()).find(r=>r.user_id===PARTICIPANT);
    assert.equal(Number(participant.answered_questions),1);assert.equal(Number(participant.correct_answers),0);
    assert.equal((await setting(B,"winter-5787",false)).rows.length,0,"Other chaburah is isolated");
    await setting(A,"winter-5787",false);
    await asUser(PARTICIPANT);assert.equal((await auto()).length,0);
    await assert.rejects(db.query("select * from public.check_review_answer($1,0)",[copy.id]),/not accessible/);
    await asUser(RABBI);await setting(A,"winter-5787",true);
    participant=(await results()).find(r=>r.user_id===PARTICIPANT);
    assert.equal(Number(participant.answered_questions),1);assert.equal(Number(participant.correct_answers),0);
    assert.equal((await auto())[0].id,copy.id,"Toggle keeps identity and first answers");
    assert.equal((await db.query("update public.review_questions set prompt='Tampered' where id=$1 returning id",[copy.id])).rows.length,0);
    assert.equal((await db.query("delete from public.review_questions where id=$1 returning id",[copy.id])).rows.length,0);
    assert.equal((await db.query("update public.review_question_answers set explanation='Tampered' where question_id=$1 returning *",[copy.id])).rows.length,0);
    await assert.rejects(db.query("insert into public.review_questions(chaburah_id,program_id,week,is_automatic_model,publication_status) values($1,'winter-5787',2,true,'published')",[A]),/row-level security/);
    await assert.rejects(db.query("select private.sync_automatic_model_questions($1,'winter-5787')",[A]),/permission denied/);
    await db.exec("reset role");
    const manual=(await db.query("insert into public.review_questions(chaburah_id,program_id,week,source_question_id,publication_status) values($1,'winter-5787',1,$2,'draft') returning id",[A,source])).rows[0].id;
    await db.query("insert into public.review_question_answers values($1,0,'Manual explanation')",[manual]);
    assert.equal((await auto())[0].enabled,true);
    await db.query("update public.review_questions set publication_status='published' where id=$1",[manual]);
    assert.equal((await auto())[0].enabled,false,"Manual published question takes precedence");
    await asUser(RABBI);await setting(A,"winter-5787",false);
    assert.equal((await db.query("select enabled from public.review_questions where id=$1",[manual])).rows[0].enabled,true);
    await db.exec("reset role");await db.query("update public.review_questions set enabled=false where id=$1",[manual]);
    await asUser(RABBI);await setting(A,"winter-5787",true);assert.equal((await auto())[0].enabled,true);
    await db.exec("reset role");
    const future=await createSource(2,"draft");assert.equal((await auto()).length,1);
    await db.query("update public.review_questions set publication_status='published' where id=$1",[future]);
    assert.equal((await auto()).length,2,"Future model questions are automatically published");
    await db.query("update public.review_questions set prompt='Updated official prompt' where id=$1",[future]);
    await db.query("update public.review_question_answers set explanation='Updated key' where question_id=$1",[future]);
    assert.equal((await auto())[1].prompt,"Updated official prompt");
    assert.equal((await db.query("select explanation from public.review_question_answers where question_id=$1",[(await auto())[1].id])).rows[0].explanation,"Updated key");
    await db.query("delete from public.review_question_answers where question_id=$1",[future]);
    assert.equal((await auto())[1].enabled,false,"Missing key withdraws automatic question");
    await db.query("update public.review_questions set is_model_question=false where id=$1",[source]);
    assert.equal((await auto())[0].enabled,false);
    await db.query("insert into public.review_questions(program_id,week,visibility,is_library_question,is_model_question,publication_status) values('winter-5787',3,'everyone',true,false,'published')");
    assert.equal((await auto()).length,2,"Non-model library questions are not automatically included");
    await db.exec("insert into public.chaburos values('00000000-0000-4000-8000-000000000088','New chaburah')");
    assert((await db.query("select auto_model_questions from public.chaburah_programs where chaburah_id='00000000-0000-4000-8000-000000000088'")).rows.every(r=>r.auto_model_questions));
    await asUser(USER);await setting(B,"winter-5787",false);
    await db.exec("reset role");assert((await auto(B)).every(q=>!q.enabled));
    assert.equal((await db.query("select is_correct from public.review_first_answers where question_id=$1",[copy.id])).rows[0].is_correct,false);
    console.log("PASS: defaults/backfill, future imports, toggles, manual precedence, stable first answers/results, answer keys, RLS and program/chaburah isolation.");
  }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
