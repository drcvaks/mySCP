// Offline December review only: no Supabase client, network, staging rows or publication.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),ts=require('typescript');
const React=require('react'),SSR=require('react-dom/server'),RN=require('react-native-web');
const root=path.resolve(__dirname,'..'),out=path.join(root,'tmp/beis-midrash-december-preview');
const input=path.join(root,'Content/Beis Midrash/December version/mySCP_Challah_15_Curated_Rabbi_Threads_DRAFT.json');
const raw=fs.readFileSync(input,'utf8'),archive=JSON.parse(raw.replace(/^\uFEFF/,''));
assert.equal(archive.manifest.format,'myscp.beis_midrash.whatsapp_curated.v4');
assert.equal(archive.manifest.auto_publish,false);assert.equal(archive.threads.length,15);
fs.mkdirSync(path.join(out,'assets'),{recursive:true});
const iconRoot=path.join(root,'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons');
const glyphs=JSON.parse(fs.readFileSync(path.join(iconRoot,'glyphmaps/Ionicons.json'),'utf8'));
fs.copyFileSync(path.join(iconRoot,'Fonts/Ionicons.ttf'),path.join(out,'assets/Ionicons.ttf'));
function Ionicons({name,size=18,color}){assert(name in glyphs,'Unknown icon '+name);return React.createElement(RN.Text,{'aria-hidden':true,style:{fontFamily:'IoniconsPreview',fontSize:size,lineHeight:size+2,color}},String.fromCodePoint(glyphs[name]));}
const modules=new Map();
function load(relative){
 const file=path.join(root,relative);if(modules.has(file))return modules.get(file).exports;
 const mod={exports:{}};modules.set(file,mod);
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('module','exports','require',code)(mod,mod.exports,n=>{
  if(n==='react-native')return RN;if(n==='react')return React;if(n==='react/jsx-runtime')return require(n);
  if(n==='@expo/vector-icons')return {Ionicons};
  if(n.endsWith('/supabase'))return {supabase:new Proxy({},{get(){throw new Error('Network is forbidden in this preview');}})};
  if(n==='./components')return components;
  if(n.startsWith('.')){const resolved=path.resolve(path.dirname(file),n);const p=['.ts','.tsx','.js'].map(ext=>resolved+ext).find(fs.existsSync);assert(p,'Unresolved local module '+n);return load(path.relative(root,p));}
  throw new Error('Unexpected preview dependency '+n);
 });return mod.exports;
}
function extract(relative,names,variables=[]){
 const text=fs.readFileSync(path.join(root,relative),'utf8'),ast=ts.createSourceFile(relative,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 return ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>variables.includes(d.name.getText(ast)))).map(n=>n.getText(ast)).join('\n');
}
function evaluate(source,bindings){
 const mod={exports:{}};
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('module','exports','require',...Object.keys(bindings),code)(mod,mod.exports,n=>{assert.equal(n,'react/jsx-runtime');return require(n);},...Object.values(bindings));return mod.exports;
}
const themeModule=load('src/shared/theme.ts'),{theme,globalStyles}=themeModule;
const shared={...React,...RN,...themeModule,Ionicons};
const components=evaluate(extract('src/shared/components.tsx',['Card','SectionTitle','MetaText','Pill','Button','Row','FilterChip'],['localStyles']),shared);
const ui=load('src/shared/ui.tsx'),bm=load('src/shared/beisMidrash.ts');
const {BmDiscussionCard}=load('src/shared/BmDiscussionCard.tsx');
const {BmActionButton}=load('src/shared/BmActionButton.tsx');
const {BmAreaPicker}=load('src/shared/BmAreaPicker.tsx');
const {BmBody,BmChoices}=evaluate(extract('src/shared/BeisMidrashControls.tsx',['BmBody','BmChoices'],['s']),{...shared,...components,...bm});
const appSource=fs.readFileSync(path.join(root,'app/(tabs)/beis-midrash.tsx'),'utf8');
const appAst=ts.createSourceFile('beis-midrash.tsx',appSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let detailJsx;
function visit(n){if(ts.isConditionalExpression(n)&&n.condition.getText(appAst)==='detail'&&ts.isJsxFragment(n.whenTrue))detailJsx=n.whenTrue.getText(appAst);ts.forEachChild(n,visit);}visit(appAst);assert(detailJsx);
const styleSource=extract('app/(tabs)/beis-midrash.tsx',[],['s']);
const detailRenderer=evaluate(styleSource+'\nexport function Detail({detail,date}){const profile={id:"preview-reviewer"};const author=false,moderator=false,closed=false,busy=false,shareUrl="",reports=null,threadId=detail.thread.id,replyPage=0,loading=false;const action=()=>{},remove=()=>{},share=()=>{},setEditor=()=>{},setPreview=()=>{},setReplyPage=()=>{};return '+detailJsx+';}',{
 ...shared,...components,...ui,...bm,BmBody,Icon:BmActionButton,chunkDisplayCode:load('src/shared/chunkLabels.ts').chunkDisplayCode,
 BmMaterialButton:load('src/shared/BmMaterialButton.tsx').BmMaterialButton,bmOrderedMaterials:load('src/shared/bmMaterialLabels.ts').bmOrderedMaterials,
 programName:()=> 'Winter 5787',programs:[],resourceHost:()=> 'Unverified resource',openBmResource:()=>{},openBmResourceLink:()=>{}
}).Detail;
const contacts=/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?<!\w)\+?\d(?:[ .()\-\u00a0]*\d){8,}(?!\w)/gi;
const stats={threads:15,messages:0,namedSenderMessages:0,redactedContacts:0,withheldUrls:0,credentialLines:0,missingMedia:0,unresolved:[],titleDifferences:[],notes:0,qa:0,sources:0};
function redact(value){return String(value??'').replace(/^.*(?:password|passcode|api[ _-]?key|verification code)\s*[:=].*$/gim,()=>{stats.credentialLines++;return '[credential hidden]';}).replace(/https?:\/\/[^\s<>]+/gi,()=>{stats.withheldUrls++;return '[external link withheld pending review]';}).replace(contacts,()=>{stats.redactedContacts++;return '[contact detail hidden]';});}
function safeName(value){const s=String(value??'').trim();return /\p{L}/u.test(s)&&!s.match(contacts)&&!s.includes('@')&&!/^https?:/i.test(s)?redact(s):null;}
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const part1=read('tmp/shiur-import-preview/challah-part1/import/payload.json');
const part2=read('tmp/shiur-import-preview/challah-part2/import/payload.json');
const part3=read('tmp/shiur-import-preview/challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json');
const sourceImport=read('tmp/shiur-import-preview/challah-sources-parts2-3/import/manifest.json');
const rows=[...part1.chunks,...part2.chunks,...part3.chunks,...sourceImport.chunks].map(c=>c.chunk_code==='HC1-S57'?sourceImport.source57After:c);
const byCode=new Map(rows.map(c=>[c.chunk_code,c])),byNumber=new Map();
for(const c of rows.filter(c=>c.source_type==='source')){const t=c.tags.find(t=>/^source:\d+$/.test(t));assert(t);const n=+t.slice(7);assert(!byNumber.has(n));byNumber.set(n,c);}
assert.equal(byNumber.size,160);
const assets=new Map();
for(const [p,pkg]of [['challah-part1',part1],['challah-part2',part2],['challah-part3',part3]])for(const a of pkg.assets){
 assets.set(a.storagePath,()=>a.base64?Buffer.from(a.base64,'base64'):fs.readFileSync(path.join(root,'tmp/shiur-import-preview',p,'import',a.file)));
}
const sourceReview=read('tmp/shiur-import-preview/challah-sources-parts2-3/review-package.json');
for(const s of sourceReview.report.sources)assets.set('sha256/'+s.sha256+'.jpg',()=>fs.readFileSync(path.join(root,'tmp/shiur-import-preview/challah-sources-parts2-3',s.asset)));
const {renderRichDocument}=load('src/shared/richDocumentHtml.ts');
const material={};
function resolveMaterial(c){
 if(material[c.chunk_code])return;
 const doc=structuredClone(c.content_document);
 for(const b of [...doc.blocks,...doc.footnotes.flatMap(n=>n.blocks)])if(b.kind==='image'&&b.storagePath){
  assert(assets.has(b.storagePath),'Missing material picture '+c.chunk_code);
  const file=path.basename(b.storagePath),dest=path.join(out,'assets',file);if(!fs.existsSync(dest))fs.writeFileSync(dest,assets.get(b.storagePath)());
  b.uri='assets/'+file;delete b.storagePath;
 }
 material[c.chunk_code]={code:c.chunk_code,title:c.chunk_title,workbook:c.workbook_title,section:c.section_key,type:c.source_type,html:renderRichDocument({...doc,language:doc.language||'en'})};
}
function link(code,type,suggestedTitle){
 const c=byCode.get(code);if(!c||c.source_type!==type){stats.unresolved.push({code,type});return {code,type,found:false,title:'Not found in local catalog'};}
 stats[type==='source'?'sources':type]++;
 if(suggestedTitle&&suggestedTitle!==c.chunk_title)stats.titleDifferences.push({code,suggested:redact(suggestedTitle),canonical:c.chunk_title});
 resolveMaterial(c);return {code,type,title:c.chunk_title,section:c.section_key,workbook:c.workbook_title,found:true};
}
const identities=new Map(),messageIds=new Set(),threadIds=new Set();
function uuid(id){const s=crypto.createHash('sha256').update('local-preview/'+id).digest('hex');return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-a'+s.slice(17,20)+'-'+s.slice(20,32);}
const topics=archive.threads.map(t=>{
 assert.equal(t.status,'draft_admin_review');assert(!threadIds.has(t.thread_id));threadIds.add(t.thread_id);assert(t.source_messages.length);
 const links=[...t.notes_chunk_suggestions.map(l=>link(l.code,'notes',l.title)),...t.official_qa_suggestions.map(l=>link(l.code,'qa',l.title)),...t.marei_mekomos_suggestions.map(l=>{const c=byNumber.get(l.source_number);assert(c);return {...link(c.chunk_code,'source'),number:l.source_number,bookletPage:l.booklet_page};})];
 const timeline=t.source_messages.map(m=>{
  assert(m.message_id&&!messageIds.has(m.message_id));messageIds.add(m.message_id);assert.equal(m.reply_to_message_id,null);assert.equal(m.author_account_id,null);
  assert.match(m.date,/^2026-\d{2}-\d{2}$/);assert.match(m.time,/^\d{1,2}:\d{2} [AP]M$/);
  const identity=m.sender_phone_normalized||m.sender_phone_original||m.sender_original;
  if(!identities.has(identity))identities.set(identity,identities.size+1);
  const anonymous='Contributor '+identities.get(identity),name=safeName(m.sender_original);
  stats.namedSenderMessages+=Number(!!name);
  const text=redact(m.original_text);assert(text.trim());stats.messages++;if(/media omitted/i.test(text))stats.missingMedia++;
  const match=/^(\d{1,2}):(\d{2}) ([AP])M$/.exec(m.time);const hour=(+match[1]%12)+(match[3]==='P'?12:0);
  return {id:uuid(m.message_id),key:m.message_id,anonymous,named:name?name+' (unverified)':anonymous+' (name unavailable)',text,
   timestamp:m.date+'T'+String(hour).padStart(2,'0')+':'+match[2]+':00',label:m.date+' '+m.time,parent_reply_id:null};
 }).sort((a,b)=>a.timestamp.localeCompare(b.timestamp)||a.key.localeCompare(b.key));
 const category=t.type==='Notes clarification'?'notes':'torah';
 const body=redact(t.summary_for_editor);
 return {key:t.thread_id,id:uuid(t.thread_id),title:redact(t.title),subject:redact(t.subject),category,body,timeline,links,flags:t.editorial_flags.map(redact)};
});
assert.equal(stats.messages,119);assert.equal(messageIds.size,119);
const html=e=>SSR.renderToStaticMarkup(e),el=React.createElement;
const fragments=topics.map(t=>{
 const chunks=t.links.filter(l=>l.found).map(l=>({id:l.code,code:l.code,title:l.title,section:l.section,source_type:l.type}));
 const thread={id:t.id,author_id:'archive-editor',author_name:'Curated WhatsApp Discussion',title:t.title,body:t.body,excerpt:t.body,
  category:t.category,status:'open',program_id:'winter-5787',language:'mixed',is_hidden:false,deleted_at:null,
  created_at:t.timeline[0].timestamp,updated_at:t.timeline.at(-1).timestamp,last_activity_at:t.timeline.at(-1).timestamp,chunks,reply_count:t.timeline.length,unread:false};
 const card=html(el(BmDiscussionCard,{thread,programLabel:'Winter 5787',activityLabel:t.timeline.at(-1).label,onOpen(){}}));
 const views={};
 for(const mode of ['anonymous','editorial']){
  const replies=t.timeline.map(m=>({id:m.id,thread_id:t.id,author_id:m.id,author_name:mode==='anonymous'?m.anonymous:m.named,
   body:m.text,parent_reply_id:null,parent_author_name:null,is_hidden:false,deleted_at:null,created_at:m.timestamp,updated_at:m.timestamp}));
  const times=new Map(t.timeline.map(m=>[m.timestamp,m.label]));
  const detail={thread,replies,reply_total:replies.length,chunks,resources:[],following:false,bookmarked:false,moderator:false};
  views[mode]=html(el(detailRenderer,{detail,date:v=>times.get(v)||v}));
 }
 return {key:t.key,title:t.title,subject:t.subject,category:t.category,links:t.links,flags:t.flags,messages:t.timeline.length,activity:t.timeline.at(-1).timestamp,
  search:[t.title,t.body,...t.links.map(l=>l.code),...t.timeline.flatMap(m=>[m.text,m.named])].join(' ').toLowerCase(),card,views};
});
const areas=html(el(BmAreaPicker,{value:'message',onChange(){}}));
const categories=html(el(BmChoices,{label:'Message Board',value:'all',options:[{id:'all',label:'All Topics'},{id:'notes',label:'Official Notes'},{id:'questions',label:'Official Questions'},{id:'torah',label:'Other Learning Questions'}],onChange(){}}));
const sheet=RN.StyleSheet.getSheet().textContent;
const payload={topics:fragments,stats,material,areas,categories};
const encoded=JSON.stringify(payload).replace(/</g,'\\u003c');
assert(!/sender_phone|sender_original|author_account_id/.test(encoded));
for(const t of archive.threads)for(const m of t.source_messages)for(const p of [m.sender_phone_original,m.sender_phone_normalized])if(p&&String(p).length>=8)assert(!encoded.includes(String(p)),'Private identifier leaked into preview');
const template=fs.readFileSync(path.join(root,'scripts/beis_midrash_december_preview.html'),'utf8');
fs.writeFileSync(path.join(out,'index.html'),template.replace('/* APP_STYLES */',()=>sheet).replace('/* DECEMBER_DATA */',()=>encoded)
 .replace(/__ICON_([a-z-]+)__/g,(_,name)=>{assert(name in glyphs);return String.fromCodePoint(glyphs[name]);}));
const report={...stats,uniqueMessages:messageIds.size,contributors:identities.size,status:'offline-preview-only',sourceSha256:crypto.createHash('sha256').update(raw).digest('hex'),
  renderer:'Actual BmDiscussionCard, actual BeisMidrashScreen detail JSX, RN Web styles, BmBody, Avatar, Pill and action buttons; offline navigation shell.',
  limitations:['No account matches or contributor permissions approved.','Notes/Q&A/source links resolve locally but remain editorial candidates.','Source-sheet support and private attribution require migration 202612110001 and deployment.','Publication still requires a separate approved import; private staging never publishes.','No reliable WhatsApp reply-to links. No fabricated nesting.','External URLs withheld rather than activated without validation.']};
fs.writeFileSync(path.join(out,'validation.json'),JSON.stringify(report,null,2));
fs.writeFileSync(path.join(out,'README.txt'),'Open index.html locally. This is an offline preview, not an import.\nThe discussion cards and reply detail markup use the actual current app components.\nThe preview shell, review sidebar and local interactions are not deployed app features.\nDefault display anonymizes contributors. Editorial Sender View shows available source names as unverified.\nNo phone identifiers, account matches or credentials are included. Originals remain untouched in the supplied source JSON.\nExternal links are withheld pending review. All Notes/Q&A/source suggestions remain candidates.\nTo send this for review, zip this folder (index.html, assets, validation.json and this README).\nNo Supabase requests, drafts or publication occur.\n');
console.log(JSON.stringify({threads:stats.threads,messages:stats.messages,notes:stats.notes,qa:stats.qa,sources:stats.sources,unresolved:stats.unresolved.length,titleDifferences:stats.titleDifferences.length,withheldUrls:stats.withheldUrls,out:path.join(out,'index.html')},null,2));
