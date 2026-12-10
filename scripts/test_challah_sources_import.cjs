// Exercise the deployed importer and final SQL against an isolated PostgreSQL database.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {createContentImportDatabase}=require('./content_import_test_fixture.cjs');
const {USER,RABBI,PARTICIPANT}=require('./test_learning_programs.cjs');
const {packages,manifest,sql}=require('./prepare_challah_sources_import.cjs');
const part1=JSON.parse(fs.readFileSync('supabase/imports/202610070002_challah_part1.sql','utf8').split('$hc1_payload$')[1]);
const part2=JSON.parse(fs.readFileSync('supabase/imports/202611220001_challah_part2.sql','utf8').split('$hc2_payload$')[1]);
const part3=JSON.parse(fs.readFileSync('tmp/shiur-import-preview/challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json','utf8'));
async function main(){
 const db=await createContentImportDatabase();
 try{
  for(const c of [...part1.chunks,...part2.chunks,...part3.chunks]){
   await db.query('insert into public.content_chunks(program_id,language,chunk_code,source_type,siman,workbook_title,section_key,section_title,chunk_title,chunk_summary,content_markdown,content_document,sort_order,official_shiur_number,estimated_minutes,difficulty,tags,source_file_name,source_start_page,source_end_page,is_selectable) select program_id,language,chunk_code,source_type,siman,workbook_title,section_key,section_title,chunk_title,chunk_summary,content_markdown,content_document,sort_order,official_shiur_number,estimated_minutes,difficulty,tags,source_file_name,source_start_page,source_end_page,is_selectable from jsonb_populate_record(null::public.content_chunks,$1::jsonb)',[JSON.stringify({language:'en',...c})]);
  }
  for(const l of [...part1.links,...part2.links,...part3.links])await db.query('insert into public.content_chunk_links(parent_chunk_id,related_chunk_id,relation_type) select p.id,r.id,$3 from public.content_chunks p,public.content_chunks r where p.chunk_code=$1 and r.chunk_code=$2 on conflict do nothing',[l.parent,l.related,l.relation_type]);
  const snap=async table=>(await db.query('select to_jsonb(t) row from public.'+table+' t order by to_jsonb(t)::text')).rows;
  const before=await snap('content_chunks');
  const existingLinks=await snap('content_chunk_links');
  const protectedTables=['review_packets','review_packet_items','learning_files','review_questions','review_sessions'];
  const protectedBefore={};for(const t of protectedTables)protectedBefore[t]=await snap(t);
  const image57=manifest.source57Before.content_document.blocks[0].storagePath;
  await db.query('insert into storage.objects values($1,$2,$3)',['official-learning-materials',image57,{size:100,mimetype:'image/jpeg'}]);
  const rpc=async(action,id=null,pkg=null,hash=null)=>(await db.query('select public.content_library_import($1,$2,$3::jsonb,$4) result',[action,id,pkg?JSON.stringify(pkg):null,hash])).rows[0].result;
  const as=async uid=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated');};
  for(const {pkg} of packages){
   for(const uid of [RABBI,PARTICIPANT,'']){await as(uid);await assert.rejects(rpc('save',null,pkg),/Only a Global Admin/);}
   await as(USER);
   const plan=await rpc('validate',null,pkg);assert.equal(plan.new_count,pkg.chunks.length);assert.equal(plan.new_links,0);assert.deepEqual(plan.conflicts,[]);
   const draft=await rpc('save',null,pkg);
   await assert.rejects(rpc('approve',draft.id,null,draft.package_hash),/images have not finished/);
   await db.exec('reset role');
   for(const a of pkg.assets)await db.query('insert into storage.objects values($1,$2,$3)',['official-learning-materials',a.storagePath,{size:Buffer.from(a.base64,'base64').length,mimetype:a.contentType}]);
   await as(USER);const receipt=await rpc('approve',draft.id,null,draft.package_hash);assert.equal(receipt.new_count,pkg.chunks.length);assert(receipt.committed);
   assert.equal((await rpc('validate',null,pkg)).unchanged_count,pkg.chunks.length);
  }
  await db.exec('reset role');
  const run=async text=>{try{return await db.exec(text);}catch(e){await db.exec('rollback');throw e;}};
  const preLinks=await snap('content_chunk_links');
  // A missing image or altered source must roll back every metadata and link change.
  const bad=manifest.assets[0];
  await db.query('delete from storage.objects where name=$1',[bad.storagePath]);
  await assert.rejects(run(sql),/images are not completely uploaded/);
  assert.deepEqual(await snap('content_chunk_links'),preLinks);
  await db.query('insert into storage.objects values($1,$2,$3)',['official-learning-materials',bad.storagePath,{size:bad.bytes,mimetype:bad.contentType}]);
  await db.query("update public.content_chunks set chunk_title='Changed source' where chunk_code='HC2-S58'");
  await assert.rejects(run(sql),/Source rows are missing or differ/);
  assert.deepEqual(await snap('content_chunk_links'),preLinks);
  await db.query("update public.content_chunks set chunk_title='Source 58' where chunk_code='HC2-S58'");
  const wrongReference=structuredClone(manifest);
  wrongReference.references.find(r=>r.chunk_code==='HC2-H2').program_id='summer-5786';
  const wrongSql=fs.readFileSync('scripts/challah_sources_links_template.sql','utf8').replace('__PAYLOAD__',()=>JSON.stringify(wrongReference));
  await assert.rejects(run(wrongSql),/different program/);
  await run(sql);
  for(const l of manifest.links){
   const n=await db.query('select count(*)::int n from public.content_chunk_links j join public.content_chunks p on p.id=j.parent_chunk_id join public.content_chunks r on r.id=j.related_chunk_id where p.chunk_code=$1 and r.chunk_code=$2 and j.relation_type=$3',[l.parent,l.related,l.relation_type]);assert.equal(n.rows[0].n,1);
  }
  const rows=await snap('content_chunks');
  const oldCodes=new Set(before.map(r=>r.row.chunk_code));
  assert.deepEqual(rows.filter(r=>oldCodes.has(r.row.chunk_code)&&r.row.chunk_code!=='HC1-S57'),before.filter(r=>r.row.chunk_code!=='HC1-S57'));
  const old57=before.find(r=>r.row.chunk_code==='HC1-S57').row;
  const new57=rows.find(r=>r.row.chunk_code==='HC1-S57').row;
  assert.equal(new57.id,old57.id);assert.deepEqual(new57.content_document,old57.content_document);assert.equal(new57.content_markdown,old57.content_markdown);
  assert.equal(new57.workbook_title,'Hafrashas Challah Part 2');assert.equal(new57.section_key,'H');
  assert(!new57.tags.includes('part-2-unlinked'));
  assert.equal(rows.filter(r=>r.row.program_id==='winter-5787'&&r.row.source_type==='source').length,160);
  for(const t of protectedTables)assert.deepEqual(await snap(t),protectedBefore[t]);
  const afterLinks=await snap('content_chunk_links');
  for(const old of existingLinks)assert(afterLinks.some(r=>JSON.stringify(r)===JSON.stringify(old)));
  await run(sql);assert.deepEqual(await snap('content_chunks'),rows);assert.deepEqual(await snap('content_chunk_links'),afterLinks);
  console.log('PASS: 103 source imports, 281 exact links, stable source 57 ID/image rehomed to Part 2 H, H2 reciprocal link, no duplicate images, idempotency, missing-image/conflict/wrong-program rollback, GA authorization and untouched existing material/packets.');
 }finally{await db.close();}
}
main().catch(e=>{console.error(e.message,e.where||'');process.exitCode=1;});
