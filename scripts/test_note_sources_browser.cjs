const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { bundle } = require('./bm_archive_review_browser_bundle.cjs');
const { chromium } = require('../tmp/webkit-tests/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const image = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(root, 'tmp/shiur-import-preview/challah-part1/assets/source-07.jpg')).toString('base64');
const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {Modal,View,Text,ScrollView} from 'react-native';import {NoteSourceReferences} from '../src/shared/NoteSourceReferences';
const note={id:'n',chunkCode:'HC1-B4',chunkTitle:'Notes',sourceType:'notes',workbookTitle:'Hafrashas Challah Part 1',language:'en'};
const sources=[7,10].map(n=>({id:'s'+n,chunkCode:'HC1-S'+n,chunkTitle:'Source '+n,sourceType:'source',programId:'winter-5787',language:'he',contentDocument:{version:1,blocks:[{kind:'image',paragraph:1,uri:${JSON.stringify(image)},alt:'Actual Source Sheet',width:1000,height:1400}],footnotes:[]}}));
createRoot(document.getElementById('app')).render(<Modal visible transparent><View style={{flex:1,padding:16,backgroundColor:'#eef2f8'}}><Text>Notes section preview</Text><ScrollView testID="notes-scroll" style={{flex:1}}><View style={{height:1200}}><Text>Original Notes remain open</Text></View><NoteSourceReferences note={note} sources={sources}/><NoteSourceReferences note={{...note,id:'empty'}} sources={[]}/></ScrollView></View></Modal>);`;
const js = bundle({entry, overrides:[['react-native-safe-area-context','exports.useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});'],[path.join(root,'src/shared/documentAssets.ts'),'exports.resolveDocumentAssets=async docs=>docs;']]});
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{for(const width of [1280,390]){
  const page=await browser.newPage({viewport:{width,height:850},isMobile:width<500,hasTouch:width<500});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>');await page.addScriptTag({content:js});
  const scroll=page.getByTestId('notes-scroll');await scroll.evaluate(e=>e.scrollTop=e.scrollHeight);
  const button=page.getByRole('button').filter({hasText:'View Source S7'});await button.waitFor();
  assert.equal(await page.getByText('Referenced Source Sheets',{exact:true}).count(),1);
  const before=await scroll.evaluate(e=>e.scrollTop);await button.click();
  const back=page.getByRole('button',{name:'Back to Notes',exact:true});await back.waitFor();
  await page.waitForFunction(()=>[...document.images].some(i=>i.complete&&i.naturalWidth>0));
  assert.equal(await page.getByText('Original Notes remain open',{exact:true}).count(),1);
  const box=await back.boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);
  await back.click();await back.waitFor({state:'detached'});assert.equal(await scroll.evaluate(e=>e.scrollTop),before);
  await button.click();await back.waitFor();await page.waitForTimeout(400);await page.keyboard.press('Escape');await back.waitFor({state:'detached'});
  assert.equal(await scroll.evaluate(e=>e.scrollTop),before);assert.deepEqual(errors,[]);
  await page.screenshot({path:path.join(root,'tmp/note-sources-'+width+'.png')});await page.close();
 }console.log('PASS desktop and mobile: source image loads, descriptive buttons, no empty footer, nested source closes/back/Escape preserve Notes and reading position.');}
 finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
