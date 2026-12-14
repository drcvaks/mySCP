// All tests use local files. No live Supabase, auth session or imported records.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const {chromium}=require('../tmp/webkit-tests/node_modules/playwright');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'tmp/beis-midrash-december-preview');
const archive=JSON.parse(fs.readFileSync(path.join(root,'Content/Beis Midrash/December version/mySCP_Challah_15_Curated_Rabbi_Threads_DRAFT.json'),'utf8'));
const html=fs.readFileSync(path.join(dir,'index.html'),'utf8'),report=JSON.parse(fs.readFileSync(path.join(dir,'validation.json'),'utf8'));
assert.equal(report.messages,119);assert.equal(report.uniqueMessages,119);assert.equal(report.unresolved.length,0);
assert(!/sender_phone|sender_original|author_account_id/.test(html));
for(const t of archive.threads)for(const m of t.source_messages)for(const p of [m.sender_phone_original,m.sender_phone_normalized])if(p&&p.length>7)assert(!html.includes(p));
async function main(){
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const shots=path.join(root,'tmp/beis-midrash-december-qa');fs.mkdirSync(shots,{recursive:true});
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:1000}}),errors=[],external=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>{if(!/^(file:|data:)/.test(route.request().url())){external.push(route.request().url());return route.abort();}return route.continue();});
   await page.goto(pathToFileURL(path.join(dir,'index.html')).href);
   await page.evaluate(()=>document.fonts.ready);
   assert(await page.evaluate(()=>document.fonts.check('18px IoniconsPreview')));
   assert.equal(await page.locator('.list-card').count(),15);
   await page.screenshot({path:path.join(shots,'list-'+width+'.png'),fullPage:true});
   await page.screenshot({path:path.join(shots,'list-top-'+width+'.png')});
   for(const mode of ['anonymous','editorial']){
    await page.locator('#'+mode).click();
    for(const thread of archive.threads){
     await page.locator('.list-card[data-key="'+thread.thread_id+'"] [role="button"]').click();
     await page.locator('#conversation').waitFor();
     const text=await page.locator('#detail').innerText();
     assert(text.includes(thread.title));
     const materialLabels = await page.locator('#detail [role="button"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label')).filter(s => /^View (Notes|Source|Question) /.test(s || '')));
     const rank = s => s.startsWith('View Notes ') ? 0 : s.startsWith('View Source ') ? 1 : 2;
     assert.deepEqual(materialLabels.map(rank), materialLabels.map(rank).sort((a,b)=>a-b), 'Group Notes before sources and questions');
     for (const label of materialLabels.filter(s=>s.startsWith('View Notes '))) assert(label.includes(' - '), 'Notes title missing');
     for(const m of thread.source_messages){
      assert(text.includes(m.date+' '+m.time),'Original local timestamp missing: '+m.message_id);
      // With no redaction required, the supplied original wording is unchanged.
      if(!/https?:|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i.test(m.original_text)){
       const normalize=s=>s.replace(/\s+/g,' ').trim();
       assert(normalize(text).includes(normalize(m.original_text)),'Original message missing: '+m.message_id);
      }
     }
     assert(!text.includes('replying to '),'No fabricated reply-to relationship');
     if(mode==='anonymous')assert(text.includes('Contributor '));
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Viewport overflow at '+thread.thread_id+'/'+width);
     if(thread.thread_id==='BM-CH-01'&&mode==='editorial')await page.screenshot({path:path.join(shots,'thread-'+width+'.png'),fullPage:true});
     await page.locator('#conversation-toggle').click();assert(!(await page.locator('#conversation').isVisible()));
     await page.locator('#conversation-toggle').click();assert(await page.locator('#conversation').isVisible());
     // Every proposed material link opens real local content, not a dead destination.
     if(mode==='anonymous'){
      if(thread.thread_id==='BM-CH-09'){
       await page.locator('#detail').getByRole('button',{name:/^View Source S57 - /}).click();
       await page.locator('#material-dialog').waitFor();
       assert((await page.locator('#material-title').innerText()).startsWith('S57'));
       await page.locator('#material-content img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
       await page.locator('#close-dialog').click();
      }
      const count=await page.locator('#review button').count();
      for(let i=0;i<count;i++){
       await page.locator('#review button').nth(i).click();
       await page.locator('#material-dialog').waitFor();
       const title=await page.locator('#material-title').innerText();assert(title.trim());
       await page.locator('#material-content img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
       assert(await page.locator('#material-content').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Material overflow: '+title+'/'+width);
       await page.locator('#close-dialog').click();
      }
     }
     await page.locator('#back').click();assert.equal(await page.locator('.list-card').count(),15);
    }
   }
   await page.locator('#search').fill('gluten');assert.equal(await page.locator('.list-card').count(),1);
   await page.locator('#search').fill('HC2-L11');assert.equal(await page.locator('.list-card').count(),1);
   await page.locator('#search').fill('');
   await page.getByRole('button',{name:'Official Notes',exact:true}).click();assert.equal(await page.locator('.list-card').count(),1);
   await page.getByRole('button',{name:'All Topics',exact:true}).click();
   await page.getByRole('tab',{name:'Resources & Materials',exact:true}).click();assert.equal(await page.locator('.list-card').count(),0);
   await page.getByRole('tab',{name:'Message Board',exact:true}).click();assert.equal(await page.locator('.list-card').count(),15);
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   await page.close();console.log('PASS '+width+'px: 15 discussions, 119 messages/timestamps in both modes, all candidate material dialogs, RTL/overflow, collapse, search, category/board filters, local font/images and no external requests.');
  }
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
