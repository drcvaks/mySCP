// Real import RPC in isolated PostgreSQL. Never contacts the live project.
const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript"),vm=require("node:vm");
const {createContentImportDatabase}=require("./content_import_test_fixture.cjs");
const {USER,RABBI,PARTICIPANT}=require("./test_learning_programs.cjs");
const pkg=JSON.parse(fs.readFileSync("tmp/shiur-import-preview/challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json","utf8"));
const source=fs.readFileSync("app/(tabs)/shiur-builder.tsx","utf8");
const ast=ts.createSourceFile("builder.tsx",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const names=new Set(["groupChunksBySection","sectionKeyForChunk","sectionCodeForChunk","sectionTitleForChunk","sourceLabelForChunk","isSupplementalChunk"]);
const declarations=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.has(n.name?.text)).map(n=>n.getText(ast)).join("\n");
const context={SUMMER_PROGRAM:"summer-5786",hebrewSectionLabels:{}};vm.createContext(context);
vm.runInContext(ts.transpileModule(declarations,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,context);
const map=row=>({programId:row.program_id,workbookTitle:row.workbook_title,chunkCode:row.chunk_code,
  sourceType:row.source_type,sectionKey:row.section_key,sectionTitle:row.section_title,
  sortOrder:row.sort_order,tags:row.tags||[],language:"en"});
const group=rows=>JSON.parse(JSON.stringify(context.groupChunksBySection(rows.map(map))));
const part2=JSON.parse(fs.readFileSync("supabase/imports/202611220001_challah_part2.sql","utf8").split("$hc2_payload$")[1]);
const part1=JSON.parse(fs.readFileSync("supabase/imports/202610070002_challah_part1.sql","utf8").split("$hc1_payload$")[1]);
assert.equal(pkg.chunks.length,59);assert.equal(pkg.links.length,66);assert.equal(pkg.assets.length,2);
assert.equal(pkg.chunks.reduce((n,c)=>n+c.content_document.footnotes.length,0),25);
assert(pkg.chunks.every(c=>c.official_shiur_number===null&&c.chunk_summary===null));
const codes=new Set([...part1.chunks,...part2.chunks].map(c=>c.chunk_code));
assert(pkg.chunks.every(c=>!codes.has(c.chunk_code)));
assert(!pkg.links.some(l=>l.parent==="HC3-N2"&&l.related==="HC3-Q02"));
const allNotes=[...part1.chunks,...part2.chunks,...pkg.chunks].filter(c=>c.source_type==="notes");
const groups=group(allNotes.reverse());
const part3=groups.filter(g=>g.chunks[0].workbookTitle==="Hafrashas Challah Part 3");
assert.deepEqual(part3.map(g=>g.chunks[0].sectionKey),[..."MNOPQRSTUV","W"]);
assert.equal(part3.at(-1).title,"Conclusion (Supplemental)");
assert.deepEqual(groups.filter(g=>g.chunks[0].workbookTitle!=="Hafrashas Challah Part 3"),group(allNotes.filter(c=>!c.chunk_code.startsWith("HC3-"))));
for(const g of groups)assert(g.chunks.every((c,i)=>!i||g.chunks[i-1].sortOrder<=c.sortOrder));
const qGroups=group(pkg.chunks.filter(c=>c.source_type==="qa"));
assert.deepEqual(qGroups.map(g=>g.chunks[0].sectionKey),[..."MNOPQRSTUV"]);
async function main(){
  const db=await createContentImportDatabase();
  try{
    // Insert both prior workbooks without changing their source data.
    for(const sourceRow of [...part1.chunks,...part2.chunks]){
      const row={language:"en",...sourceRow};
      await db.query("insert into public.content_chunks(program_id,language,chunk_code,source_type,siman,workbook_title,section_key,section_title,chunk_title,chunk_summary,content_markdown,content_document,sort_order,official_shiur_number,estimated_minutes,difficulty,tags,source_file_name,source_start_page,source_end_page,is_selectable) select program_id,language,chunk_code,source_type,siman,workbook_title,section_key,section_title,chunk_title,chunk_summary,content_markdown,content_document,sort_order,official_shiur_number,estimated_minutes,difficulty,tags,source_file_name,source_start_page,source_end_page,is_selectable from jsonb_populate_record(null::public.content_chunks,$1::jsonb)",[JSON.stringify(row)]);
    }
    const before=(await db.query("select to_jsonb(c) row from public.content_chunks c order by c.chunk_code")).rows;
    const protectedTables=["review_packets","review_packet_items","learning_files","review_questions","review_sessions"];
    const protectedBefore={};for(const t of protectedTables)protectedBefore[t]=(await db.query("select to_jsonb(r) row from public."+t+" r order by to_jsonb(r)::text")).rows;
    const rpc=async(action,id=null,pack=null,hash=null)=>(await db.query("select public.content_library_import($1,$2,$3::jsonb,$4) result",[action,id,pack?JSON.stringify(pack):null,hash])).rows[0].result;
    const asUser=async uid=>{await db.exec("reset role");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec("set role authenticated");};
    await asUser(USER);
    let plan=await rpc("validate",null,pkg);assert.equal(plan.new_count,59);assert.equal(plan.new_links,66);assert.deepEqual(plan.conflicts,[]);
    const draft=await rpc("save",null,pkg);
    assert.equal((await rpc("save",null,pkg)).id,draft.id);
    await assert.rejects(rpc("approve",draft.id,null,draft.package_hash),/images have not finished/);
    for(const uid of [RABBI,PARTICIPANT,""]){
      await asUser(uid);await assert.rejects(rpc("approve",draft.id,null,draft.package_hash),/Only a Global Admin/);
    }
    await db.exec("reset role");
    for(const asset of pkg.assets)await db.query("insert into storage.objects values($1,$2,$3)",["official-learning-materials",asset.storagePath,{size:Buffer.from(asset.base64,"base64").length,mimetype:asset.contentType}]);
    await asUser(USER);
    plan=await rpc("approve",draft.id,null,draft.package_hash);
    assert.equal(plan.new_count,59);assert.equal(plan.new_links,66);assert.equal(plan.committed,true);
    assert.equal((await rpc("validate",null,pkg)).unchanged_count,59);
    assert.deepEqual(await rpc("approve",draft.id,null,draft.package_hash),plan);
    const wrong=structuredClone(pkg);wrong.chunks[0].chunk_title="Unreviewed overwrite";
    const conflict=await rpc("save",null,wrong);assert.deepEqual(conflict.plan.conflicts,["HC3-M1"]);
    await assert.rejects(rpc("approve",conflict.id,null,conflict.package_hash),/Import blocked/);
    await db.exec("reset role");
    assert.deepEqual((await db.query("select to_jsonb(c) row from public.content_chunks c where chunk_code not like 'HC3-%' order by chunk_code")).rows,before);
    for(const t of protectedTables)assert.deepEqual((await db.query("select to_jsonb(r) row from public."+t+" r order by to_jsonb(r)::text")).rows,protectedBefore[t]);
    const imported=(await db.query("select * from public.content_chunks where chunk_code like 'HC3-%'")).rows;
    assert.equal(imported.length,59);
    assert.equal(imported.reduce((n,c)=>n+c.content_document.footnotes.length,0),25);
    console.log("PASS: actual additive import RPC, 59 unique chunks/66 links/25 footnotes/2 assets, idempotency, conflicts and authorization; all Part 1/2 rows and packets unchanged; sections and Q&A ordered across all three workbooks.");
  }finally{await db.close();}
}
main().catch(e=>{console.error(e.message,e.where||"");process.exitCode=1;});
