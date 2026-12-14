// Actual editor + RN Web + actual rich-document renderer, with offline RPC/asset fixtures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('../tmp/webkit-tests/node_modules/playwright');
const {bundle}=require('./bm_archive_review_browser_bundle.cjs');
const root=path.resolve(__dirname,'..'),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const pkg=read('tmp/shiur-import-preview/challah-part2/import/payload.json');
const note=pkg.chunks.find(c=>c.source_type==='notes'&&c.content_document.footnotes.length&&c.content_document.blocks.some(b=>b.kind==='image'));
const he=read('tmp/shiur-import-preview/challah-hebrew-part1/import/payload.json').find(c=>c.source_type==='qa');
const entry={id:'note-id',code:note.chunk_code,title:note.chunk_title,section:note.section_key,section_title:note.section_title,workbook:note.workbook_title,program_id:'winter-5787',source_type:'notes',has_hebrew:false};
const qentry={...entry,id:'qa-id',code:he.chunk_code,title:'Official question',source_type:'qa',has_hebrew:true};
const assetMap=Object.fromEntries(pkg.assets.map(a=>[a.storagePath,'data:'+a.contentType+';base64,'+(a.base64||fs.readFileSync(path.join('tmp/shiur-import-preview/challah-part2/import',a.file)).toString('base64'))]));
const script=bundle({
 entry:`import React from 'react';import {createRoot} from 'react-dom/client';import {OfficialMaterialEditor} from '../src/shared/OfficialMaterialEditor';createRoot(document.getElementById('app')).render(<OfficialMaterialEditor/>);`,
 overrides:[
  ['@react-navigation/native',`exports.useNavigation=()=>({dispatch:()=>{}});exports.usePreventRemove=()=>{};`],
  ['@expo/vector-icons',`const R=require('react');const Icon=({name})=>R.createElement('span',{'aria-hidden':true},name==='checkbox'?'☑':name==='square-outline'?'☐':'•');exports.Ionicons=Icon;exports.MaterialCommunityIcons=Icon;`],
  [path.join(root,'src/state/AuthState.tsx'),`exports.useAuthState=()=>({profile:{role:window.__role||'global_admin'}});`],
  [path.join(root,'src/lib/supabase.ts'),`exports.supabase={rpc:(_,args)=>window.__editorRpc(args)};`],
  [path.join(root,'src/shared/documentAssets.ts'),`exports.resolveDocumentAssets=async docs=>docs.map(doc=>({...doc,blocks:doc.blocks.map(b=>b.kind==='image'?{...b,uri:window.__assetMap[b.storagePath]}:b)}));`]
 ]
});
async function main(){
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:1000}}),errors=[],writes=[],history=[];
  const current={
   'note-id/en':{id:entry.id,code:entry.code,language:'en',token:'v0',state:{title:note.chunk_title,summary:note.chunk_summary||'',document:structuredClone(note.content_document)}},
   'qa-id/en':{id:qentry.id,code:qentry.code,language:'en',token:'q0',state:{title:'Official question',summary:'English summary',document:{version:1,blocks:[{kind:'question',paragraph:1,spans:[{text:'English question'}]}],footnotes:[]}}},
   'qa-id/he':{id:qentry.id,code:qentry.code,language:'he',token:'h0',state:{title:he.chunk_title,summary:he.chunk_summary||'',document:structuredClone(he.content_document)}}
  };
  await page.exposeFunction('__editorRpc',async args=>{
   const {action,target_id,selected_language,payload}=args,key=target_id+'/'+selected_language;
   let data;
   if(action==='list')data=[entry,qentry];
   else if(action==='get')data=current[key];
   else if(action==='save'){
    assert.equal(payload.token,current[key].token);assert(payload.acknowledged&&payload.reason.trim());
    history.push({id:'revision-'+history.length,edited_at:'2026-12-13T18:00:00Z',reason:payload.reason,before:structuredClone(current[key].state)});
    current[key].state=payload.state;current[key].token='v'+history.length;writes.push(structuredClone(args));data=current[key];
   }else if(action==='history')data=history;
   else if(action==='revision')data=history.find(r=>r.id===payload.revision_id).before;
   else throw new Error('Unexpected action '+action);
   return {data:structuredClone(data),error:null};
  });
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.route('**/*',r=>r.abort());
  await page.setContent('<html><head></head><body style="margin:0;padding:14px;background:#f4f6fb"><main id="app" style="max-width:1250px;margin:auto"></main></body></html>');
  await page.evaluate(map=>window.__assetMap=map,assetMap);await page.addScriptTag({content:script});
  await page.getByRole('button',{name:entry.code.split('-')[1]+' - '+entry.title,exact:true}).click();
  const save=page.getByRole('button',{name:'Save Corrections',exact:true});assert(await save.isDisabled());
  const initial=structuredClone(current['note-id/en'].state);
  const index=note.content_document.blocks.findIndex(b=>b.spans?.some(s=>s.footnote===undefined&&s.text.trim()));
  await page.getByRole('button',{name:'Paragraph '+(index+1),exact:true}).click();
  const spanIndex=note.content_document.blocks[index].spans.findIndex(s=>s.footnote===undefined&&s.text.trim());
  const text=page.getByRole('textbox',{name:`Paragraph ${index+1}, text ${spanIndex+1}`,exact:true});
  await text.fill('Corrected wording with Hebrew חלה');
  await page.getByRole('button',{name:'Underline text '+(spanIndex+1),exact:true}).click();
  await page.getByRole('textbox',{name:'Chunk title',exact:true}).fill('Corrected title');
  if(width<1050)await page.getByRole('button',{name:'Preview',exact:true}).click();
  await page.locator('.rich-document').waitFor();
  assert((await page.locator('.rich-document').innerText()).includes('Corrected wording with Hebrew'));
  assert(await page.locator('.rich-document u').count());
  await page.locator('.rich-document img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
  assert(await page.locator('.rich-document img').count());
  assert((await page.locator('.rich-document').innerText()).includes('Source Notes'));
  assert(await save.isDisabled());
  await page.getByRole('textbox',{name:'Reason for correction',exact:true}).fill('Fix spelling');assert(await save.isDisabled());
  await page.getByRole('checkbox',{name:'I understand existing published packets will also change',exact:true}).click();assert(await save.isEnabled());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Editor overflow at '+width);
  fs.mkdirSync('tmp/official-material-editor-qa',{recursive:true});
  await page.screenshot({path:path.resolve('tmp/official-material-editor-qa/editor-'+width+'.png'),fullPage:true});
  await save.click();await page.getByText('Corrections saved. Existing links and the other language are unchanged.',{exact:true}).waitFor();
  assert.equal(writes.length,1);assert.equal(current['note-id/en'].state.title,'Corrected title');
  assert.deepEqual(current['note-id/en'].state.document.blocks.filter(b=>b.kind==='image'),initial.document.blocks.filter(b=>b.kind==='image'));
  assert.deepEqual(current['note-id/en'].state.document.footnotes,initial.document.footnotes);
  await page.getByRole('button',{name:'Revision History',exact:true}).click();
  await page.getByRole('button',{name:'Review Previous Version',exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),initial.title);
  assert(await save.isDisabled(),'Restoring must need explicit approval');
  await page.getByRole('button',{name:'Discard Changes',exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),'Corrected title');
  await page.getByRole('radio',{name:'Q&A',exact:true}).click();
  await page.getByRole('radio',{name:'Hebrew',exact:true}).click();
  await page.getByRole('button',{name:qentry.code.split('-')[1]+' - '+qentry.title,exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),he.chunk_title);
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).evaluate(e=>getComputedStyle(e).textAlign),'right');
  await page.getByRole('button',{name:'Paragraph 1',exact:true}).click();
  assert(await page.getByRole('switch',{name:'Paragraph right to left',exact:true}).isChecked());
  if(width<1050 && !(await page.locator('.rich-document').count()))await page.getByRole('button',{name:'Preview',exact:true}).click();
  await page.locator('.rich-document[lang="he"][dir="rtl"]').waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Hebrew editor overflow');
  assert.equal(writes.length,1,'No save merely from selecting language or reviewing history');
  assert.deepEqual(errors,[]);await page.close();
  console.log('PASS '+width+'px: real editor, formatted preview/images/footnotes, guarded save, revision review, language isolation, Hebrew RTL and no overflow.');
 }
 const page=await browser.newPage();let calls=0;
 await page.exposeFunction('__editorRpc',()=>{calls++;return {data:[],error:null};});
 await page.setContent('<div id="app"></div>');await page.evaluate(()=>window.__role='participant');await page.addScriptTag({content:script});
 assert.equal(await page.getByRole('textbox').count(),0);assert.equal(calls,0);await page.close();
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
