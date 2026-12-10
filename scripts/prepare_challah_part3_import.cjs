// Compile the user-approved preview into the existing additive content-import contract.
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),assert=require("node:assert/strict"),ts=require("typescript");
const root=path.resolve(__dirname,".."),directory=path.join(root,"tmp/shiur-import-preview/challah-part3");
const native=JSON.parse(fs.readFileSync(path.join(directory,"app-rendering.json"),"utf8"));
const reviewed=JSON.parse(fs.readFileSync(path.join(directory,"review-package.json"),"utf8"));
assert.equal(native.chunks.length,59);assert.equal(reviewed.report.stats.recommendedLinks,33);
assert.deepEqual(reviewed.report.errors,[]);
assert.deepEqual(native.chunks.map(c=>c.chunk_code),reviewed.chunks.map(c=>c.chunk_code));
for(const source of reviewed.report.sourceFiles){
  const raw=fs.readFileSync(path.join(root,"Content/Hafrashas Challah Part 3/Hafrashas Challah Part 3",source.filename));
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"),source.sha256);
}
const destination=path.join(directory,"import");fs.mkdirSync(path.join(destination,"assets"),{recursive:true});
const assets=new Map(),byCode=new Map(native.chunks.map(c=>[c.chunk_code,c]));
function inline(spans){
  return (spans||[]).map(s=>{
    const match=/^(\s*)(.*?)(\s*)$/s.exec(s.text),before=match[1],after=match[3];let text=match[2];
    if(text){if(s.underline)text="<u>"+text+"</u>";if(s.italic)text="*"+text+"*";if(s.bold)text="**"+text+"**";
      if(s.href)text="["+text+"]("+s.href+")";}
    return before+text+after;
  }).join("");
}
function markdown(doc){
  const lines=doc.blocks.map(b=>{
    if(b.kind==="image")return "!["+b.alt+"]"+"(storage://official-learning-materials/"+b.storagePath+")";
    const text=inline(b.spans);
    if(b.kind==="heading")return "### "+(b.marker?b.marker+" ":"")+text;
    if(b.kind==="list"||b.kind==="question")return "  ".repeat(b.level||0)+(b.marker||"-")+" "+text;
    return text;
  });
  if(doc.footnotes.length)lines.push("Source Notes",...doc.footnotes.map(n=>"["+n.id+"]: "+n.blocks.map(b=>inline(b.spans)).join("\n")));
  return lines.join("\n\n").trim();
}
const selectedLinks=reviewed.links.filter(l=>l.recommended);
const rows=native.chunks.map((chunk,index)=>{
  const doc=structuredClone(chunk.content_document);
  for(const block of [...doc.blocks,...doc.footnotes.flatMap(n=>n.blocks)]){
    delete block.assetPath;
    if(block.kind!=="image")continue;
    const match=/^data:image\/png;base64,(.+)$/.exec(block.uri);assert(match,"Only reviewed table pictures are expected");
    const raw=Buffer.from(match[1],"base64"),sha256=crypto.createHash("sha256").update(raw).digest("hex");
    const storagePath="sha256/"+sha256+".png";
    assert(raw.length<=1572864);
    assets.set(storagePath,{storagePath,sha256,contentType:"image/png",base64:raw.toString("base64")});
    fs.writeFileSync(path.join(destination,"assets",sha256+".png"),raw);
    delete block.uri;block.storagePath=storagePath;
  }
  let section=chunk;
  if(chunk.source_type==="qa"){
    const candidates=selectedLinks.filter(l=>l.qa===chunk.chunk_code);
    const primary=candidates.find(l=>l.strength==="direct")||candidates[0];assert(primary);
    section=byCode.get(primary.note);assert(section.source_type==="notes");
  }
  const related=selectedLinks.filter(l=>l.note===chunk.chunk_code||l.qa===chunk.chunk_code);
  doc.provenance={file:chunk.source_file_name,sha256:chunk.source_sha256,
    paragraph_range:chunk.paragraph_range,paragraph_numbering:"direct-body-paragraphs-1-based",
    original_source_span:chunk.source_span,original_handoff_span:chunk.original_source_span||null,
    original_section_key:chunk.section_key,
    ...(chunk.source_type==="qa"?{question_number:chunk.question_number,original_question_marker:chunk.original_question_marker}:{}),
    review:"User approved Part 3 local preview; original wording preserved"};
  doc.editorial_links=related.map(l=>({code:l.note===chunk.chunk_code?l.qa:l.note,strength:l.strength,status:"approved"}));
  doc.editorial_context=chunk.context||[];
  doc.reviewed_source_notices=chunk.issues.filter(id=>["lasagna","cookie","incomplete"].includes(id));
  if(chunk.source_type==="qa"){
    doc.official_question_text=chunk.question_text;doc.official_answer_text=chunk.answer_text;
  }
  return {program_id:"winter-5787",language:"en",chunk_code:chunk.chunk_code,source_type:chunk.source_type,
    workbook_title:"Hafrashas Challah Part 3",siman:"Hafrashas Challah Part 3",
    section_key:chunk.supplemental?"W":section.section_key,section_title:chunk.supplemental?"Conclusion (Supplemental)":section.section_title,chunk_title:chunk.chunk_title,chunk_summary:null,
    content_markdown:markdown(doc),content_document:doc,sort_order:(index+1)*10,official_shiur_number:null,estimated_minutes:null,
    difficulty:"core",tags:["challah-part-3",...(chunk.supplemental?["supplemental"]:[]),...chunk.sourceNumbers.map(n=>"source:"+n)],
    source_file_name:chunk.source_file_name,source_start_page:null,source_end_page:null,is_selectable:true};
});
const links=selectedLinks.flatMap(l=>[
  {parent:l.note,related:l.qa,relation_type:"related_qa"},{parent:l.qa,related:l.note,relation_type:"related_note"}
]);
const pkg={format:"myscp.content-package.v1",program_id:"winter-5787",workbook_title:"Hafrashas Challah Part 3",
  language:"en",chunks:rows,links,assets:[...assets.values()]};
