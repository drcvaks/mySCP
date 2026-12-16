const path=require('node:path'),assert=require('node:assert/strict');
const {bundle}=require('./bm_archive_review_browser_bundle.cjs');
const {chromium}=require('../tmp/webkit-tests/node_modules/playwright');
const root=path.resolve(__dirname,'..');
const chunks=[{id:'l11',code:'HC2-L11',title:'Commercial bakery and ordered dough',source_type:'notes'},{id:'l6',code:'HC2-L6',title:'Practical rulings and bracha disagreements',source_type:'notes'},{id:'l1',code:'HC2-L1',title:'Splitting dough: Mishnah, Meiri and S A',source_type:'notes'},...[90,79,78,80,81,82,87,88,89].map(n=>({id:'s'+n,code:'HC2-S'+n,title:'Splitting the Dough',source_type:'source'})),{id:'q12',code:'HC2-Q12',title:'Question 12',source_type:'qa'},{id:'q10',code:'HC2-Q10',title:'Question 10',source_type:'qa'}];
chunks.find(c=>c.id==='q10').title='Who separates challah when baking for another family?';
chunks.find(c=>c.id==='q12').title='Are you required to separate challah when you freeze half the batch of dough for next week?';
const js=bundle({entry:`import React from 'react';import {createRoot} from 'react-dom/client';import {View,Text} from 'react-native';import {Card} from '../src/shared/components';import {BmDiscussionMaterials} from '../src/shared/BmDiscussionMaterials';
createRoot(document.getElementById('app')).render(<View style={{padding:16}}><Card><Text style={{fontSize:18,fontWeight:'700'}}>When a bakery sells dough or bread by preorder, who separates challah?</Text><Text>Commercial bakery, future division and leftovers.</Text><BmDiscussionMaterials chunks={${JSON.stringify(chunks)}} onOpen={chunk=>window.opened.push(chunk.id)}/></Card><BmDiscussionMaterials chunks={[]} onOpen={()=>{}}/></View>);`});
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{for(const width of [1280,390,320]){
const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#f6f8fc}</style><div id="app"></div>');await page.evaluate(()=>window.opened=[]);await page.addScriptTag({content:js});
const sourceButton=page.getByRole('button',{name:'View Source Sheet 78',exact:true});await sourceButton.waitFor();
assert.equal(await sourceButton.innerText(),'78','Source button shows only the number');
assert.equal(await page.getByText('Splitting the Dough',{exact:true}).count(),0);
const labels=await page.getByRole('button').allTextContents();assert(labels.indexOf('L1 · Splitting dough: Mishnah, Meiri and S A')<labels.indexOf('L11 · Commercial bakery and ordered dough'));assert(labels.indexOf('78')<labels.indexOf('90'));
const question=page.getByRole('button',{name:'View Question Q10 - Who separates challah when baking for another family?',exact:true});assert((await question.innerText()).includes('Who separates challah'));
await sourceButton.click();await page.getByRole('button',{name:'View Notes L6 - Practical rulings and bracha disagreements',exact:true}).click();await question.click();assert.deepEqual(await page.evaluate(()=>window.opened),['s78','l6','q10']);
await page.getByRole('button',{name:'Collapse Source Sheets',exact:true}).click();assert.equal(await sourceButton.count(),0);await page.getByRole('button',{name:'Expand Source Sheets',exact:true}).click();assert.equal(await sourceButton.count(),1);
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));for(const button of await page.getByRole('button').all()){const b=await button.boundingBox();assert(b.width>0&&b.x>=0&&b.x+b.width<=width+1);}
assert.deepEqual(errors,[]);await page.screenshot({path:path.join(root,'tmp/bm-materials-'+width+'.png'),fullPage:true});await page.close();
}console.log('PASS number-only Sources, preserved Notes/Q&A descriptions, desktop/mobile layouts, natural order, collapse/expand and unchanged preview callbacks.');}finally{await browser.close();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
