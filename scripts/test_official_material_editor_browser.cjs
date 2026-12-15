// Actual editor + RN Web + actual rich-document renderer, with offline RPC/asset fixtures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require('../tmp/webkit-tests/node_modules/playwright');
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
  [path.join(root,'src/lib/supabase.ts'),`exports.supabase={rpc:(rpc,args)=>window.__editorRpc({...args,rpc}),storage:{from:()=>({
   download:async path=>window.__assetMap[path]?{data:await (await fetch(window.__assetMap[path])).blob(),error:null}:{data:null,error:{message:'Not found'}},
   upload:async(path,bytes,options)=>{if(window.__assetMap[path])return {error:{message:'Already exists'}};const blob=new Blob([bytes],{type:options.contentType});
    const uri=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob)});
    window.__assetMap[path]=uri;(window.__uploadedPaths??=[]).push(path);return {data:{path},error:null};}
  })}};`],
  [path.join(root,'src/shared/documentAssets.ts'),`exports.resolveDocumentAssets=async docs=>docs.map(doc=>({...doc,blocks:doc.blocks.map(b=>b.kind==='image'?{...b,uri:window.__assetMap[b.storagePath]}:b)}));`]
 ]
});
async function selectText(page,key,needle){
 await page.locator(`[data-editor-block="${key}"] [data-editor-text]`).evaluate((root,needle)=>{
  root.closest('[contenteditable=true]').focus();
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];let node;
  while(node=walker.nextNode())nodes.push(node);
  const text=nodes.map(n=>n.textContent).join(''),start=text.indexOf(needle);
  if(start<0)throw new Error('Selection text missing: '+needle);
  let offset=0,from,to;
  for(const n of nodes){const end=offset+n.textContent.length;
   if(!from && start<end)from=[n,start-offset];
   if(!to && start+needle.length<=end)to=[n,start+needle.length-offset];offset=end;
  }
  const range=document.createRange();range.setStart(...from);range.setEnd(...to);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));
 },needle);
 await page.waitForTimeout(80);
}
async function main(){
 const safari=process.argv.includes('--webkit');
 const pictures=process.argv.includes('--images');
 const browser=await (safari?webkit.launch({headless:true}):chromium.launch({channel:'msedge',headless:true}));
 try{for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:1000},isMobile:width<600,hasTouch:width<600}),errors=[],writes=[],history=[],assets=new Map();
  let assetCalls=0;
  const tool=async name=>width<600?page.getByRole('button',{name,exact:true}).tap():page.getByRole('button',{name,exact:true}).click();
  const current={
   'note-id/en':{id:entry.id,code:entry.code,language:'en',token:'v0',state:{title:note.chunk_title,summary:note.chunk_summary||'',document:structuredClone(note.content_document)}},
   'qa-id/en':{id:qentry.id,code:qentry.code,language:'en',token:'q0',state:{title:'Official question',summary:'English summary',document:{version:1,blocks:[{kind:'question',paragraph:1,spans:[{text:'English question'}]}],footnotes:[]}}},
   'qa-id/he':{id:qentry.id,code:qentry.code,language:'he',token:'h0',state:{title:he.chunk_title,summary:he.chunk_summary||'',document:structuredClone(he.content_document)}}
  };
  await page.exposeFunction('__editorRpc',async args=>{
   const {action,target_id,selected_language,payload}=args,key=target_id+'/'+selected_language;
   if(args.rpc==='official_material_image'){
    assetCalls++;
    if(action==='prepare'){const bytes=Buffer.from(payload.base64,'base64');const sha=require('node:crypto').createHash('sha256').update(bytes).digest('hex');assert(payload.storagePath.includes(sha));assets.set(payload.storagePath,payload);}
    else assert(assets.has(payload.storagePath));
    return {data:{storagePath:payload.storagePath,ready:action==='finish'},error:null};
   }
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
  page.on('pageerror',e=>{errors.push(e.message);console.error('Editor page:',e.message);});page.on('dialog',d=>d.accept());
  await page.route('**/*',r=>r.abort());
  await page.route('https://editor.test/**',r=>r.fulfill({contentType:'text/html',body:'<html></html>'}));
  await page.goto('https://editor.test/');
  await page.setContent('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:14px;background:#f4f6fb"><main id="app" style="max-width:1250px;margin:auto"></main></body></html>');
  await page.evaluate(map=>window.__assetMap=map,assetMap);await page.addScriptTag({content:script});
  const section=page.getByRole('button',{name:'Section '+entry.section+' - '+entry.section_title,exact:true});
  await section.waitFor();assert.equal(await section.getAttribute('aria-expanded'),'false');
  const find=page.getByRole('textbox',{name:'Find a chunk or section',exact:true});
  await find.fill('no-such-material');await page.getByText('No matching material.',{exact:true}).waitFor();
  await find.fill('Cloth');await page.getByRole('button',{name:entry.code.split('-')[1]+' - '+entry.title,exact:true}).waitFor();
  assert.equal(await section.getAttribute('aria-expanded'),'true','Search automatically reveals matches');
  await find.fill('');await section.click();assert.equal(await section.getAttribute('aria-expanded'),'false');
  await section.click();
  await page.getByRole('button',{name:entry.code.split('-')[1]+' - '+entry.title,exact:true}).click();
  const save=page.getByRole('button',{name:'Save Corrections',exact:true});assert(await save.isDisabled());
  const initial=structuredClone(current['note-id/en'].state);
  const index=note.content_document.blocks.findIndex(b=>b.spans?.some(s=>s.footnote===undefined&&s.text.trim()));
  const spanIndex=note.content_document.blocks[index].spans.findIndex(s=>s.footnote===undefined&&s.text.trim());
  await selectText(page,'body-'+index,note.content_document.blocks[index].spans[spanIndex].text.trim().slice(0,3));
  await page.keyboard.insertText('Corrected');
  await selectText(page,'body-'+index,'Corrected');
  await page.getByRole('button',{name:'Underline',exact:true}).click({timeout:5000}).catch(async e=>{
    fs.mkdirSync('tmp/official-material-editor-qa',{recursive:true});await page.screenshot({path:path.resolve('tmp/official-material-editor-qa/inline-debug.png'),fullPage:true});
    console.error('Selection/debug',await page.evaluate(()=>({selection:window.getSelection().toString(),toolbar:document.querySelector('[aria-label="Underline"]').getBoundingClientRect().toJSON()})));throw e;
  });
  await tool('Bold');
  await tool('Italic');
  assert.equal(await page.evaluate(()=>window.getSelection().toString()),'Corrected','Toolbar preserves selection');
  await page.keyboard.press('ArrowRight');await page.keyboard.insertText(' wording with Hebrew חלה');
  assert(await page.getByRole('textbox',{name:'Official material text',exact:true}).evaluate(el=>el===document.activeElement),'Typing keeps editor/caret active');
  const beforeUndo=await page.locator('.ProseMirror').innerHTML();
  await tool('Undo');assert.notEqual(await page.locator('.ProseMirror').innerHTML(),beforeUndo);
  await tool('Redo');assert.equal(await page.locator('.ProseMirror').innerHTML(),beforeUndo);
  await page.getByRole('textbox',{name:'Chunk title',exact:true}).fill('Corrected title');
  await section.click();assert.equal(await section.getAttribute('aria-expanded'),'false');
  await section.click();assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),'Corrected title','Folder browsing preserves unsaved edits');
  assert.equal(await page.getByRole('button',{name:entry.code.split('-')[1]+' - '+entry.title,exact:true}).getAttribute('aria-current'),'true');
  await page.locator('.ProseMirror').waitFor();
  assert((await page.locator('.ProseMirror').innerText()).includes('Corrected wording with Hebrew'));
  assert(await page.locator('.ProseMirror u').count());assert(await page.locator('.ProseMirror strong').count());assert(await page.locator('.ProseMirror em').count());
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-editor-image] img')].every(image=>image.getAttribute('src')&&image.complete&&image.naturalWidth>0),null,{timeout:5000}).catch(async e=>{
    console.error('Image debug',await page.locator('[data-editor-image] img').evaluateAll(images=>images.map(i=>({src:i.getAttribute('src')?.slice(0,90),complete:i.complete,width:i.naturalWidth}))));
    console.error('Editor notice',await page.locator('.official-editor-notice').allTextContents());throw e;
  });
  await page.locator('[data-editor-image] img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
  assert(await page.locator('[data-editor-image] img').count());
  assert((await page.locator('.ProseMirror').innerText()).includes('Source Notes'));
  await selectText(page,'body-'+index,'Corrected');
  await tool('Right to left');
  assert.equal(await page.locator(`[data-editor-block="body-${index}"]`).getAttribute('data-rtl'),'true');
  await tool('Left to right');
  await tool('Align center');
  assert.equal(await page.locator(`[data-editor-block="body-${index}"]`).getAttribute('data-alignment'),'center');
  await tool('Align left');
  const sourceNote=note.content_document.footnotes[0],sourceNeedle=sourceNote.blocks[0].spans.find(s=>s.footnote===undefined&&s.text.trim()).text.trim().slice(0,3);
  await selectText(page,'note-0-0',sourceNeedle);await page.keyboard.insertText('Corrected source note');
  assert((await page.locator('[data-editor-block="note-0-0"]').innerText()).includes('Corrected source note'));
  assert(await save.isDisabled());
  await page.getByRole('textbox',{name:'Reason for correction',exact:true}).fill('Fix spelling');assert(await save.isDisabled());
  await page.getByRole('checkbox',{name:'I understand existing published packets will also change',exact:true}).click();assert(await save.isEnabled());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Editor overflow at '+width);
  fs.mkdirSync('tmp/official-material-editor-qa',{recursive:true});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:path.resolve('tmp/official-material-editor-qa/inline-editor-'+(safari?'webkit-':'')+width+'.png'),fullPage:true});
  await save.click();await page.getByText('Corrections saved. Existing links and the other language are unchanged.',{exact:true}).waitFor();
  assert.equal(writes.length,1);assert.equal(current['note-id/en'].state.title,'Corrected title');
  assert.deepEqual(current['note-id/en'].state.document.blocks.filter(b=>b.kind==='image'),initial.document.blocks.filter(b=>b.kind==='image'));
  assert.deepEqual(current['note-id/en'].state.document.footnotes.map(n=>n.id),initial.document.footnotes.map(n=>n.id));
  assert(current['note-id/en'].state.document.footnotes[0].blocks[0].spans.some(s=>s.text.includes('Corrected source note')));
  assert.equal((JSON.stringify(current['note-id/en'].state.document).match(/[\u2067\u2069]/g)||[]).length,(JSON.stringify(initial.document).match(/[\u2067\u2069]/g)||[]).length,'Display-only Hebrew isolation must not enter stored text');
  await page.getByRole('button',{name:'Revision History',exact:true}).click();
  await page.getByRole('button',{name:'Review Previous Version',exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),initial.title);
  assert(await save.isDisabled(),'Restoring must need explicit approval');
  await page.getByRole('button',{name:'Discard Changes',exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),'Corrected title');
  if(pictures){
   const png=pkg.assets.find(a=>a.contentType==='image/png'),file={name:'diagram.png',mimeType:'image/png',buffer:Buffer.from(png.base64||fs.readFileSync(path.join('tmp/shiur-import-preview/challah-part2/import',png.file)).toString('base64'),'base64')};
   await selectText(page,'body-'+index,'Corrected');await tool('Add Picture');
   const dialog=page.getByRole('dialog',{name:'Add Picture',exact:true});await dialog.waitFor();
   await dialog.getByLabel('Picture file',{exact:true}).setInputFiles({name:'bad.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg/>')});
   await dialog.getByRole('alert').waitFor();assert.equal(assetCalls,0,'Invalid image never reaches storage');
   await dialog.getByLabel('Picture file',{exact:true}).setInputFiles(file);
   await dialog.getByLabel('Picture description',{exact:true}).fill('New diagram');
   await dialog.getByLabel('Picture width (pixels)',{exact:true}).fill('200');
   await dialog.getByLabel('Picture alignment',{exact:true}).selectOption('right');
   fs.mkdirSync('tmp/official-material-editor-qa',{recursive:true});
   await page.screenshot({path:path.resolve('tmp/official-material-editor-qa/picture-dialog-'+width+'.png')});
   assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Picture dialog fits viewport');
   await dialog.getByRole('button',{name:'Apply Picture',exact:true}).click();await dialog.waitFor({state:'hidden'});
   assert.equal(await page.locator('[data-editor-image]').count(),2);assert.equal(writes.length,1,'Uploading does not publish');
   assert.equal(await page.evaluate(()=>window.__uploadedPaths.length),1);
   await tool('Undo');assert.equal(await page.locator('[data-editor-image]').count(),1);
   await tool('Redo');assert.equal(await page.locator('[data-editor-image]').count(),2);
   await tool('Edit Picture');const edit=page.getByRole('dialog',{name:'Edit Picture',exact:true});
   await edit.getByLabel('Picture width (pixels)',{exact:true}).fill('160');await edit.getByLabel('Picture alignment',{exact:true}).selectOption('left');
   await edit.getByRole('button',{name:'Apply Picture',exact:true}).click();await edit.waitFor({state:'hidden'});
   assert.equal(await page.locator('[data-editor-image^="added-"] img').evaluate(i=>getComputedStyle(i).maxWidth),'160px');
   const originalKey='body-'+note.content_document.blocks.findIndex(b=>b.kind==='image');
   await page.locator(`[data-editor-image="${originalKey}"] img`).click();await tool('Edit Picture');
   await edit.getByLabel('Picture file',{exact:true}).setInputFiles(file);
   await edit.getByLabel('Picture description',{exact:true}).fill('Replacement diagram');
   await edit.getByRole('button',{name:'Apply Picture',exact:true}).click();await edit.waitFor({state:'hidden'});
   assert.equal(await page.evaluate(()=>window.__uploadedPaths.length),1,'Repeated image reuses the immutable file');
   assert(await save.isDisabled());await page.getByRole('textbox',{name:'Reason for correction',exact:true}).fill('Add and replace diagram');
   await page.getByRole('checkbox',{name:'I understand existing published packets will also change',exact:true}).click();await save.click();
   await page.getByText('Corrections saved. Existing links and the other language are unchanged.',{exact:true}).waitFor();
   const savedImages=current['note-id/en'].state.document.blocks.filter(b=>b.kind==='image');assert.equal(savedImages.length,2);
   assert.equal(savedImages[0].storagePath,savedImages[1].storagePath);assert(savedImages.every(b=>!b.uri&&b.imageId));
   await page.getByRole('button',{name:'Revision History',exact:true}).click();await page.getByRole('button',{name:'Review Previous Version',exact:true}).last().click();
   assert.equal(await page.locator('[data-editor-image]').count(),1,'Earlier picture restored for review');assert(await save.isDisabled());
   await page.getByRole('checkbox',{name:'I understand existing published packets will also change',exact:true}).click();await save.click();
   await page.getByText('Corrections saved. Existing links and the other language are unchanged.',{exact:true}).waitFor();
   assert.deepEqual(current['note-id/en'].state.document.blocks.filter(b=>b.kind==='image'),initial.document.blocks.filter(b=>b.kind==='image'));
   assert.equal(await page.evaluate(()=>window.__uploadedPaths.length),1,'Restoring history never deletes stored pictures');
   await tool('Add Picture');await page.getByRole('dialog',{name:'Add Picture',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();
  }
  await page.getByRole('radio',{name:'Q&A',exact:true}).click();
  await page.getByRole('radio',{name:'Hebrew',exact:true}).click();
  await page.getByRole('button',{name:'Section '+qentry.section+' - '+qentry.section_title,exact:true}).click();
  await page.getByRole('button',{name:qentry.code.split('-')[1]+' - '+qentry.title,exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).inputValue(),he.chunk_title);
  assert.equal(await page.getByRole('textbox',{name:'Chunk title',exact:true}).evaluate(e=>getComputedStyle(e).textAlign),'right');
  await page.locator('.ProseMirror[lang="he"][dir="rtl"]').waitFor();
  assert.equal(await page.locator('[data-editor-block="body-0"]').getAttribute('data-rtl'),'true');
  const hebrewNeedle=he.content_document.blocks[0].spans.find(s=>s.text.trim()).text.trim().slice(0,3);
  await selectText(page,'body-0',hebrewNeedle);await page.keyboard.insertText('תיקון');
  await selectText(page,'body-0','תיקון');await tool('Bold');
  assert((await page.locator('.ProseMirror').innerText()).includes('תיקון'));
  assert.equal(await page.locator('.ProseMirror strong').first().textContent(),'תיקון');
  await page.screenshot({path:path.resolve('tmp/official-material-editor-qa/hebrew-inline-editor-'+width+'.png'),fullPage:true});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Hebrew editor overflow');
  assert.equal(writes.length,pictures?3:1,'No save merely from selecting language or reviewing history');
  assert.deepEqual(errors,[]);await page.close();
  console.log('PASS '+width+'px: direct typing, selected-word B/I/U, selection/caret persistence, undo/redo, direction/alignment, images/footnotes, guarded save, history restore, Hebrew editing and no overflow.');
 }
 const page=await browser.newPage();let calls=0;
 await page.exposeFunction('__editorRpc',()=>{calls++;return {data:[],error:null};});
 await page.setContent('<div id="app"></div>');await page.evaluate(()=>window.__role='participant');await page.addScriptTag({content:script});
 assert.equal(await page.getByRole('textbox').count(),0);assert.equal(calls,0);await page.close();
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
