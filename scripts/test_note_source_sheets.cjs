const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
const cache=new Map();
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const module={exports:{}};cache.set(file,module);
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('module','exports','require',code)(module,module.exports,name=>load(path.resolve(path.dirname(file),name+'.ts')));return module.exports;}
const {sourceSheetsForNote:linked,sourceSheetDocument:doc}=load('src/shared/noteSourceSheets.ts');
const chunk=(id,sourceType='source',extra={})=>({id,chunkCode:id,chunkTitle:id,sourceType,programId:'winter-5787',isSelectable:true,...extra});
const note=chunk('HC1-B4','notes'),s7=chunk('HC1-S7'),s10=chunk('HC1-S10'),other=chunk('other','source',{programId:'summer-5787'}),hidden=chunk('hidden','source',{isSelectable:false});
const relation=(parent,related,type='related_source')=>({id:parent+'-'+related+type,parentChunkId:parent,relatedChunkId:related,relationType:type});
const sources=[note,s7,s10,other,hidden,chunk('qa','qa')],links=[relation(note.id,s10.id),relation(s7.id,note.id,'related_note'),relation(note.id,s7.id),relation(note.id,'missing'),relation(note.id,'qa'),relation(note.id,other.id),relation(note.id,hidden.id),relation('unrelated','HC1-S7')];
const map=new Map(sources.map(c=>[c.id,c])),before=JSON.stringify({sources,links});
assert.deepEqual(linked(note,map,links).map(c=>c.id),['HC1-S7','HC1-S10']);
assert.deepEqual(linked({...note,language:'he'},map,links).map(c=>c.id),['HC1-S7','HC1-S10']);
assert.deepEqual(linked({...note,sourceType:'qa'},map,links),[]);
assert.deepEqual(linked(note,map,[]),[]);assert.equal(JSON.stringify({sources,links}),before);
const rich={version:1,blocks:[{kind:'image',paragraph:1,storagePath:'sha256/original.jpg'}],footnotes:[]};
assert.equal(doc(chunk('s','source',{contentDocument:rich})),rich);
const legacy=doc(chunk('s','source',{contentMarkdown:'![Source](data:image/png;base64,YQ==)\n\nLabel'}));
assert.equal(legacy.blocks[0].kind,'image');assert.equal(legacy.blocks[1].spans[0].text,'Label');
assert.equal(doc(chunk('bad','source',{contentMarkdown:'![Unsafe](javascript:alert(1))'})).blocks[0].kind,'paragraph');
const read=p=>JSON.parse(fs.readFileSync('tmp/shiur-import-preview/'+p,'utf8'));
const p1=read('challah-part1/import/payload.json'),p2=read('challah-part2/import/payload.json'),p3=read('challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json'),ss=read('challah-sources-parts2-3/import/manifest.json');
const rows=[...p1.chunks,...p2.chunks,...p3.chunks,...ss.chunks].map(c=>c.chunk_code==='HC1-S57'?ss.source57After:c);
const all=new Map(rows.map(c=>[c.chunk_code,chunk(c.chunk_code,c.source_type,{chunkTitle:c.chunk_title,workbookTitle:c.workbook_title,sectionKey:c.section_key})]));
const pairs=[...p1.links,...p2.links,...p3.links,...ss.links].map(l=>relation(l.parent,l.related,l.type));
assert(linked(all.get('HC2-H2'),all,pairs).some(c=>c.id==='HC1-S57'),'Reuse canonical Source 57 across workbook boundary');
let total=0;for(const n of all.values())if(n.sourceType==='notes'){const found=linked(n,all,pairs);total+=found.length;assert.equal(new Set(found.map(c=>c.id)).size,found.length);assert(found.every(c=>c.sourceType==='source'));}
assert(total>100);assert.equal(linked(all.get('HC1-A1'),all,pairs).length,0,'Do not invent references for the introduction');
console.log('PASS: actual linked sources across all three parts, Source 57, reciprocal deduplication, natural order, program/language isolation, missing-link handling and legacy image rendering.');
