import { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../lib/supabase";
import { useAppState } from "../state/AppState";
import { useAuthState } from "../state/AuthState";
import { useContentImportReviewSession } from "./ContentImportReviewSession";
import { buildWordPackage, validateWordChunks, wordFootnotes, WordChunk, WordExtraction, WordLink } from "./wordImport";
import { rasterizeWordTable, wordTableHtml } from "./wordTable";
import { renderRichDocument } from "./richDocumentHtml";
import type { ImportBlock } from "./ImportDocument";
import { selectablePrograms } from "./learningPrograms";
import { keepWordAiWeeks, readWordAiSuggestion, wordRefinementPlan, WordAiSuggestion } from "./wordAi";

const MIME="application/vnd.openxmlformats-officedocument.wordprocessingml.document";
type RefineTurn={id:string;request:string;reply:string;failed:boolean};
type RefineAttempt={id:string;instruction:string;current_plan:ReturnType<typeof wordRefinementPlan>;history:{request:string;reply:string}[]};
const AI_CONSENT="Send the official Notes, Q&A, footnotes and your refinement context to Google Gemini? Use a Free Tier project with no billing attached. Google may use submissions for product improvement and human review. Each new request counts toward three attempts per admin and five shared per UTC day. There is no paid-provider fallback. Nothing is applied or published automatically.";
const AI_CSS='.word-import .ai-tools{border-bottom:1px solid #d7e0ed;padding-bottom:10px}.word-import .ai-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.word-import .ai-proposals{max-height:230px;overflow:auto;margin:8px 0;background:#fff;border:1px solid #d7e0ed;border-radius:6px;padding:0 12px}.word-import .ai-proposals>div{padding:10px 0;border-bottom:1px solid #e5ebf4}.word-import .ai-proposals span{display:block;color:#52657e;font-size:12px;margin-top:4px}.word-import .ai-proposals p{margin:5px 0 0;line-height:1.5}.word-import .ai-warning{font-size:12px;color:#845216}';
export default function WordImportPage() {
  const router=useRouter();
  const {profile,session}=useAuthState();
  const owner=useRef(profile?.id);owner.current=profile?.id;
  const {programs,selectedProgramId}=useAppState();
  const available=selectablePrograms(programs,{isGlobalAdmin:true}).filter(p=>!p.archived);
  const {setTemporary}=useContentImportReviewSession();
  const [program,setProgram]=useState(selectedProgramId);
  const [title,setTitle]=useState("");
  const [prefix,setPrefix]=useState("");
  const [notes,setNotes]=useState<File|null>(null),[qa,setQa]=useState<File|null>(null);
  const [data,setData]=useState<WordExtraction|null>(null);
  const [chunks,setChunks]=useState<WordChunk[]>([]);
  const [links,setLinks]=useState<WordLink[]>([]);
  const [selected,setSelected]=useState(0),[split,setSplit]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[status,setStatus]=useState("");
  const [allSource,setAllSource]=useState(false);
  const [sourceRequest,setSourceRequest]=useState<Record<string,string|null>|null>(null);
  const [aiRequestId,setAiRequestId]=useState<string|null>(null);
  const [aiSuggestion,setAiSuggestion]=useState<WordAiSuggestion|null>(null);
  const [aiExpanded,setAiExpanded]=useState(false);
  const [refineOpen,setRefineOpen]=useState(false),[refineText,setRefineText]=useState("");
  const [refineBase,setRefineBase]=useState<"draft"|"proposal">("draft");
  const [turns,setTurns]=useState<RefineTurn[]>([]);
  const [refineAttempt,setRefineAttempt]=useState<RefineAttempt|null>(null);
  const [beforeAi,setBeforeAi]=useState<{chunks:WordChunk[];links:WordLink[];analysis:WordExtraction["analysis"]}|null>(null);
  const lock=useRef(false);
  useEffect(()=>{
    if(!data && available.length && !available.some(p=>p.id===program))
      setProgram(available.find(p=>p.id===selectedProgramId)?.id??available[0].id);
  },[programs,selectedProgramId,data,program]);
  useEffect(()=>{
    const guard=(event:BeforeUnloadEvent)=>{if(data){event.preventDefault();event.returnValue="";}};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[data]);
  async function run(work:()=>Promise<void>) {
    if(lock.current)return;lock.current=true;setBusy(true);setError("");
    try {await work();}catch(e){setStatus("");setError(e instanceof Error?e.message:"Could not finish Word import.");}
    finally {lock.current=false;setBusy(false);}
  }
  async function extract() {
    await run(async()=>{
      const code=prefix.trim();
      if(!notes || !title.trim() || title.length>200)
        throw new Error("Choose Notes and enter a Packet Title, up to 200 characters.");
      if(code && !/^[A-Za-z0-9][A-Za-z0-9_]{1,15}$/.test(code))
        throw new Error("Packet Code must be 2-16 letters, numbers or underscores, or leave it blank.");
      for(const file of [notes,qa].filter(Boolean) as File[])
        if(!file.name.toLowerCase().endsWith(".docx") || file.size>2097152 || file.size===0)
          throw new Error("Choose DOCX files up to 2 MB each.");
      const auth=await supabase.auth.getSession();
      const signed=auth.data.session;
      if(!signed || signed.user.id!==profile?.id)throw new Error("Sign in again before uploading.");
      const uid=signed.user.id;
      const batch=crypto.randomUUID();
      setStatus("Uploading private originals…");
      for(const [kind,file] of [["notes",notes],["qa",qa]] as const) {
        if(!file)continue;
        const uploaded=await supabase.storage.from("official-import-sources").upload(uid+"/"+batch+"/"+kind+".docx",file,
          {contentType:MIME,upsert:false});
        if(uploaded.error)throw new Error("Private Word upload failed. Apply the Word import storage migration. "+uploaded.error.message);
      }
      setStatus("Extracting Word documents…");
      const result=await fetch("/api/word-import",{method:"POST",cache:"no-store",
        headers:{"Content-Type":"application/json","Authorization":"Bearer "+signed.access_token},
        body:JSON.stringify({batch_id:batch,program_id:program,workbook_title:title.trim(),code_prefix:code,
          notes_name:notes.name,qa_name:qa?.name??null}),signal:AbortSignal.timeout(90000)});
      if(!result.headers.get("content-type")?.includes("application/json"))
        throw new Error("Word extraction server is not running. Use the deployed site, or the local Word preview server.");
      const extracted=await result.json();
      if(!result.ok)throw new Error(extracted.error??"Word extraction failed.");
      if(owner.current!==uid)return;
      if(extracted.format!=="myscp.word-extraction.v1" || !Array.isArray(extracted.documents) || !Array.isArray(extracted.proposals))
        throw new Error("Unexpected extraction response.");
      setPrefix(extracted.code_prefix);setData(extracted);setChunks(extracted.proposals);setLinks([]);setSelected(0);
      setSourceRequest({batch_id:batch,program_id:program,workbook_title:title.trim(),code_prefix:extracted.code_prefix,
        notes_name:notes.name,qa_name:qa?.name??null});
      setAiRequestId(null);setAiSuggestion(null);setAiExpanded(false);setBeforeAi(null);
      setTurns([]);setRefineAttempt(null);setRefineText("");setRefineBase("draft");setRefineOpen(false);
      setStatus("Private extraction ready. No official content has been imported.");
    });
  }
  const current=chunks[selected];
  const doc=data?.documents.find(d=>d.kind===current?.kind);
  const errors=data?validateWordChunks(data,chunks,links):[];
  async function analyze(newAttempt=false) {
    if(!data || !sourceRequest)return;
    if((!aiRequestId || newAttempt) && !window.confirm(
      "Send the extracted official Notes, Q&A and footnotes to Google Gemini for analysis? Use a Google project on Free Tier with no billing attached. " +
      "Google may use free-tier submissions for product improvement and human review. " +
      "Pilot limits: three attempts per admin and five shared per UTC day. There is no paid-provider fallback; quota errors stop analysis. " +
      "Suggestions will not replace your edits or publish anything until you apply and approve them."))return;
    await run(async()=>{
      const auth=await supabase.auth.getSession();
      const signed=auth.data.session;
      if(!signed || signed.user.id!==profile?.id)throw new Error("Sign in again before requesting AI analysis.");
      const id=newAttempt || !aiRequestId?crypto.randomUUID():aiRequestId;
      setAiRequestId(id);
      setStatus("Checking AI analysis…");
      const response=await fetch("/api/word-import",{method:"POST",cache:"no-store",
        headers:{"Content-Type":"application/json","Authorization":"Bearer "+signed.access_token},
        body:JSON.stringify({...sourceRequest,action:"suggest",request_id:id}),signal:AbortSignal.timeout(90000)});
      if(!response.headers.get("content-type")?.includes("application/json"))throw new Error("Open the Word import through the local preview server or deployed site.");
      const value=await response.json();
      if(!response.ok)throw new Error(value.error??"AI analysis failed. Your edits were kept.");
      if(owner.current!==signed.user.id)return;
      setAiSuggestion(readWordAiSuggestion(data,value));
      setRefineBase("proposal");
      setAiExpanded(true);
      setStatus("AI suggestions ready for review. Your current chunking has not changed.");
    });
  }
  async function refine(retry=false) {
    if(!data || !sourceRequest || (!retry && !refineText.trim()))return;
    if(!retry && !window.confirm(AI_CONSENT))return;
    await run(async()=>{
      const baseline=refineBase==="proposal" && aiSuggestion?aiSuggestion:{chunks,links};
      const attempt=retry?refineAttempt:{
        id:crypto.randomUUID(),instruction:refineText.trim(),
        current_plan:wordRefinementPlan(baseline.chunks,baseline.links),
        history:turns.filter(t=>t.reply && !t.failed).slice(-4).map(t=>({request:t.request,reply:t.reply}))
      };
      if(!attempt)throw new Error("No previous refinement request.");
      if(validateWordChunks(data,attempt.current_plan.chunks,attempt.current_plan.links).length)
        throw new Error("Resolve the current boundary and link checks before refining.");
      const auth=await supabase.auth.getSession(),signed=auth.data.session;
      if(!signed || signed.user.id!==profile?.id)throw new Error("Sign in again before requesting refinement.");
      setRefineAttempt(attempt);
      setTurns(old=>[...old.filter(t=>t.id!==attempt.id),{id:attempt.id,request:attempt.instruction,reply:"",failed:false}].slice(-8));
      setStatus("Checking AI refinement...");
      try {
        const response=await fetch("/api/word-import",{method:"POST",cache:"no-store",
          headers:{"Content-Type":"application/json","Authorization":"Bearer "+signed.access_token},
          body:JSON.stringify({...sourceRequest,action:"refine",request_id:attempt.id,
            instruction:attempt.instruction,current_plan:attempt.current_plan,history:attempt.history}),
          signal:AbortSignal.timeout(90000)});
        if(!response.headers.get("content-type")?.includes("application/json"))
          throw new Error("Open Word Import through the local preview server or deployed site.");
        const value=await response.json();
        if(!response.ok)throw new Error(value.error??"Refinement failed. Your draft was kept.");
        if(owner.current!==signed.user.id)return;
        const proposal=readWordAiSuggestion(data,value);
        if(!proposal.refinement)throw new Error("Unexpected refinement response.");
        setAiSuggestion(proposal);setAiExpanded(true);setRefineBase("proposal");
        setTurns(old=>old.map(t=>t.id===attempt.id?{...t,reply:proposal.reply!,failed:false}:t));
        if(!retry)setRefineText("");
        setStatus("Refined proposal ready. Your draft has not changed.");
      }catch(e){
        if(owner.current===signed.user.id)setTurns(old=>old.map(t=>t.id===attempt.id?{...t,failed:true}:t));
        throw e;
      }
    });
  }
  function applyAi() {
    if(!data || !aiSuggestion || data.analysis?.id===aiSuggestion.audit.id || !window.confirm("Replace the current boundaries, titles, summaries and Q&A links with these AI suggestions? Original text remains unchanged."))return;
    setBeforeAi({chunks,links,analysis:data.analysis});
    const kept=keepWordAiWeeks(aiSuggestion.chunks,chunks);
    setChunks(kept.chunks);setLinks(aiSuggestion.links);setSelected(0);setSplit("");
    setData({...data,analysis:aiSuggestion.audit});
    setAiExpanded(false);
    setRefineBase("draft");
    setStatus("AI suggestions applied to this unsaved draft. Review each chunk before importing."+
      (kept.conflicts?" "+kept.conflicts+" chunks span conflicting Shiur/week assignments; their weeks were left blank.":""));
  }
  function update(patch:Partial<WordChunk>) {
    if(!current)return;
    setError("");
    setChunks(old=>old.map((c,i)=>i===selected?{...c,...patch}:
      patch.sectionTitle!==undefined && c.kind===current.kind && c.section===current.section?{...c,sectionTitle:patch.sectionTitle}:c));
    if(patch.code)setLinks(old=>old.map(l=>({note:l.note===current.code?patch.code!:l.note,qa:l.qa===current.code?patch.code!:l.qa})));
  }
  function splitChunk() {
    const at=Number(split);
    if(!current || !Number.isInteger(at) || at<=current.start || at>current.end) {setError("Split at a paragraph inside this chunk, after its first paragraph.");return;}
    let n=2,code=current.code+"_2";
    while(chunks.some(c=>c.code===code)){n++;code=current.code+"_"+n;}
    const extra={...current,code,start:at,title:current.title+" (continued)",summary:"",
      questionEnd:current.kind==="qa"?at:null};
    setChunks(old=>old.flatMap((c,i)=>i===selected?[{...c,end:at-1},extra]:[c]));setSplit("");
  }
  async function review() {
    await run(async()=>{
      if(!data)return;
      const uid=profile?.id;
      setStatus("Preparing images and review package…");
      const pkg=await buildWordPackage(data,chunks,links,rasterizeWordTable);
      if(owner.current!==uid || session?.user.id!==uid)return;
      setTemporary({package:pkg,filename:prefix+"_Word_Review.myscp.json"});
      router.push("/import-review");
    });
  }
  function previewHtml() {
    if(!doc || !current)return "";
    const units=allSource?doc.units:doc.units.filter(u=>u.paragraph>=current.start && u.paragraph<=current.end);
    const footnotes=wordFootnotes(doc,units.flatMap(u=>u.blocks));
    return '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:16px;color:#152238;background:white;font:15px Arial,sans-serif} .p{border-bottom:1px solid #e5eaf0;padding:12px 0}.num{font:12px Arial;color:#54657b;margin-bottom:6px}img{max-width:100%}</style></head><body>'+
      units.map(u=>'<section class="p"><div class="num">Paragraph '+u.paragraph+'</div>'+
        u.blocks.map(b=>"rows" in b?wordTableHtml(b):renderRichDocument({version:1,language:"en",blocks:[b as ImportBlock],footnotes:[]})).join("")+"</section>").join("")+
      renderRichDocument({version:1,language:"en",blocks:[],footnotes})+"</body></html>";
  }
  if(profile?.role!=="global_admin" || session?.user.id!==profile.id)return null;
  return <main className="word-import">
    <style>{CSS + AI_CSS + REFINE_CSS + '@media(max-width:800px){.word-import .source{flex:0 0 600px}}'}</style>
    <header><div><h1>Word Import</h1><span className="muted">Private draft · English official material</span></div>
      <button aria-label="Global Admin" disabled={busy} onClick={()=>{
        if(!data || window.confirm("Leave these unsaved boundaries and links?"))router.push("/(tabs)/global-admin");
      }}><Ionicons name="arrow-back" size={17}/> Global Admin</button></header>
    <section className="upload">
      <label>Learning program<select disabled={!!data||busy} value={program} onChange={e=>setProgram(e.target.value)}>
        {available.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
      <label>Packet Title<input disabled={!!data||busy} value={title} maxLength={200} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Packet Code<input disabled={!!data||busy} value={prefix} maxLength={16} placeholder="Auto"
        title="Leave blank to suggest an unused packet code." onChange={e=>setPrefix(e.target.value)}/></label>
      <label>Notes (.docx)<input disabled={!!data||busy} type="file" accept=".docx" onChange={e=>setNotes(e.target.files?.[0]??null)}/></label>
      <label>Q&amp;A (.docx, optional)<input disabled={!!data||busy} type="file" accept=".docx" onChange={e=>setQa(e.target.files?.[0]??null)}/></label>
      {!data?<button aria-label="Extract Word" className="primary" disabled={busy} onClick={extract}><Ionicons name="cloud-upload-outline" size={18}/> Extract Word</button>:
        <button disabled={busy} onClick={()=>{if(window.confirm("Discard these unsaved boundaries and links? Private originals remain stored.")){
          setData(null);setChunks([]);setLinks([]);setStatus("");setError("");
          setSourceRequest(null);setAiRequestId(null);setAiSuggestion(null);setAiExpanded(false);setBeforeAi(null);}}}>Start Over</button>}
    </section>
    {status && <p role="status" className="notice">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {data && <>
      <section className="ai-tools" aria-label="AI chunk suggestions">
        <div className="ai-actions">
          <button aria-label={aiRequestId?"Check AI Analysis":"Suggest Chunks with AI"} disabled={busy || data.documents.some(d=>d.blockers.length>0)} onClick={()=>analyze()}>
            <span aria-hidden="true"><Ionicons name="sparkles-outline" size={18}/></span>{aiRequestId?"Check AI Analysis":"Suggest Chunks with AI"}</button>
          {aiRequestId && !aiSuggestion && <button disabled={busy} onClick={()=>analyze(true)}>New AI Analysis</button>}
          {beforeAi && <button disabled={busy} onClick={()=>{
            if(!window.confirm("Restore the chunking from before Apply? Any edits since Apply will be replaced."))return;
            setChunks(beforeAi.chunks);setLinks(beforeAi.links);setData({...data,analysis:beforeAi.analysis});setBeforeAi(null);setSelected(0);setRefineBase("draft");
            setStatus("Previous chunking restored. Nothing was published.");
          }}>Restore Previous Chunking</button>}
        </div>
        {refineOpen && <section className="refine-panel" aria-label="Packet refinement">
          <div className="refine-log" role="log" aria-label="Refinement conversation">{turns.map(t=><div key={t.id}>
            <strong>You</strong><p>{t.request}</p><strong>AI</strong><p>{t.failed?"Request failed. Draft unchanged.":t.reply||"Waiting for proposal..."}</p>
          </div>)}</div>
          <label>Refine<select disabled={busy} value={refineBase} onChange={e=>setRefineBase(e.target.value as "draft"|"proposal")}>
            <option value="draft">Current draft</option><option value="proposal" disabled={!aiSuggestion}>Latest AI proposal</option>
          </select></label>
          <label>Refinement request<textarea aria-label="Refinement request" disabled={busy} value={refineText} maxLength={2000} rows={3}
            placeholder="Split Section H into more topic-based chunks, keeping each case with its resolution."
            onChange={e=>setRefineText(e.target.value)}/></label>
          <div className="ai-actions"><span className="muted">{refineText.length}/2000</span>
            <button className="primary" disabled={busy||!refineText.trim()} onClick={()=>refine()}>Send Refinement</button>
            {refineAttempt && <button disabled={busy} title="Retry the same saved request, without creating a new attempt." onClick={()=>refine(true)}>Check Last Request</button>}
            {!!turns.length && <button disabled={busy} onClick={()=>{if(window.confirm("Clear this conversation? Your draft and proposal will remain.")){
              setTurns([]);setRefineAttempt(null);
            }}}>Clear Conversation</button>}
          </div>
        </section>}
        {aiSuggestion && <details open={aiExpanded} onToggle={event=>setAiExpanded(event.currentTarget.open)}><summary>AI proposal · {aiSuggestion.chunks.filter(c=>c.kind==="notes").length} Notes chunks · {aiSuggestion.links.length} Q&amp;A links</summary>
          {aiSuggestion.refinement && <p>{aiSuggestion.reply}</p>}
          {aiSuggestion.refinement?<div className="ai-compare">{[{name:"Current draft",items:chunks},{name:"Proposed",items:aiSuggestion.chunks}].map(side=><section key={side.name}>
            <h2>{side.name} · {side.items.length} chunks</h2><div className="ai-proposals">{side.items.map(c=><div key={c.code}>
              <strong>{c.code} · {c.title}</strong><span>Paragraphs {c.start}-{c.end}</span><p>{c.summary}</p></div>)}</div>
          </section>)}</div>:<div className="ai-proposals">{aiSuggestion.chunks.map(c=><div key={c.code}>
            <strong>{c.code} · {c.title}</strong><span>¶ {c.start}–{c.end}</span><p>{c.summary}</p></div>)}</div>
          }
          {aiSuggestion.warnings.map((w,i)=><p key={i} className="ai-warning">{w}</p>)}
          <div className="ai-actions"><span className="muted">Gemini · {aiSuggestion.audit.model} · {aiSuggestion.usage.cached?"Saved result; no new model request":"Free-tier project required"} · Usage {aiSuggestion.usage.input_tokens??"—"} in / {aiSuggestion.usage.output_tokens??"—"} out</span>
            <button className="primary" disabled={busy||data.analysis?.id===aiSuggestion.audit.id} onClick={applyAi}>{data.analysis?.id===aiSuggestion.audit.id?"Applied":"Apply AI Suggestions"}</button></div>
        </details>}
      </section>
      <details className="checks"><summary>{data.documents.reduce((n,d)=>n+d.footnotes.length,0)} footnotes · {chunks.length} proposed chunks · Extraction checks</summary>
        {data.documents.map(d=><div key={d.kind}><strong>{d.filename}</strong>{[...d.blockers,...d.warnings].map((m,i)=><p key={i}>{m}</p>)}</div>)}
      </details>
      <div className="workspace">
        <nav aria-label="Proposed chunks">{(["notes","qa"] as const).map(kind=><div key={kind}><h2>{kind==="notes"?"Review Notes":"Q&A"}</h2>
          {chunks.map((c,i)=>c.kind===kind && <button disabled={busy} aria-pressed={selected===i} className={selected===i?"chosen":""} key={i}
            onClick={()=>{setSelected(i);setSplit("");}}><strong>{c.code}</strong><span>{c.title}</span><small>¶ {c.start}–{c.end}</small></button>)}</div>)}</nav>
        <section className="editor">
          {current && <fieldset disabled={busy}><legend>{current.code}</legend>
            <div className="fields"><label>Chunk code<input value={current.code} onChange={e=>update({code:e.target.value})}/></label>
              <label>Section key<input value={current.section} onChange={e=>update({section:e.target.value})}/></label>
              <label className="wide">Section title<input value={current.sectionTitle} onChange={e=>update({sectionTitle:e.target.value})}/></label>
              <label className="wide">Chunk title<input value={current.title} onChange={e=>update({title:e.target.value})}/></label>
              <label className="wide">Summary (optional)<textarea value={current.summary} rows={2} onChange={e=>update({summary:e.target.value})}/></label>
              <label>First paragraph<input type="number" min={1} value={current.start} onChange={e=>update({start:Number(e.target.value)})}/></label>
              <label>Last paragraph<input type="number" min={1} value={current.end} onChange={e=>update({end:Number(e.target.value)})}/></label>
              {current.kind==="qa" && <label>Last question paragraph<input type="number" value={current.questionEnd??""}
                onChange={e=>update({questionEnd:Number(e.target.value)})}/></label>}
              <label>Shiur / week (optional)<input type="number" min={1} max={999} value={current.shiur??""}
                onChange={e=>update({shiur:e.target.value?Number(e.target.value):null})}/></label>
            </div>
            <div className="actions"><label>Split before paragraph<input type="number" value={split} onChange={e=>setSplit(e.target.value)}/></label>
              <button aria-label="Split" onClick={splitChunk}><Ionicons name="cut-outline" size={16}/> Split</button>
              <button aria-label="Remove" title="Remove boundary; source coverage will be checked" onClick={()=>{
                setLinks(old=>old.filter(l=>l.note!==current.code && l.qa!==current.code));
                setChunks(old=>old.filter((_,i)=>i!==selected));setSelected(Math.max(0,selected-1));
              }}><Ionicons name="trash-outline" size={16}/> Remove</button></div>
            <details open><summary>{current.kind==="notes"?"Linked official questions":"Linked Review Notes"}</summary>
              <div className="link-list">{chunks.filter(c=>c.kind!==current.kind).map(c=>{
                const l=current.kind==="notes"?{note:current.code,qa:c.code}:{note:c.code,qa:current.code};
                const checked=links.some(x=>x.note===l.note && x.qa===l.qa);
                return <label key={c.code} className="check"><input type="checkbox" checked={checked} onChange={()=>
                  setLinks(old=>checked?old.filter(x=>!(x.note===l.note && x.qa===l.qa)):[...old,l])}/><span>{c.code} · {c.title}</span></label>;
              })}</div>
            </details>
          </fieldset>}
        </section>
        <section className="source"><div className="source-head"><h2>Original extracted material</h2>
          <label className="check"><input type="checkbox" checked={allSource} onChange={e=>setAllSource(e.target.checked)}/>All paragraphs</label></div>
          <iframe title="Word source preview" sandbox="" srcDoc={previewHtml()}/>
        </section>
      </div>
      <footer>{errors.length?<details><summary className="error">{errors.length} checks need attention</summary>{errors.slice(0,25).map((e,i)=><p key={i}>{e}</p>)}</details>:<span>Boundaries and links validated</span>}
        <button aria-label="Open Import Review" className="primary" disabled={busy||errors.length>0} onClick={review}><Ionicons name="eye-outline" size={18}/> Open Import Review</button></footer>
    </>}
  </main>;
}
const REFINE_CSS='.word-import .refine-panel{display:grid;gap:10px;padding:12px 0}.word-import .refine-log{max-height:210px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}.word-import .refine-log:empty{display:none}.word-import .refine-log>div{border-bottom:1px solid #d7e0ed;padding:8px 0}.word-import .refine-log p{margin:4px 0 10px}.word-import .refine-panel select{max-width:260px}.word-import .ai-compare{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}.word-import .ai-compare section{min-width:0;overflow-wrap:anywhere}.word-import .ai-compare h2{margin:12px 0 0}.word-import .ai-compare .ai-proposals{max-height:260px}@media(max-width:600px){.word-import .ai-compare{grid-template-columns:minmax(0,1fr)}}';
const CSS = '.word-import{height:100dvh;overflow:auto;background:#f6f8fb;color:#172339;font:14px Arial,sans-serif;letter-spacing:0;box-sizing:border-box;padding:16px;display:flex;flex-direction:column;gap:12px}.word-import *{box-sizing:border-box}.word-import header{display:flex;justify-content:space-between;align-items:center;gap:12px}.word-import h1{font-size:23px;margin:0 0 4px}.word-import h2{font-size:14px;margin:0 0 10px}.word-import .muted{color:#52657e;font-size:12px}.word-import button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:38px;border:1px solid #ced8e6;background:white;color:#233652;padding:8px 12px;border-radius:6px;font:600 13px Arial;cursor:pointer}.word-import button:hover{background:#edf3ff}.word-import button:focus-visible,.word-import input:focus-visible,.word-import select:focus-visible{outline:2px solid #315df1;outline-offset:2px}.word-import button:disabled{opacity:.55;cursor:default}.word-import .primary{background:#315df1;color:white;border-color:#315df1}.word-import .primary:hover{background:#204ad9}.word-import .upload{display:flex;align-items:end;flex-wrap:wrap;gap:12px;border-bottom:1px solid #d7e0ed;padding-bottom:12px}.word-import label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;min-width:0}.word-import input,.word-import select,.word-import textarea{width:100%;min-height:35px;border:1px solid #c8d3e3;border-radius:4px;background:#fff;color:#172339;padding:7px;font:14px Arial;letter-spacing:0}.word-import input[type=file]{max-width:240px;font-size:12px}.word-import .upload label:nth-child(3){width:100px}.word-import .notice{margin:0;color:#20694d}.word-import .error{color:#ac263e;white-space:pre-line;margin:0}.word-import .checks{font-size:12px}.word-import summary{cursor:pointer;font-weight:600;padding:6px 0}.word-import .workspace{display:grid;grid-template-columns:180px 310px minmax(0,1fr);min-height:450px;flex:1;gap:12px}.word-import nav,.word-import .editor{overflow:auto;min-height:0}.word-import nav button{width:100%;display:flex;align-items:start;flex-direction:column;text-align:left;margin-bottom:6px;font-weight:400}.word-import nav button span{line-height:1.35}.word-import nav button small{color:#536881}.word-import nav .chosen{border-color:#315df1;background:#edf2ff;box-shadow:inset 3px 0 #315df1}.word-import fieldset{border:0;padding:0;margin:0}.word-import legend{font-size:15px;font-weight:700;margin-bottom:8px}.word-import .fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}.word-import .wide{grid-column:1/-1}.word-import .actions{display:flex;align-items:end;gap:6px;margin:14px 0}.word-import .actions label{width:110px}.word-import .source{display:flex;flex-direction:column;min-height:0;border:1px solid #d3deed;background:white;border-radius:6px;overflow:hidden}.word-import .source-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid #dde5f0}.word-import .source h2{margin:0}.word-import iframe{border:0;width:100%;flex:1;min-height:350px;background:white}.word-import .check{flex-direction:row;align-items:center;font-weight:400;line-height:1.5}.word-import .check input{width:16px;height:16px;min-height:16px;flex-shrink:0}.word-import .link-list{max-height:210px;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:6px 0}.word-import footer{display:flex;justify-content:space-between;gap:12px;align-items:center;border-top:1px solid #d4deeb;padding-top:10px}.word-import footer details{max-height:150px;overflow:auto}@media(max-width:1100px){.word-import .workspace{grid-template-columns:150px 260px minmax(0,1fr)}}@media(max-width:800px){.word-import .workspace{display:flex;flex-direction:column;min-height:0;flex:none}.word-import nav{max-height:180px}.word-import .editor{max-height:none}.word-import .source{height:600px}.word-import .upload label{flex:1 1 150px}.word-import header h1{font-size:20px}.word-import footer{position:sticky;bottom:-16px;background:#f6f8fb;padding:10px 0}.word-import footer button{flex-shrink:0}}';
