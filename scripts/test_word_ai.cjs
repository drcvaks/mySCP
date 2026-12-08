const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
const {createContentImportDatabase}=require("./content_import_test_fixture.cjs");
const {USER,RABBI,PARTICIPANT}=require("./test_learning_programs.cjs");
function load(file,deps={}) {
  const module={exports:{}};
  const code=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  new Function("module","exports","require",code)(module,module.exports,n=>{if(n in deps)return deps[n];throw new Error(n);});
  return module.exports;
}
async function main() {
  const doc=load("src/shared/documentContent.ts"),pkg=load("src/shared/contentPackage.ts",{"./documentContent":doc});
  const word=load("src/shared/wordImport.ts",{"./contentPackage":pkg}),ai=load("src/shared/wordAi.ts",{"./wordImport":word});
  const data=JSON.parse(fs.readFileSync("tmp/word-extraction.json","utf8")),proposal=JSON.parse(fs.readFileSync("tmp/word-ai-suggestion.json","utf8"));
  assert.equal(ai.readWordAiSuggestion(data,proposal).chunks.length,23);
  const refined={...structuredClone(proposal),refinement:true,reply:"I split related topics into clearer chunks."};
  assert.equal(ai.readWordAiSuggestion(data,refined).reply,refined.reply);
  assert.throws(()=>ai.readWordAiSuggestion(data,{...refined,reply:""}));
  const metadata=ai.wordRefinementPlan(proposal.chunks.map(c=>({...c,body:"untrusted extra text"})),proposal.links);
  assert(metadata.chunks.every(c=>!("body" in c)));
  assert.deepEqual(metadata.chunks,proposal.chunks);
  const assigned=data.proposals.map(c=>({...c,shiur:5}));
  assert(ai.keepWordAiWeeks(proposal.chunks,assigned).chunks.every(c=>c.shiur===5));
  const splitAssignments=[{...assigned[0],end:3,shiur:4},{...assigned[0],start:4},...assigned.slice(1)];
  const conflict=ai.keepWordAiWeeks(proposal.chunks,splitAssignments);
  assert.equal(conflict.conflicts,1);assert.equal(conflict.chunks[0].shiur,null);
  const original=JSON.stringify(data);
  const aiPackage=await word.buildWordPackage({...data,analysis:proposal.audit},proposal.chunks,proposal.links,
    async table=>({kind:"image",paragraph:table.paragraph,alt:"Test table",width:1,height:1,
      uri:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="}));
  assert.equal(aiPackage.chunks.length,23);
  assert(aiPackage.chunks.every(c=>c.content_document.provenance.ai_suggestion_run.id===proposal.audit.id));
  assert.equal(aiPackage.chunks.filter(c=>c.source_type==="notes").reduce((n,c)=>n+c.content_document.footnotes.length,0),29);
  assert.equal(JSON.stringify(data),original);
  for(const mutate of [p=>p.chunks[0].start++,p=>p.chunks.find(c=>c.kind==="qa").questionEnd++,p=>p.audit.model="unapproved-model"]) {
    const invalid=structuredClone(proposal);mutate(invalid);assert.throws(()=>ai.readWordAiSuggestion(data,invalid));
  }
  const db=await createContentImportDatabase();
  try {
    await db.exec(fs.readFileSync("supabase/migrations/202611240001_word_import_ai.sql","utf8"));
    await db.query("insert into public.content_import_ai_runs(id,created_by,source_batch,source_hash,model,prompt_version,status,reserved_microusd) values($1,$2,$3,$4,'gpt-6.1-terra','word-chunks-v1','failed',200000)",
      ["00000000-0000-4000-8000-000000000090",USER,"00000000-0000-4000-8000-000000000099","0".repeat(64)]);
    const historical=(await db.query("select * from public.content_import_ai_runs")).rows;
    await db.exec(fs.readFileSync("supabase/migrations/202611240002_word_import_gemini_free.sql","utf8"));
    assert.deepEqual((await db.query("select * from public.content_import_ai_runs where model='gpt-6.1-terra'")).rows,historical);
    const rpc=async(action,id,hash="1".repeat(64),result=null)=>(await db.query(
      "select public.word_import_ai_usage($1,$2,$3,$4,$5::jsonb,$6,$7,$8) result",
      [action,id,"00000000-0000-4000-8000-000000000099",hash,result?JSON.stringify(result):null,1234,321,null])).rows[0].result;
    const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
    for(const uid of [RABBI,PARTICIPANT]) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec("set role authenticated");
      await assert.rejects(rpc("reserve",id(100)),/Only a Global Admin/);
      assert.equal((await db.query("select * from public.content_import_ai_runs")).rows.length,0);
      await db.exec("reset role");
    }
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);await db.exec("set role authenticated");
    const first=await rpc("reserve",id(100));assert(first.claimed);assert.equal(first.run.reserved_microusd,0);
    assert.equal(first.run.model,"gemini-3.1-flash-lite");assert.equal(first.run.prompt_version,"word-chunks-v2-gemini");
    assert.equal((await rpc("reserve",id(100))).claimed,false,"Repeated request cannot claim a second model call");
    assert.equal((await rpc("reserve",id(110))).run.id,id(100),"A fresh ID for the same running source does not duplicate the model call");
    await assert.rejects(rpc("reserve",id(101),"2".repeat(64)),/wait one minute/);
    await rpc("succeed",id(100),"1".repeat(64),{notes:[],qa:[],warnings:[]});
    assert.equal((await rpc("reserve",id(102))).run.id,id(100),"Identical source uses saved result");
    await assert.rejects(db.exec("update public.content_import_ai_runs set status='failed'"),/permission denied/);
    await db.exec("reset role");
    await db.exec("update public.content_import_ai_runs set created_at=now()-interval '2 minutes'");
    await db.exec("set role authenticated");await rpc("reserve",id(103),"3".repeat(64));await rpc("fail",id(103));
    await db.exec("reset role");await db.exec("update public.content_import_ai_runs set created_at=now()-interval '2 minutes'");
    await db.exec("set role authenticated");await rpc("reserve",id(104),"4".repeat(64));
    await db.exec("reset role");await db.exec("update public.content_import_ai_runs set created_at=now()-interval '2 minutes'");
    await db.exec("set role authenticated");
    await assert.rejects(rpc("reserve",id(105),"5".repeat(64)),/Your daily AI limit/);
    await db.exec("reset role");await db.query("update public.profiles set role='global_admin' where id=$1",[PARTICIPANT]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[PARTICIPANT]);await db.exec("set role authenticated");
    await assert.rejects(rpc("fail",id(104)),/not found/);
    await rpc("reserve",id(106),"6".repeat(64));
    await db.exec("reset role");await db.exec("update public.content_import_ai_runs set created_at=now()-interval '2 minutes'");
    await db.exec("set role authenticated");await rpc("reserve",id(107),"7".repeat(64));
    await db.exec("reset role");await db.exec("update public.content_import_ai_runs set created_at=now()-interval '2 minutes'");
    await db.exec("set role authenticated");await assert.rejects(rpc("reserve",id(108),"8".repeat(64)),/Shared daily AI limit/);
    const total=(await db.query("select count(*)::int n,sum(reserved_microusd)::int amount from public.content_import_ai_runs where model='gemini-3.1-flash-lite'")).rows[0];
    assert.deepEqual(total,{n:5,amount:0});
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[RABBI]);
    assert.equal((await db.query("select * from public.content_import_ai_runs")).rows.length,0);
    await db.exec("reset role");await db.exec("set role anon");
    await assert.rejects(rpc("reserve",id(109)),/permission denied/);
    console.log("PASS: AI response validation, private audit RLS, idempotency/cache, per-user/global limits, failure accounting and ownership.");
  }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
