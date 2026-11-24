const assert=require("node:assert/strict"),fs=require("node:fs");
const {createContentImportDatabase}=require("./content_import_test_fixture.cjs");
const {USER,PARTICIPANT,RABBI}=require("./test_learning_programs.cjs");
const pkg=JSON.parse(fs.readFileSync("tmp/shiur-import-preview/challah-part2/import/mySCP_Challah_Part2_Reviewed.myscp.json","utf8"));
async function main(){
  const db=await createContentImportDatabase();
  try{
    await db.exec("insert into public.content_chunks(chunk_code,source_type,program_id,workbook_title) values('HC1-A1','notes','winter-5787','Hafrashas Challah Part 1')");
    const protectedTables=["review_packets","review_packet_items","learning_files","review_questions","review_sessions"];
    const protectedBefore={};
    for(const table of protectedTables)protectedBefore[table]=(await db.query("select to_jsonb(t) row from public."+table+" t order by to_jsonb(t)::text")).rows;
    const part1Before=(await db.query("select * from public.content_chunks where chunk_code='HC1-A1'")).rows;
    const request=async(action,id=null,pack=null,hash=null)=>(await db.query(
      "select public.content_library_import($1,$2,$3::jsonb,$4) as result",[action,id,pack?JSON.stringify(pack):null,hash])).rows[0].result;
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);
    await db.exec("set role authenticated");
    const before=(await db.query("select count(*)::int n from public.content_chunks")).rows[0].n;
    let report=await request("validate",null,pkg);
    assert.equal(report.new_count,44);assert.equal(report.new_links,116);
    const draft=await request("save",null,pkg);
    assert.equal(draft.status,"draft");
    assert.equal((await request("save",null,pkg)).id,draft.id,"Same package is saved once");
    assert.equal((await request("list")).length,1);
    assert.equal((await request("get",draft.id)).package.assets.length,6);
    assert.equal((await db.query("select count(*)::int n from public.content_chunks")).rows[0].n,before);
    await assert.rejects(request("approve",draft.id,null,"wrong-hash"),/Draft changed/);
    await assert.rejects(request("approve",draft.id,null,draft.package_hash),/images have not finished/);
    assert.equal((await request("get",draft.id)).status,"draft");
    for(const user of [PARTICIPANT,RABBI,""]){
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
      assert.equal((await db.query("select * from public.content_import_batches")).rows.length,0,"Raw draft RLS");
      for(const action of ["list","get","save","validate","check","approve","discard"])
        await assert.rejects(request(action,draft.id,pkg,draft.package_hash),/Only a Global Admin/);
      await assert.rejects(db.query("insert into public.content_import_batches(package_hash,package,created_by) values('x','{}',$1)",[USER]),/permission denied/);
    }
    await db.exec("reset role");
    for(const table of protectedTables)assert.deepEqual((await db.query("select to_jsonb(t) row from public."+table+" t order by to_jsonb(t)::text")).rows,protectedBefore[table]);
    assert.deepEqual((await db.query("select * from public.content_chunks where chunk_code='HC1-A1'")).rows,part1Before);
    await db.exec("set role anon");
    await assert.rejects(request("list"),/permission denied/);
    await db.exec("reset role");
    for(const a of pkg.assets) await db.query("insert into storage.objects values($1,$2,$3)",["official-learning-materials",a.storagePath,
      {size:Buffer.from(a.base64,"base64").length,mimetype:a.contentType}]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);
    await db.exec("set role authenticated");
    report=await request("approve",draft.id,null,draft.package_hash);
    assert.equal(report.committed,true);assert.equal(report.new_count,44);
    assert.deepEqual(await request("approve",draft.id,null,draft.package_hash),report);
    await assert.rejects(request("discard",draft.id),/Only a draft/);
    assert.equal((await request("validate",null,pkg)).unchanged_count,44);
    const reordered=structuredClone(pkg);reordered.chunks[0].content_document.blocks.reverse();
    assert.deepEqual((await request("validate",null,reordered)).conflicts,[pkg.chunks[0].chunk_code],"Paragraph order changes are conflicts");
    const edited=structuredClone(pkg);edited.chunks[0].chunk_title="Different wording";
    const conflicting=await request("save",null,edited);
    assert.deepEqual(conflicting.plan.conflicts,[pkg.chunks[0].chunk_code]);
    await assert.rejects(request("approve",conflicting.id,null,conflicting.package_hash),/Import blocked/);
    await request("discard",conflicting.id);
    assert.equal((await request("list")).length,1);
    for(const change of [
      p=>{p.language="he";},p=>{p.chunks[0].program_id="summer-5786";},
      p=>{p.chunks.push(p.chunks[0]);},p=>{p.links[0].related="95-B1";},
      p=>{p.assets[0].sha256="0".repeat(64);},p=>{p.chunks[0].content_document.blocks[0].kind="table";},
      p=>{p.chunks[0].content_document.blocks[0].spans[0].href="javascript:alert(1)";},
      p=>{p.chunks[0].created_by=USER;},p=>{p.chunks[0].content_document.blocks[0].tabStops="bad";},
      p=>{p.chunks.find(c=>c.source_type==="qa").content_document.blocks=p.chunks[0].content_document.blocks;}
    ]){
      const bad=structuredClone(pkg);change(bad);await assert.rejects(request("save",null,bad));
    }
    assert.equal((await db.query("select count(*)::int n from public.content_chunks")).rows[0].n,before+44);
    await db.exec("reset role");
    const audit=(await db.query("select approved_by,approved_at,status from public.content_import_batches where id=$1",[draft.id])).rows[0];
    assert.equal(audit.approved_by,USER);assert(audit.approved_at);assert.equal(audit.status,"imported");
    for(const table of protectedTables)assert.deepEqual((await db.query("select to_jsonb(t) row from public."+table+" t order by to_jsonb(t)::text")).rows,protectedBefore[table]);
    assert.deepEqual((await db.query("select * from public.content_chunks where chunk_code='HC1-A1'")).rows,part1Before);
    await db.exec(fs.readFileSync("supabase/imports/202611220001_challah_part2.sql","utf8"));
    console.log("PASS: private draft RLS, all-role RPC denial, hashes/images, no-op reimport, conflicts, atomic approval, audit and malformed-package rejection.");
  }finally{await db.close();}
}
main().catch(e=>{console.error(e.message,e.where??"");process.exitCode=1;});
