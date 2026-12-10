// Package the approved source images for the existing UI; finalize cross-workbook links separately.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'tmp/shiur-import-preview/challah-sources-parts2-3');
const data = JSON.parse(fs.readFileSync(path.join(dir, 'review-package.json'), 'utf8'));
const destination = path.join(dir, 'import');
fs.mkdirSync(destination, {recursive:true});
assert.equal(data.chunks.length, 103);
assert.equal(data.links.length, 281);
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'Content/Hafrashas Challah Part 3',data.report.pdf))).digest('hex'),data.report.pdfSha256);
function load(file, dependencies={}) {
  const mod={exports:{}};
  new Function('module','exports','require',ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(mod,mod.exports,n=>{assert(n in dependencies);return dependencies[n];});
  return mod.exports;
}
const doc = load('src/shared/documentContent.ts');
const {parseContentPackage} = load('src/shared/contentPackage.ts',{'./documentContent':doc});
const packages = [2,3].map(part=>{
  const chunks=data.chunks.filter(c=>c.workbook_title==='Hafrashas Challah Part '+part);
  const assets=chunks.map(c=>{
    const s=data.report.sources.find(s=>s.code===c.chunk_code);
    const raw=fs.readFileSync(path.join(dir,s.asset));
    const sha256=crypto.createHash('sha256').update(raw).digest('hex');
    assert.equal(sha256,s.sha256);
    return {storagePath:'sha256/'+sha256+'.jpg',sha256,contentType:'image/jpeg',base64:raw.toString('base64')};
  });
  const pkg={format:'myscp.content-package.v1',program_id:'winter-5787',workbook_title:'Hafrashas Challah Part '+part,
    language:'en',chunks,links:[],assets};
  parseContentPackage(JSON.stringify(pkg));
  const file='mySCP_Challah_Part'+part+'_Sources.myscp.json';
  fs.writeFileSync(path.join(destination,file),JSON.stringify(pkg,null,2));
  return {part,file,pkg};
});
const h2=data.references.find(c=>c.chunk_code==='HC2-H2');
assert(h2.tags.includes('source:57'));
const source57After={...data.existing57,language:'en',siman:h2.siman,workbook_title:h2.workbook_title,
  section_key:h2.section_key,section_title:h2.section_title,chunk_summary:null,sort_order:570,
  official_shiur_number:h2.official_shiur_number,
  tags:data.existing57.tags.filter(t=>!['challah-part-1','part-2-unlinked'].includes(t)).concat('challah-part-2')};
const references=data.references.filter(c=>data.links.some(l=>l.parent===c.chunk_code||l.related===c.chunk_code))
  .map(c=>({chunk_code:c.chunk_code,program_id:c.program_id,language:c.language,source_type:c.source_type,workbook_title:c.workbook_title}));
const manifest={program:'winter-5787',bucket:'official-learning-materials',chunks:data.chunks,links:data.links,references,
  assets:packages.flatMap(p=>p.pkg.assets.map(a=>({storagePath:a.storagePath,sha256:a.sha256,contentType:a.contentType,bytes:Buffer.from(a.base64,'base64').length}))),
  source57Before:{language:'en',...data.existing57},source57After};
assert.equal(manifest.links.filter(l=>l.parent==='HC1-S57'||l.related==='HC1-S57').length,2);
const template=fs.readFileSync(path.join(root,'scripts/challah_sources_links_template.sql'),'utf8');
const sql=template.replace('__PAYLOAD__',()=>JSON.stringify(manifest));
fs.writeFileSync(path.join(destination,'finalize-source-links.sql'),sql);
fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2));
fs.writeFileSync(path.join(destination,'README.txt'),
  'Approved sources 58-160, Winter 5787 English canonical library.\n'+
  '1. In Global Admin > Official Content Library choose mySCP_Challah_Part2_Sources.myscp.json.\n'+
  '   Open Review, Save Draft, Check Library, mark reviewed, Approve & Import (34 sources, 0 links).\n'+
  '2. Repeat for mySCP_Challah_Part3_Sources.myscp.json (69 sources, 0 links).\n'+
  '3. In the SAME Supabase project SQL Editor run finalize-source-links.sql.\n'+
  '   It verifies all 103 sources and images, adds 281 directional links, and rehomes existing HC1-S57\n'+
  '   into Part 2 section H while retaining its ID, image and content. H2 connects both ways.\n'+
  '   Other existing Notes/Q&A/Source content and all packets remain untouched.\n'+
  'The SQL is transactional, conflict-checked and safe to repeat. Missing or changed source rows abort it.\n'+
  'Until step 3 the new sources are selectable but automatic suggestions are not connected.\n'+
  'No application deployment or schema change is required. Nothing is published to a chaburah.\n');
console.log(packages.map(p=>p.file+': '+p.pkg.chunks.length+' sources, '+Buffer.byteLength(JSON.stringify(p.pkg))+' bytes').join('\n'));
console.log('Finalize: 281 directional links; HC1-S57 retained and moved to Part 2 section H; nothing uploaded.');
module.exports={packages,manifest,sql,destination};
