const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
const originalLoader=require.extensions['.ts'];
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {officialPreviewModel}=require('../src/shared/officialPreviewModel.ts');
require.extensions['.ts']=originalLoader;
const {EditorState,TextSelection}=require('prosemirror-state'),{toggleMark}=require('prosemirror-commands');
const {history,undo,redo}=require('prosemirror-history');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const docs=[];
for(const file of ['challah-part1/import/payload.json','challah-part2/import/payload.json','challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json','challah-hebrew-part1/import/payload.json']){
 const pkg=read('tmp/shiur-import-preview/'+file);
 for(const chunk of (Array.isArray(pkg)?pkg:pkg.chunks).filter(c=>['notes','qa'].includes(c.source_type)))docs.push({code:chunk.chunk_code,document:chunk.content_document});
}
for(const fixture of docs){const model=officialPreviewModel(fixture.document);assert.deepEqual(model.decode(model.doc),fixture.document,'Lossless round trip '+fixture.code);}
const source={version:1,language:'en',provenance:{keep:true},blocks:[
 {kind:'paragraph',paragraph:1,text:'Hello Hebrew חלה source1 end',indent:18,tabStops:[{position:36,alignment:'left'}],spans:[{text:'Hello ',bold:true},{text:'Hebrew חלה ',italic:true,color:'#C00000'},{text:'source',href:'https://example.org'},{text:'1',footnote:1},{text:' end'}]},
 {kind:'image',paragraph:2,storagePath:'sha256/test.png',alt:'Protected picture',width:200,height:100}
],footnotes:[{id:1,blocks:[{kind:'paragraph',paragraph:1,rtl:true,spans:[{text:'הערה',underline:true}]}]}]};
const model=officialPreviewModel(source);let state=EditorState.create({doc:model.doc,plugins:[model.protection]});
const apply=tr=>{state=state.applyTransaction(tr).state;};
apply(state.tr.setSelection(TextSelection.create(state.doc,1,4)));toggleMark(model.schema.marks.underline)(state,apply);
let edited=model.decode(state.doc);assert(edited.blocks[0].spans[0].underline);assert.equal(edited.blocks[0].spans.map(s=>s.text).join(''),source.blocks[0].text);
assert.deepEqual(edited.blocks[1],source.blocks[1]);assert.deepEqual(edited.footnotes,source.footnotes);
apply(state.tr.setSelection(TextSelection.create(state.doc,2,12)));apply(state.tr.insertText('Replacement '));
edited=model.decode(state.doc);assert(edited.blocks[0].spans.some(s=>s.color==='#C00000'));assert(edited.blocks[0].spans.some(s=>s.href==='https://example.org'));
const before=state.doc;let refPos;state.doc.descendants((node,pos)=>{if(node.type.name==='reference')refPos=pos;});
apply(state.tr.delete(refPos,refPos+1));assert(state.doc.eq(before),'Footnote reference deletion rejected');
apply(state.tr.setSelection(TextSelection.create(state.doc,1,state.doc.child(0).nodeSize-1)));toggleMark(model.schema.marks.bold)(state,apply);
state.doc.descendants(node=>{if(node.type.name==='reference')assert.equal(node.marks.length,0,'Selection formatting excludes locked reference markers');});
const beforeImageDelete=state.doc;
let imagePos;state.doc.descendants((node,pos)=>{if(node.type.name==='image')imagePos=pos;});apply(state.tr.delete(imagePos,imagePos+1));assert(state.doc.eq(beforeImageDelete),'Image deletion rejected');
apply(state.tr.setNodeMarkup(0,undefined,{...state.doc.child(0).attrs,rtl:true,alignment:'right'}));
edited=model.decode(state.doc);assert.equal(edited.blocks[0].rtl,true);assert.equal(edited.blocks[0].alignment,'right');assert.equal(edited.blocks[0].indent,18);
assert.deepEqual(edited.blocks[0].tabStops,source.blocks[0].tabStops);
{
 const model=officialPreviewModel(source);let state=EditorState.create({doc:model.doc,plugins:[model.protection,history()]});
 const apply=tr=>{state=state.applyTransaction(tr).state;};
 const picture={kind:'image',paragraph:1,imageId:'new-picture',storagePath:'sha256/added.png',width:100,height:80,displayWidth:90,alignment:'right',alt:'Added picture'};
 apply(state.tr.insert(0,model.schema.nodes.image.create({key:'added-test',picture,uri:'data:image/png;base64,aGVsbG8='})));
 assert.equal(model.decode(state.doc).blocks.length,source.blocks.length+1);
 assert.deepEqual(model.decode(state.doc).blocks[0],picture);
 assert(!model.decode(state.doc).blocks[0].uri,'Temporary preview URI is not persisted');
 undo(state,apply);assert.deepEqual(model.decode(state.doc),source);
 redo(state,apply);assert.equal(model.decode(state.doc).blocks[0].imageId,'new-picture');
 let pos;state.doc.descendants((node,offset)=>{if(node.attrs.key==='body-1')pos=offset;});
 const original=state.doc.nodeAt(pos),replacement={...source.blocks[1],storagePath:'sha256/replaced.png',imageId:'original-picture',displayWidth:120,alignment:'left'};
 apply(state.tr.setNodeMarkup(pos,undefined,{...original.attrs,picture:replacement}));
 assert.deepEqual(model.decode(state.doc).blocks.at(-1),replacement);
 assert.deepEqual(model.decode(state.doc).footnotes,source.footnotes);
}
for(const blocks of [
 [{kind:'paragraph',paragraph:1,spans:[]}],
 [{kind:'paragraph',paragraph:1,spans:[{text:'Text'},{text:'1',footnote:1}]}]
]){
 const fixture={version:1,blocks,footnotes:[{id:1,blocks:[{kind:'paragraph',paragraph:1,spans:[{text:'Source'}]}]}]};
 const m=officialPreviewModel(fixture);let s=EditorState.create({doc:m.doc,plugins:[m.protection]});
 const pos=s.doc.child(0).nodeSize-1;
 s=s.applyTransaction(s.tr.setSelection(TextSelection.create(s.doc,pos)).insertText('New words')).state;
 assert(m.decode(s.doc).blocks[0].spans.some(span=>span.text.includes('New words')),'Typing in an empty paragraph/after a reference');
}
console.log('PASS: '+docs.length+' lossless real-document round trips, selection formatting, cross-run editing, immutable links/colors/images/references and paragraph direction.');