function load(file,deps={}){
  const module={exports:{}},code=ts.transpileModule(fs.readFileSync(path.join(root,file),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  new Function("module","exports","require",code)(module,module.exports,n=>{assert(n in deps);return deps[n];});
  return module.exports;
}
const content=load("src/shared/documentContent.ts");
const parser=load("src/shared/contentPackage.ts",{"./documentContent":content});
parser.parseContentPackage(JSON.stringify(pkg));
assert.equal(pkg.assets.length,2);assert.equal(pkg.links.length,66);
const packageFile=path.join(destination,"mySCP_Challah_Part3_Reviewed.myscp.json");
fs.writeFileSync(packageFile,JSON.stringify(pkg,null,2));
const manifest={program:pkg.program_id,workbook:pkg.workbook_title,bucket:"official-learning-materials",
  assets:pkg.assets.map(a=>({storagePath:a.storagePath,file:"assets/"+path.basename(a.storagePath),sha256:a.sha256,
    contentType:a.contentType,bytes:Buffer.from(a.base64,"base64").length}))};
manifest.bytes=manifest.assets.reduce((n,a)=>n+a.bytes,0);
fs.writeFileSync(path.join(destination,"manifest.json"),JSON.stringify(manifest,null,2));
fs.writeFileSync(path.join(destination,"review-metadata.json"),JSON.stringify({
  status:"approved-for-import",sourceFiles:reviewed.report.sourceFiles,
  includedLinks:selectedLinks,excludedLinks:reviewed.links.filter(l=>!l.recommended),
  sourceNoticesPreserved:reviewed.report.issues.filter(i=>i.severity==="review"),
  originalTables:reviewed.tables,footnotes:reviewed.report.footnoteAssignments,
  conclusion:"Supplemental notes after V, using original Word W as order key; stable HC3-CONCLUSION1 ID retained",
  summary:"59 additive chunks; 33 reciprocal link pairs; 2 shared table pictures; no week assignments; no source wording changed"
},null,2));
console.log(packageFile);
console.log("59 chunks, 66 directional links, 25 footnotes, 2 shared assets. Nothing uploaded.");
module.exports={pkg,destination};
