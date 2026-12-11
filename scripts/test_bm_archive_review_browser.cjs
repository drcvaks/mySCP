// Local Expo UI with synthetic data; every external request is intercepted.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('../tmp/webkit-tests/node_modules/playwright');
const {fixture,signIn,ensureServer,stopServer}=require('./test_mobile_webkit.cjs');
const base=process.env.MYSCP_TEST_URL||'http://localhost:8081';
const offline=process.argv.includes('--offline-component');
async function main(){if(!offline)await ensureServer();const browser=await chromium.launch({channel:'msedge',headless:true});
try{for(const width of [1440,390]){
 const context=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'});if(!offline)await fixture(context,'global_admin');
 const view={batch_id:'00000000-0000-4000-8000-000000000101',thread_key:'BM-CH-09',revision:1,published_thread_id:null,
  draft:{title:'Source 57 discussion',body:'Editorial introduction',category:'torah',chunk_ids:['source57'],messages:[{id:'wa-1',body:'Public-safe original wording.',include:true,use_name:false}]},
  contributors:[{message_id:'wa-1',public_alias:1,original_label:'Private sender',phone_original:'+1 443 555 0000',matched_profile_id:'matched',matched_name:'Matched Rabbi'}],
  materials:[{id:'source57',code:'HC1-S57',title:'Source 57',section:'H',source_type:'source',tags:['source:57']}],
  original:{source_messages:[{message_id:'wa-1',original_text:'Private original contact +1 443 555 0000',date:'2026-11-11',time:'10:00 AM'}],notes_chunk_suggestions:[],official_qa_suggestions:[],marei_mekomos_suggestions:[{source_number:57}]}};
 const writes=[];
 const respond=({action,payload})=>{let result;
  if(action==='list')result=[{batch_id:view.batch_id,thread_key:view.thread_key,title:view.draft.title,messages:1,published_thread_id:view.published_thread_id}];
  else if(action==='get')result=view;
  else if(action==='save'){assert.equal(payload.revision,view.revision);view.draft=payload.draft;view.revision++;writes.push(action);result=view;}
  else if(action==='publish'){assert.equal(payload.revision,view.revision);assert(payload.content_approved&&payload.permission_approved);view.published_thread_id='00000000-0000-4000-8000-000000000111';writes.push(action);result={thread_id:view.published_thread_id};}
  else throw new Error('Unexpected test action');
  return structuredClone(result);
 };
 await context.route('**/rest/v1/rpc/bm_archive_review',async route=>{
  if(route.request().method()==='OPTIONS')return route.fallback();
  await route.fulfill({status:200,headers:{'content-type':'application/json','access-control-allow-origin':'*'},body:JSON.stringify(respond(route.request().postDataJSON()))});
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Browser component:',e.message);});page.on('dialog',d=>d.accept());
 if(offline){await page.route('**/*',r=>r.abort());await page.exposeFunction('__bmRpc',async(action,payload)=>({data:respond({action,payload}),error:null}));await page.setContent('<html><head></head><body style="background:#f6f8fc;margin:0;padding:14px"><main id="app" style="max-width:1200px;margin:auto"></main></body></html>');await page.addScriptTag({content:require('./bm_archive_review_browser_bundle.cjs').bundle()});}
 else{await signIn(page);await page.goto(base+'/bm-archive-review');}
 await page.getByRole('button',{name:'Review',exact:true}).click();
 const publish=page.getByRole('button',{name:'Publish This Discussion',exact:true});assert(await publish.isDisabled());
 await page.getByRole('button',{name:'Preview Public Text',exact:true}).click();
 assert.equal(await page.getByText('Private sender',{exact:true}).count(),0);
 assert.equal(await page.getByText('Private original contact +1 443 555 0000',{exact:true}).count(),0);
 await page.getByText('Public-safe original wording.',{exact:true}).waitFor();
 assert(!(await page.locator('body').innerText()).includes('+1 443 555 0000'));
 await page.getByRole('button',{name:'Edit Review',exact:true}).click();
 await page.getByRole('checkbox',{name:'Display matched name (permission required)',exact:true}).click();
 assert(await publish.isDisabled());await page.getByRole('button',{name:'Save Review',exact:true}).click();
 await page.getByText('Review saved privately. Nothing published.',{exact:true}).waitFor();
 await page.getByRole('checkbox',{name:'I reviewed public text, displayed authors, and all selected material links',exact:true}).click();
 assert(await publish.isDisabled());
 await page.getByRole('checkbox',{name:'I have the required SCP/contributor permission to publish this discussion and selected names',exact:true}).click();
 assert(await publish.isEnabled());
 fs.mkdirSync('tmp/bm-archive-review-ui',{recursive:true});await page.screenshot({path:path.resolve('tmp/bm-archive-review-ui/review-'+width+'.png'),fullPage:true});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await publish.click();await page.getByRole('button',{name:'Open Published Discussion',exact:true}).waitFor();
 assert.deepEqual(writes,['save','publish']);assert.deepEqual(errors,[]);await context.close();
 console.log('PASS '+width+'px: review, public/private separation, named attribution opt-in, save/stale-state guard, two approvals, source selection, one explicit publish and no overflow.');
}}finally{await browser.close();stopServer();}}
main().catch(e=>{stopServer();console.error(e);process.exitCode=1;});
