const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
const cache=new Map();
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const module={exports:{}};cache.set(file,module);
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('module','exports','require',code)(module,module.exports,name=>load(path.resolve(path.dirname(file),name+'.ts')));return module.exports;}
const {officialMaterialSections:group,officialMaterialSectionLabel:label}=load('src/shared/officialMaterialSections.ts');
const row=(code,section,title='Section topic',extra={})=>({id:code,code,title:code,section,section_title:title,program_id:'winter-5787',workbook:'Challah Part 1',source_type:'notes',has_hebrew:false,...extra});
const rows=[row('HC1-C10','C'),row('HC1-B2','B'),row('HC1-C2','C'),row('HC1-C3','C'),row('HC1-B1','B'),
 row('HC1-Q01','A','Introduction',{source_type:'qa'}),row('HC1-A1','A','Introduction'),row('HC3-CONCLUSION1','W','Conclusion (Supplemental)'),row('HC3-Z1','Z')];
const before=JSON.stringify(rows),groups=group(rows);
assert.deepEqual(groups.filter(g=>g.entries[0].source_type==='notes').map(g=>g.section),['A','B','C','Z','W']);
assert.deepEqual(groups.find(g=>g.section==='C').entries.map(e=>e.code),['HC1-C2','HC1-C3','HC1-C10']);
assert.equal(label(groups.find(g=>g.section==='A'&&g.entries[0].source_type==='notes')),'Section A - Introduction');
assert.equal(groups.find(g=>g.entries[0].source_type==='qa').section,'A','Question codes do not determine their Notes section');
assert.equal(label(groups.find(g=>g.supplemental)),'Conclusion (Supplemental)');
assert.equal(group([row('95-C1','Other')])[0].section,'C');
assert.equal(group([row('X-A1','A'),row('Y-A1','A','Section topic',{workbook:'Other packet'}),row('Z-A1','A','Section topic',{program_id:'summer-5787'})]).length,3);
assert.equal(JSON.stringify(rows),before,'Do not mutate source entries or identifiers');
assert(groups.flatMap(g=>g.entries).every(e=>rows.includes(e)));
for(const file of ['challah-part1/import/payload.json','challah-part2/import/payload.json','challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json']){
 const pkg=JSON.parse(fs.readFileSync('tmp/shiur-import-preview/'+file,'utf8'));
 for(const kind of ['notes','qa']){
  const entries=pkg.chunks.filter(c=>c.source_type===kind).map(c=>row(c.chunk_code,c.section_key,c.section_title,{workbook:c.workbook_title,source_type:kind}));
  const sections=group(entries);assert.equal(sections.flatMap(g=>g.entries).length,entries.length);
  assert(sections.every(g=>g.title));assert.equal(new Set(sections.flatMap(g=>g.entries.map(e=>e.id))).size,entries.length);
 }
}
console.log('PASS: titled section folders, natural chunk/section order, QA section mapping, packet/program isolation, supplemental ordering and unchanged source data.');
