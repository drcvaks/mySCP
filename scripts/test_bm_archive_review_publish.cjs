const fs=require('node:fs'),assert=require('node:assert/strict');
const {createDatabase,id}=require('./test_beis_midrash_sql.cjs');
const file='Content/Beis Midrash/December version/mySCP_Challah_15_Curated_Rabbi_Threads_DRAFT.json';
async function main(){const db=await createDatabase();try{
 await db.exec("reset role;alter table public.content_chunks add column language text default 'en',add column is_selectable boolean default true,add column tags text[] default '{}';");
 const inputs=['tmp/shiur-import-preview/challah-part1/import/payload.json','tmp/shiur-import-preview/challah-part2/import/payload.json','tmp/shiur-import-preview/challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json','tmp/shiur-import-preview/challah-sources-parts2-3/import/manifest.json'];
 let n=10000;for(const file of inputs)for(const c of JSON.parse(fs.readFileSync(file)).chunks){
  const exists=(await db.query('select id from public.content_chunks where chunk_code=$1',[c.chunk_code])).rows.length;
  if(!exists)await db.query('insert into public.content_chunks(id,chunk_code,chunk_title,section_key,program_id,source_type,sort_order,tags) values($1,$2,$3,$4,$5,$6,$7,$8)',[id(n++),c.chunk_code,c.chunk_title,c.section_key,c.program_id,c.source_type,c.sort_order,c.tags]);
 }
 await db.exec(fs.readFileSync('supabase/migrations/202612110001_bm_private_archive_sources.sql','utf8'));
 const as=async n=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[n?id(n):'']);await db.exec('set role '+(n?'authenticated':'anon'));};
 const rpc=async(fn,action,payload={})=>(await db.query(`select public.${fn}($1,$2::jsonb) v`,[action,JSON.stringify(payload)])).rows[0].v;
 const admin=(a,p)=>rpc('bm_archive_admin',a,p),review=(a,p)=>rpc('bm_archive_review',a,p);
 await as(1);const archive=JSON.parse(fs.readFileSync(file));const batch=(await admin('stage',archive)).id;
 const sender=(await admin('list'))[0];await admin('match',{sender_id:sender.id,email:'private-one@example.invalid'});
 await db.exec('reset role');const before=(await db.query('select id,matched_profile_id from private.bm_archive_senders order by id')).rows;
 await db.exec(fs.readFileSync('supabase/migrations/202612110002_bm_archive_review_publish.sql','utf8'));
 assert.deepEqual((await db.query('select id,matched_profile_id from private.bm_archive_senders order by id')).rows,before);
 await as(1);const list=await review('list');assert.equal(list.length,15);
 let count=0,namedPublished=false;
 for(const t of list){
  let r=await review('get',{batch_id:batch,thread_key:t.thread_key});
  const p={batch_id:batch,thread_key:t.thread_key};
  await assert.rejects(review('publish',{...p,revision:r.revision}),/Confirm content/);
  const matched=r.contributors.find(c=>c.matched_profile_id);
  if(matched&&!namedPublished){r.draft.messages.find(m=>m.id===matched.message_id).use_name=true;namedPublished=true;}
  r=await review('save',{...p,revision:r.revision,draft:r.draft});
  await assert.rejects(review('publish',{...p,revision:r.revision-1,content_approved:true,permission_approved:true}),/Review changed/);
  const approval={...p,revision:r.revision,content_approved:true,permission_approved:true};
  // Deliberate private contact injection must block publication atomically.
  const bad=structuredClone(r.draft);bad.messages[0].body+=' Contact: +1 443 555 1234';
  let wrong=await review('save',{...p,revision:r.revision,draft:bad});
  await assert.rejects(review('publish',{...approval,revision:wrong.revision}),/Remove contact details/);
  r=await review('save',{...p,revision:wrong.revision,draft:r.draft});approval.revision=r.revision;
  if(matched&&r.draft.messages.some(m=>m.use_name)){
   const s=(await admin('list')).find(s=>s.id===matched.sender_id);assert(s);
   await admin('match',{sender_id:s.id,email:'private-two@example.invalid'});
   await assert.rejects(review('publish',approval),/Contributor match or name changed/);
   await admin('match',{sender_id:s.id,email:'private-one@example.invalid'});
  }
  const result=await review('publish',approval);assert(result.thread_id);
  assert.equal((await review('publish',approval)).thread_id,result.thread_id);
  const detail=(await db.query('select public.bm_get_thread($1) v',[result.thread_id])).rows[0].v;
  assert.equal(detail.thread.author_name,'Curated WhatsApp Discussion');assert.equal(detail.replies.length,r.draft.messages.length);
  assert(detail.replies.every(m=>m.archive_timestamp_label.includes('WhatsApp local time')));
  if(t.thread_key==='BM-CH-09')assert(detail.chunks.some(c=>c.code==='HC1-S57'&&c.source_type==='source'));
  for(const c of r.materials)assert(detail.chunks.some(x=>x.id===c.id));
  for(const m of detail.replies){assert(!/phone_original|original_message/.test(JSON.stringify(m)));assert(!/\+1 443 555/.test(m.body));}
  count+=detail.replies.length;
 }
 assert.equal(count,119);assert(namedPublished);
 for(const n of [2,4,5,0]){await as(n);for(const action of ['list','get','save','publish'])await assert.rejects(review(action,{batch_id:batch,thread_key:'BM-CH-01'}),/Global Admin|permission denied/);
  for(const table of ['bm_archive_reviews','bm_archive_publications','bm_archive_senders'])await assert.rejects(db.query('select * from private.'+table),/permission denied/);
 }
 await as(2);const live=(await db.query("select public.bm_list_threads('{}') v")).rows[0].v;assert.equal(live.items.length,15);
 assert(!JSON.stringify(live).includes('phone_original'));
 await as(4);assert.equal((await db.query('select * from public.bm_replies')).rows.length,0);
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from public.bm_threads')).rows[0].n,15);
 assert.equal((await db.query('select count(*)::int n from public.bm_replies')).rows[0].n,119);
 const publicRows=JSON.stringify((await db.query('select to_jsonb(r) row from public.bm_replies r')).rows);
 for(const t of archive.threads)for(const m of t.source_messages)for(const phone of [m.sender_phone_original,m.sender_phone_normalized])
  if(phone&&phone.length>=9)assert(!publicRows.includes(phone),'An original sender phone leaked into published records');
 const originals=(await db.query('select original_message from private.bm_archive_messages')).rows;
 const expected=new Map(archive.threads.flatMap(t=>t.source_messages.map(m=>[m.message_id,m])));
 for(const x of originals)assert.deepEqual(x.original_message,expected.get(x.original_message.message_id));
 assert.deepEqual((await db.query('select id,matched_profile_id from private.bm_archive_senders order by id')).rows,before);
 console.log('PASS: existing matches retained; 15 reviews/119 messages, explicit approvals, redaction blocking and atomic rollback, saved-name attribution, stable anonymous aliases, idempotent publication, all material links/source 57, original-time display, GA-only review and participant denial.');
}finally{await db.close();}}
main().catch(e=>{console.error(e.message,e.where||'');process.exitCode=1;});
