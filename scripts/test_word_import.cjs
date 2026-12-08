const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
function load(file,deps={}) {
  const module={exports:{}};
  const code=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  new Function("module","exports","require",code)(module,module.exports,name=>{
    if(name in deps)return deps[name];throw new Error("Unexpected dependency "+name);
  });
  return module.exports;
}
const document=load("src/shared/documentContent.ts");
const pkgApi=load("src/shared/contentPackage.ts",{"./documentContent":document});
const word=load("src/shared/wordImport.ts",{"./contentPackage":pkgApi});
const data=JSON.parse(fs.readFileSync("tmp/word-extraction.json","utf8"));
async function main() {
  assert.deepEqual(word.validateWordChunks(data,data.proposals,[]),[]);
  const overlap=structuredClone(data.proposals);overlap[1].start=overlap[0].end;
  assert(word.validateWordChunks(data,overlap,[]).some(e=>/overlap/.test(e)));
  const gap=structuredClone(data.proposals);gap[0].end=1;
  assert(word.validateWordChunks(data,gap,[]).some(e=>/exactly one/.test(e)));
  const duplicate=structuredClone(data.proposals);duplicate[1].code=duplicate[0].code;
  assert(word.validateWordChunks(data,duplicate,[]).length);
  const badQa=structuredClone(data.proposals);badQa[5].questionEnd=badQa[5].end;
  assert(word.validateWordChunks(data,badQa,[]).some(e=>/question paragraph/.test(e)));
  assert(word.validateWordChunks(data,data.proposals,[{note:"missing",qa:"missing"}]).length);
  const blocked=structuredClone(data);blocked.documents[0].blockers=["Unsupported graphic"];
  assert(word.validateWordChunks(blocked,blocked.proposals,[]).includes("Unsupported graphic"));
  const split=structuredClone(data.proposals),first=split[0];split.splice(1,0,{...first,code:"WORDTEST-H2",start:5});first.end=4;
  assert.deepEqual(word.validateWordChunks(data,split,[]),[]);
  const notesDoc=data.documents.find(d=>d.kind==="notes");
  const expectedNotes=blocks=>{
    const ids=new Set();
    const visit=b=>b.rows?b.rows.flat().forEach(cell=>cell.blocks.forEach(visit)):
      (b.spans||[]).forEach(s=>{if(s.footnote)ids.add(s.footnote);});
    blocks.forEach(visit);
    return notesDoc.footnotes.filter(n=>ids.has(n.id)).map(n=>n.id);
  };
  for(const chunk of split.filter(c=>c.kind==="notes")) {
    const blocks=word.wordBlocks(notesDoc,chunk);
    assert.deepEqual(word.wordFootnotes(notesDoc,blocks).map(n=>n.id),expectedNotes(blocks));
  }
  assert.deepEqual(word.wordFootnotes(notesDoc,[]),[]);
  const ref=notesDoc.footnotes[0].id;
  assert.deepEqual(word.wordFootnotes(notesDoc,[{kind:"table",paragraph:1,rows:[[
    {blocks:[{kind:"paragraph",paragraph:1,spans:[{text:"",footnote:ref},{text:"",footnote:ref}]}]}
  ]]}]).map(n=>n.id),[ref],"Table references are included once");
  const original=JSON.stringify(data);
  let tables=0;
  const pkg=await word.buildWordPackage(data,data.proposals,[{note:data.proposals[0].code,qa:data.proposals[5].code}],async table=>{
    tables++;return {kind:"image",paragraph:table.paragraph,alt:"Test table",uri:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",width:1,height:1};
  });
  assert.equal(tables,3);assert.equal(pkg.chunks.length,18);assert.equal(pkg.links.length,2);
  const questions=pkg.chunks.filter(c=>c.source_type==="qa");
  assert.equal(questions.length,13);
  questions.forEach((c,i)=>{
    const marker=c.content_document.blocks.find(b=>b.kind==="question" && /^\d+[.)]$/.test(b.marker??""));
    assert.equal(marker.marker,(i+1)+")","Question numbering must continue through Word list restarts");
  });
  assert.equal(questions[5].content_document.provenance.original_question_marker,"1)");
  assert.equal(questions[5].content_document.provenance.question_number,6);
  const nested=structuredClone(data),q6=nested.proposals.find(c=>c.code.endsWith("-Q6"));
  const unit=nested.documents.find(d=>d.kind==="qa").units.find(u=>u.paragraph===q6.questionEnd);
  unit.blocks.push({kind:"list",paragraph:q6.questionEnd,level:1,marker:"1)",spans:[{text:"Numbered subpart"}]});
  const nestedPkg=await word.buildWordPackage(nested,nested.proposals,[],async table=>({
    kind:"image",paragraph:table.paragraph,alt:"Test table",
    uri:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",width:1,height:1}));
  assert.equal(nestedPkg.chunks.find(c=>c.chunk_code.endsWith("-Q6")).content_document.blocks.find(b=>b.level===1).marker,"1)");
  assert.equal(pkg.chunks.slice(0,5).reduce((n,c)=>n+c.content_document.footnotes.length,0),29);
  for(const chunk of pkg.chunks.filter(c=>c.source_type==="notes")) {
    const range=data.proposals.find(c=>c.code===chunk.chunk_code);
    assert.deepEqual(chunk.content_document.footnotes.map(n=>n.id),expectedNotes(word.wordBlocks(notesDoc,range)));
  }
  assert.equal(JSON.stringify(data),original,"Building a package must not mutate extracted source");
  assert(pkg.chunks.every(c=>c.official_shiur_number===null));
  assert(pkg.chunks.every(c=>c.content_document.provenance.sha256));
  const {createContentImportDatabase}=require("./content_import_test_fixture.cjs");
  const {USER,RABBI,PARTICIPANT}=require("./test_learning_programs.cjs");
  const db=await createContentImportDatabase();
  try {
    await db.exec("alter table storage.buckets add column file_size_limit bigint, add column allowed_mime_types text[]; alter table storage.objects enable row level security; grant select,insert,update,delete on storage.objects to authenticated;");
    await db.exec(fs.readFileSync("supabase/migrations/202611230002_word_import_sources.sql","utf8"));
    const name=USER+"/00000000-0000-4000-8000-000000000099/notes.docx";
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);await db.exec("set role authenticated");
    await db.query("insert into storage.objects values('official-import-sources',$1,'{}')",[name]);
    await assert.rejects(db.query("insert into storage.objects values('official-import-sources',$1,'{}')",[RABBI+"/00000000-0000-4000-8000-000000000099/notes.docx"]),/row-level/);
    assert.equal((await db.query("select * from storage.objects where bucket_id='official-import-sources'")).rows.length,1);
    assert.equal((await db.query("delete from storage.objects where bucket_id='official-import-sources' returning *")).rows.length,0);
    for(const uid of [RABBI,PARTICIPANT]) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
      assert.equal((await db.query("select * from storage.objects where bucket_id='official-import-sources'")).rows.length,0);
      await assert.rejects(db.query("insert into storage.objects values('official-import-sources',$1,'{}')",[uid+"/00000000-0000-4000-8000-000000000099/qa.docx"]),/row-level/);
    }
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);
    const report=(await db.query("select public.content_library_import('validate',null,$1::jsonb,null) result",[JSON.stringify(pkg)])).rows[0].result;
    assert.equal(report.new_count,18);assert.equal(report.conflicts.length,0);
    console.log("PASS: boundaries, splits, Q&A links, footnotes, unchanged source, package SQL validation and private source RLS.");
  }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
