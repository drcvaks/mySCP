const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
function load(file,deps={}){
  const module={exports:{}};
  const code=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  new Function("module","exports","require",code)(module,module.exports,name=>{
    if(name in deps)return deps[name];throw new Error("Unexpected dependency "+name);
  });
  return module.exports;
}
const document=load("src/shared/documentContent.ts");
const api=load("src/shared/contentPackage.ts",{"./documentContent":document});
const raw=fs.readFileSync("tmp/shiur-import-preview/challah-part2/import/mySCP_Challah_Part2_Reviewed.myscp.json","utf8");
const pkg=api.parseContentPackage(raw);
assert.equal(pkg.chunks.length,44);assert.equal(api.parseContentPackage(api.CONTENT_PACKAGE_TEMPLATE).chunks.length,2);
for(const c of pkg.chunks){
  const doc=api.previewContentDocument(pkg,c.chunk_code);
  assert(document.readRichContent(doc));
  assert(doc.blocks.every(b=>!b.storagePath),"Preview images never request private storage");
}
assert.equal(JSON.stringify(pkg),JSON.stringify(JSON.parse(raw)),"Preview does not mutate package");
for(const mutate of [
  p=>{p.language="he";},p=>{p.chunks[0].program_id="wrong";},p=>{p.chunks.push(p.chunks[0]);},
  p=>{p.links[0].related="95-B1";},p=>{p.chunks[0].content_document.blocks[0].tabStops="bad";},
  p=>{p.chunks[0].content_document.blocks[0].spans[0].href="javascript:alert(1)";},
  p=>{p.chunks[0].content_document.blocks[0].kind="table";},
  p=>{p.chunks[0].content_document.blocks[0].spans[0].footnote=9999;}
]){
  const bad=structuredClone(pkg);mutate(bad);assert.throws(()=>api.parseContentPackage(JSON.stringify(bad)));
}
const scope=fs.readFileSync("src/shared/ContentLibraryImport.tsx","utf8");
assert(scope.includes('profile?.role !== "global_admin"'));
const uploadScope=fs.readFileSync("src/shared/officialAssetUploads.ts","utf8");
assert(/upsert:\s*false/.test(uploadScope));
console.log("PASS: 44-chunk package and template parse; local-only image preview, immutable input, scoped metadata and malformed package checks.");
async function testUploads(){
  const snippet=uploadScope.slice(uploadScope.indexOf("export async function contentImportImageBytes("));
  const code=ts.transpileModule(snippet,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const stored=new Map();let interrupted=false,uploads=0;
  const bucket={
    download:async name=>stored.has(name)?{data:new Blob([stored.get(name)]),error:null}:{data:null,error:{message:"not found"}},
    upload:async(name,bytes,options)=>{
      assert.equal(options.upsert,false);uploads++;
      if(uploads===2&&!interrupted){interrupted=true;return {error:{message:"interrupted"}};}
      stored.set(name,Buffer.from(bytes));return {error:null};
    }
  };
  const exports={};
  class NativeFileReader{
    readAsDataURL(blob){this.result="data:image/png;base64,"+blob.base64;this.onload();}
  }
  new Function("exports","supabase","toByteArray","FileReader",code)(exports,{storage:{from:name=>{assert.equal(name,"official-learning-materials");return bucket;}}},require("base64-js").toByteArray,NativeFileReader);
  assert.deepEqual(Array.from(await exports.contentImportImageBytes({base64:Buffer.from("native").toString("base64")})),Array.from(Buffer.from("native")));
  await assert.rejects(exports.uploadContentImportImages(pkg),/Image upload did not complete/);
  assert.equal(stored.size,1);
  await exports.uploadContentImportImages(pkg);
  assert.equal(stored.size,6);assert.equal(uploads,7);
  stored.set(pkg.assets[0].storagePath,Buffer.from("wrong"));
  await assert.rejects(exports.uploadContentImportImages(pkg),/different checksum/);
  assert.equal(uploads,7);
  console.log("PASS: interrupted image uploads resume without duplicate writes; existing incorrect images are never overwritten.");
}
testUploads().catch(error=>{console.error(error);process.exitCode=1;});
