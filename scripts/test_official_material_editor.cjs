// Isolated PostgreSQL tests. Never connects to the live project.
const fs = require('node:fs'), assert = require('node:assert/strict');
const { createContentImportDatabase } = require('./content_import_test_fixture.cjs');
const { USER, PARTICIPANT, RABBI } = require('./test_learning_programs.cjs');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
async function main() {
 const db = await createContentImportDatabase();
 try {
  let languageSQL = fs.readFileSync('supabase/migrations/202610250002_material_languages.sql', 'utf8');
  languageSQL = languageSQL.replace("alter table public.content_chunks add column language text not null default 'en' check (language='en');", '');
  await db.exec(languageSQL);
  await db.exec(fs.readFileSync('supabase/migrations/202612130001_official_material_editor.sql', 'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/202612140001_official_preview_editing.sql', 'utf8'));
  if(process.argv.includes('--images')){
    const sql=fs.readFileSync('supabase/migrations/202612140002_official_editor_images.sql','utf8');
    try{await db.exec(sql);}catch(e){console.error('Migration error',e.position,e.internalPosition,e.internalQuery,sql.slice(+e.position-120,+e.position+120));throw e;}
  }
  for(const file of ['challah-part1/import/payload.json','challah-part2/import/payload.json','challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json','challah-hebrew-part1/import/payload.json']){
    const pkg=read('tmp/shiur-import-preview/'+file);
    for(const chunk of (Array.isArray(pkg)?pkg:pkg.chunks).filter(c=>['notes','qa'].includes(c.source_type))){
      await db.query('select private.validate_official_correction($1::jsonb,$1::jsonb)',[JSON.stringify(chunk.content_document)]).catch(e=>{e.message=chunk.chunk_code+': '+e.message;throw e;});
    }
  }
  const chunks = read('tmp/shiur-import-preview/challah-part2/import/payload.json').chunks;
  const note = chunks.find(c => c.source_type === 'notes' && c.content_document.footnotes.length && c.content_document.blocks.some(b => b.kind === 'image'));
  assert(note);
  const qa = read('tmp/shiur-import-preview/challah-part1/import/payload.json').chunks.find(c => c.source_type === 'qa');
  const ids = ['00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000000203'];
  for (const [i, c] of [note, qa].entries()) await db.query(`insert into public.content_chunks(id,chunk_code,source_type,program_id,workbook_title,section_key,section_title,chunk_title,chunk_summary,content_document,content_markdown)
    values($1,$2,$3,'winter-5787',$4,$5,$6,$7,$8,$9::jsonb,$10)`, [ids[i], c.chunk_code, c.source_type, c.workbook_title, c.section_key, c.section_title, c.chunk_title, c.chunk_summary, JSON.stringify(c.content_document), c.content_markdown]);
  await db.query("insert into public.content_chunks(id,chunk_code,source_type,program_id,chunk_title,content_markdown) values($1,'LEGACY-A1','notes','winter-5787','Legacy','**Keep bold** text')", [ids[2]]);
  const translations = read('tmp/shiur-import-preview/challah-hebrew-part1/import/payload.json');
  for (const translation of translations.filter(t=>t.question_document)) {
    const doc = structuredClone(translation.content_document);
    const question = doc.blocks.find(b=>b.kind==='question' && b.spans?.some(s=>!s.footnote && s.text.trim()));
    if (!question) continue;
    question.spans.find(s=>!s.footnote && s.text.trim()).text += ' תיקון';
    const qi=question.spans.findIndex(s=>!s.footnote&&s.text.length>1),qs=question.spans[qi];
    question.spans.splice(qi,1,{...qs,text:qs.text.slice(0,1),underline:true},{...qs,text:qs.text.slice(1)});
    if ('text' in question) question.text=question.spans.map(s=>s.text).join('');
    const synced=(await db.query('select private.official_correction_question($1::jsonb,$2::jsonb,$3::jsonb) doc',
      [JSON.stringify(translation.question_document),JSON.stringify(translation.content_document),JSON.stringify(doc)])).rows[0].doc;
    assert(synced.blocks.some(b=>b.spans?.some(s=>s.text.includes('תיקון'))),translation.chunk_code+' question-only synchronization');
    assert.equal(synced.blocks.length,translation.question_document.blocks.length);
    const blanks=d=>d.blocks.flatMap(b=>b.spans||[]).map(s=>(s.text.match(/_/g)||[]).length).reduce((a,b)=>a+b,0);
    assert.equal(blanks(synced),blanks(translation.question_document),translation.chunk_code+' answer blanks preserved');
  }
  const he = translations.find(t => t.chunk_code === qa.chunk_code);
  assert(he && he.question_document);
  await db.query(`insert into public.content_chunk_translations(chunk_id,workbook_title,section_title,chunk_title,chunk_summary,content_markdown,content_document,question_document,source_file_name,approved_hash)
    values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10)`, [ids[1], he.workbook_title, he.section_title, he.chunk_title, he.chunk_summary, he.content_markdown, JSON.stringify(he.content_document), JSON.stringify(he.question_document), he.source_file_name, he.approved_hash]);
  await db.query("insert into public.content_chunk_links(parent_chunk_id,related_chunk_id) values($1,$2)", ids.slice(0,2));
  const protectedTables = ['content_chunk_links', 'review_packets', 'review_packet_items', 'learning_files', 'review_questions', 'review_sessions'];
  const snapshots = {};
  for (const table of protectedTables) snapshots[table] = (await db.query('select to_jsonb(t) row from public.' + table + ' t order by to_jsonb(t)::text')).rows;
  const req = async (action, id = ids[0], language = 'en', payload = {}) => (await db.query('select public.official_material_editor($1,$2,$3,$4::jsonb) result', [action,id,language,JSON.stringify(payload)])).rows[0].result;
  const save = (original, state, extra = {}) => req('save', original.id, original.language, { state, token: original.token, reason: 'Correct wording', acknowledged: true, ...extra });
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [USER]);
  await db.exec('set role authenticated');
  const listed = await req('list'); assert(listed.some(c => c.has_hebrew));
  const original = await req('get');
  const changed = structuredClone(original.state);
  const index = changed.document.blocks.findIndex(b => b.spans?.some(s => !s.footnote && s.text.trim()));
  const spanIndex = changed.document.blocks[index].spans.findIndex(s => !s.footnote && s.text.trim());
  const block = changed.document.blocks[index]; block.spans[spanIndex].text += ' corrected';
  block.spans[spanIndex].underline = true;
  if ('text' in block) block.text = block.spans.map(s=>s.text).join('');
  block.rtl = true; block.alignment = 'right'; changed.title += ' (corrected)';
  const fn = changed.document.footnotes[0].blocks.find(b=>b.spans?.some(s=>!s.footnote));
  const fns = fn.spans.find(s=>!s.footnote); fns.text += ' fixed footnote';
  if ('text' in fn) fn.text = fn.spans.map(s=>s.text).join('');
  await assert.rejects(save(original, changed, { acknowledged: false }), /Confirm/);
  await assert.rejects(save(original, changed, { reason: '' }), /reason/);
  for (const mutate of [
   s=>s.document.blocks.reverse(), s=>s.document.blocks.pop(), s=>s.document.footnotes[0].id=999,
   s=>s.document.blocks.find(b=>b.kind==='image').storagePath='sha256/changed.jpg',
   s=>s.document.blocks[index].indent=999,
   s=>s.document.blocks[index].spans[spanIndex].href='https://changed.example',
   s=>s.document.blocks[index].spans[spanIndex].bold='true', s=>s.document.language='he',
   s=>s.document.blocks[index].text='out of sync', s=>s.id='changed'
  ]) { const bad = structuredClone(changed); mutate(bad); await assert.rejects(save(original,bad)); }
  assert.equal((await req('history')).length,0);
  const referenceBlock = changed.document.blocks.find(b=>b.spans?.some(s=>s.footnote));
  if(referenceBlock){const bad=structuredClone(changed);bad.document.blocks.find(b=>b.paragraph===referenceBlock.paragraph).spans.find(s=>s.footnote).text='bad marker';await assert.rejects(save(original,bad),/reference markers/);}
  const saved = await save(original, changed); assert.deepEqual(saved.state, changed);
  await assert.rejects(save(original, changed), /changed since/);
  assert.deepEqual(saved.state.document.blocks.filter(b=>b.kind==='image'), original.state.document.blocks.filter(b=>b.kind==='image'));
  assert.equal((await req('history')).length,1);
  const history = await req('history'); const previous = await req('revision', ids[0], 'en', {revision_id:history[0].id});
  assert.deepEqual(previous, original.state);
  const restored = await save(saved, previous, { reason: 'Restore original' }); assert.deepEqual(restored.state, original.state);
  await save(restored, restored.state); assert.equal((await req('history')).length,2,'No-op must not add a revision');
  const splitState=structuredClone(restored.state),splitBlock=splitState.document.blocks[index],originalSpan=splitBlock.spans[spanIndex];
  splitBlock.spans.splice(spanIndex,1,{...originalSpan,text:originalSpan.text.slice(0,2),underline:true},{...originalSpan,text:originalSpan.text.slice(2)});
  const partial=await save(restored,splitState);assert.deepEqual(partial.state,splitState,'Selected-word formatting may split a run');
  await save(partial,original.state,{reason:'Restore pre-format version'});
  await assert.rejects(req('get', ids[0], 'he'), /no Hebrew/);
  const englishQA = await req('get', ids[1]); const hebrew = await req('get', ids[1], 'he');
  const editedHebrew = structuredClone(hebrew.state);
  const qblock = editedHebrew.document.blocks.find(b=>b.spans?.some(s=>!s.footnote && s.text.trim()));
  const qspan = qblock.spans.find(s=>!s.footnote && s.text.trim()); qspan.text += ' תיקון';
  if ('text' in qblock) qblock.text = qblock.spans.map(s=>s.text).join('');
  const hebrewSaved = await save(hebrew, editedHebrew);
  assert.deepEqual((await req('get', ids[1])).state, englishQA.state,'Hebrew correction cannot change English');
  await db.exec('reset role');
  const tr = (await db.query('select * from public.content_chunk_translations where chunk_id=$1',[ids[1]])).rows[0];
  assert(tr.question_document.blocks.some(b=>b.spans?.some(s=>s.text.includes('תיקון'))),'Question-only document follows corrected question');
  assert.match(tr.approved_hash,/^[a-f0-9]{64}$/);
  assert(tr.content_markdown.includes('תיקון'));
  const trBefore = JSON.stringify(tr);
  await db.exec('set role authenticated');
  const qaChange = structuredClone(englishQA.state); qaChange.title += ' corrected'; await save(englishQA,qaChange);
  await db.exec('reset role');
  assert.equal(JSON.stringify((await db.query('select * from public.content_chunk_translations where chunk_id=$1',[ids[1]])).rows[0]), trBefore,'English correction cannot change Hebrew');
  await db.exec('set role authenticated');
  const legacy = await req('get', ids[2]); const legacyChange = {...legacy.state, markdown:'**Keep bold** corrected text'};
  await save(legacy, legacyChange);
  const imageRequest=async(action,payload)=>(await db.query('select public.official_material_image($1,$2::jsonb) result',[action,JSON.stringify(payload)])).rows[0].result;
  if(process.argv.includes('--images')){
    const png=read('tmp/shiur-import-preview/challah-part2/import/payload.json').assets.find(a=>a.contentType==='image/png');
    const bytes=png.base64?Buffer.from(png.base64,'base64'):fs.readFileSync('tmp/shiur-import-preview/challah-part2/import/'+png.file);
    const asset={storagePath:png.storagePath,contentType:'image/png',base64:bytes.toString('base64'),width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
    const before=await req('get');
    await assert.rejects(imageRequest('prepare',{...asset,width:asset.width+1}),/Invalid PNG/);
    await assert.rejects(imageRequest('prepare',{...asset,contentType:'image/svg\u002bxml'}),/Invalid picture upload/);
    const jp=read('tmp/shiur-import-preview/challah-part2/import/payload.json').assets.find(a=>a.contentType==='image/jpeg');
    const jb=jp.base64?Buffer.from(jp.base64,'base64'):fs.readFileSync('tmp/shiur-import-preview/challah-part2/import/'+jp.file);
    await assert.rejects(imageRequest('prepare',{...asset,storagePath:jp.storagePath,contentType:'image/jpeg',base64:jb.toString('base64'),width:1,height:1}),/Invalid JPEG dimensions/);
    const jpegBlock=chunks.flatMap(c=>[...c.content_document.blocks,...c.content_document.footnotes.flatMap(n=>n.blocks)]).find(b=>b.storagePath===jp.storagePath);
    await imageRequest('prepare',{...asset,storagePath:jp.storagePath,contentType:'image/jpeg',base64:jb.toString('base64'),width:jpegBlock.width,height:jpegBlock.height});
    await imageRequest('prepare',asset);await imageRequest('prepare',asset);
    await assert.rejects(imageRequest('finish',{storagePath:asset.storagePath}),/not completed/);
    assert.deepEqual((await req('get')).state,before.state,'Preparing never changes shared material');
    const picture={kind:'image',paragraph:0,imageId:'added-test-picture',storagePath:asset.storagePath,width:asset.width,height:asset.height,displayWidth:200,alignment:'right',alt:'New diagram'};
    const added=structuredClone(before.state);added.document.blocks.splice(1,0,picture);
    await assert.rejects(save(before,added),/missing or not approved/);
    await db.exec('reset role');
    await db.query('insert into storage.objects values($1,$2,$3)', ['official-learning-materials',asset.storagePath,{size:bytes.length,mimetype:'wrong/type'}]);
    await db.exec('set role authenticated');await assert.rejects(imageRequest('finish',{storagePath:asset.storagePath}),/not completed/);
    await db.exec('reset role');await db.query('update storage.objects set metadata=$1 where name=$2',[{size:bytes.length,mimetype:asset.contentType},asset.storagePath]);
    await db.exec('set role authenticated');await imageRequest('finish',{storagePath:asset.storagePath});await imageRequest('finish',{storagePath:asset.storagePath});
    const addedSaved=await save(before,added,{reason:'Add diagram'});assert.deepEqual(addedSaved.state,added);
    const replaced=structuredClone(addedSaved.state),oldIndex=replaced.document.blocks.findIndex(b=>b.kind==='image'&&b.storagePath!==asset.storagePath);
    const oldPicture=replaced.document.blocks[oldIndex];
    replaced.document.blocks[oldIndex]={...oldPicture,...picture,paragraph:oldPicture.paragraph,imageId:'replacement-test',alt:'Replacement diagram',displayWidth:180,alignment:'left'};
    delete replaced.document.blocks[oldIndex].uri;
    const replacedSaved=await save(addedSaved,replaced,{reason:'Replace diagram'});
    assert.equal(replacedSaved.state.document.blocks.filter(b=>b.kind==='image'&&b.storagePath===asset.storagePath).length,2);
    for(const mutate of [p=>p.storagePath='https://evil.example/image.png',p=>p.uri='https://evil.example/image.png',p=>p.displayWidth=900,p=>p.width=99999,p=>p.alignment='javascript:alert(1)']){
      const bad=structuredClone(replaced);const img=bad.document.blocks.find(b=>b.imageId==='added-test-picture');mutate(img);await assert.rejects(save(replacedSaved,bad));
    }
    const restoredImages=await save(replacedSaved,before.state,{reason:'Restore previous pictures'});assert.deepEqual(restoredImages.state,before.state);
    const heBefore=await req('get',ids[1],'he'),heAdded=structuredClone(heBefore.state);
    heAdded.document.blocks.unshift(picture);
    const question=heAdded.document.blocks.find(b=>b.kind==='question'),firstText=question.spans.find(s=>s.footnote===undefined&&s.text.trim());firstText.text+=' תמונה';
    if('text' in question)question.text=question.spans.map(s=>s.text).join('');
    const heWithImage=await save(heBefore,heAdded,{reason:'Hebrew question illustration'});
    await db.exec('reset role');
    const translated=(await db.query('select question_document from public.content_chunk_translations where chunk_id=$1',[ids[1]])).rows[0].question_document;
    assert(translated.blocks.some(b=>b.kind==='question'&&b.spans.some(s=>s.text.includes('תמונה'))),'Question sync survives image insertion before the question');
    assert(!translated.blocks.some(b=>b.imageId===picture.imageId),'New answer illustrations are not automatically exposed in question-only documents');
    assert.equal((await db.query('select count(*)::int n from private.official_editor_assets where ready_at is not null')).rows[0].n,1,'Shared immutable asset approved once');
    const oldDoc={version:1,blocks:[oldPicture,{kind:'question',paragraph:1,marker:'1)',spans:[{text:'Question'}]},{kind:'answer',paragraph:2,spans:[{text:'Answer'}]}],footnotes:[]};
    const qDoc={version:1,blocks:[{...oldPicture,paragraph:9},{...oldDoc.blocks[1],spans:[{text:'Question ______'}]}],footnotes:[]};
    const newDoc=structuredClone(oldDoc);newDoc.blocks[0]={...replaced.document.blocks[oldIndex],imageId:'body-0:'+oldPicture.storagePath};newDoc.blocks[1].spans[0].text='Corrected question';newDoc.blocks.unshift(picture);
    const sync=(await db.query('select private.official_correction_question($1::jsonb,$2::jsonb,$3::jsonb) doc',[JSON.stringify(qDoc),JSON.stringify(oldDoc),JSON.stringify(newDoc)])).rows[0].doc;
    assert.equal(sync.blocks[0].storagePath,asset.storagePath);assert.equal(sync.blocks[0].paragraph,9);
    assert(sync.blocks[1].spans.map(s=>s.text).join('').includes('Corrected question ______'));
    await db.exec('set role authenticated');await save(heWithImage,heBefore.state,{reason:'Restore Hebrew version'});
    await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from storage.objects where name=$1',[asset.storagePath])).rows[0].n,1,'Version restores do not delete earlier assets');await db.exec('set role authenticated');
  }
  for (const user of [PARTICIPANT,RABBI,'']) {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
    for (const action of ['list','get','save','history','revision']) await assert.rejects(req(action),/Only a Global Admin/);
    if(process.argv.includes('--images')){
      for(const action of ['prepare','finish'])await assert.rejects(imageRequest(action,{}),/Only a Global Admin/);
      await assert.rejects(db.query('select * from private.official_editor_assets'),/permission denied/);
    }
    await assert.rejects(db.query('select * from private.official_material_revisions'),/permission denied/);
    await assert.rejects(db.query("update public.content_chunks set chunk_title='bypass' where id=$1",[ids[0]]),/permission denied/);
  }
  await db.exec('reset role; set role anon'); await assert.rejects(req('list'),/permission denied/); await db.exec('reset role');
  for (const table of protectedTables) assert.deepEqual((await db.query('select to_jsonb(t) row from public.'+table+' t order by to_jsonb(t)::text')).rows,snapshots[table],table+' unchanged');
  const audit = (await db.query('select * from private.official_material_revisions')).rows;
  assert(audit.every(r=>r.edited_by===USER && r.reason));
  assert.equal(hebrewSaved.language,'he');
  console.log('PASS: real rich Notes/Q&A corrections, Hebrew isolation, footnotes/images/tabs/links preservation, question-only sync, legacy Markdown, approvals, conflicts, history/restore, private audit and role denial.');
 } finally { await db.close(); }
}
main().catch(e=>{ console.error(e.message, e.where || '', e.stack); process.exitCode=1; });
