import { useEffect, useRef, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAuthState } from "../state/AuthState";
import { Button, Card, FormInput, MetaText, Row, SectionTitle, StatusBanner, TextArea, styles } from "./components";
import { BmBody, BmChoices, BmChunkPreview } from "./BeisMidrashControls";
import { BmChunk } from "./beisMidrash";
import { confirmBmDiscard } from "./BeisMidrashEditor";
import { chunkDisplayCode } from "./chunkLabels";

interface ArchiveTopic { batch_id: string; thread_key: string; title: string; messages: number; published_thread_id: string | null }
interface Message { id: string; body: string; include: boolean; use_name: boolean; approved_name?: string | null }
interface Draft { title: string; body: string; category: string; chunk_ids: string[]; messages: Message[] }
interface Contributor { message_id: string; public_alias: number; original_label: string; phone_original: string | null; matched_profile_id: string | null; matched_name: string | null }
interface Review { batch_id: string; thread_key: string; revision: number; draft: Draft; published_thread_id: string | null;
 contributors: Contributor[]; materials: (BmChunk & {tags: string[]})[];
 original: { source_messages: { message_id: string; original_text: string; date: string; time: string }[];
 notes_chunk_suggestions: {code:string}[]; official_qa_suggestions: {code:string}[]; marei_mekomos_suggestions: {source_number:number}[] } }
async function request(action: string,payload: unknown = {}) {
 const {data,error} = await supabase.rpc("bm_archive_review" as never,{action,payload} as never);
 if(error) throw new Error(error.code === "PGRST202" ? "Install the archive review/publish database update first." : error.message);
 return data as unknown;
}
function Check({label,checked,onChange,disabled=false}:{label:string;checked:boolean;onChange:()=>void;disabled?:boolean}) {
 return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{checked,disabled}}
  aria-checked={checked} disabled={disabled} onPress={onChange} style={{paddingVertical:8,flexDirection:"row",gap:9,alignItems:"center",opacity:disabled?0.5:1}}>
  <Ionicons name={checked?"checkbox":"square-outline"} size={22} color="#062A72"/><Text style={[styles.body,{flex:1}]}>{label}</Text>
 </Pressable>;
}
export function BmArchiveReviewAdmin() {
 const {profile}=useAuthState(),router=useRouter();
 const [topics,setTopics]=useState<ArchiveTopic[]>([]),[review,setReview]=useState<Review|null>(null),[draft,setDraft]=useState<Draft|null>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[search,setSearch]=useState("");
 const [contentApproved,setContentApproved]=useState(false),[permissionApproved,setPermissionApproved]=useState(false);
 const [preview,setPreview]=useState<BmChunk|null>(null),[showPublic,setShowPublic]=useState(false),[originals,setOriginals]=useState<Record<string,boolean>>({});
 const lock=useRef(false);
 async function refresh(){setTopics(await request("list") as ArchiveTopic[]);}
 async function run(work:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setMessage("");
  try{await work();}catch(e){setMessage(e instanceof Error?e.message:"Unable to complete review action.");}finally{lock.current=false;setBusy(false);}}
 useEffect(()=>{if(profile?.role==="global_admin")void run(refresh);},[profile?.role]);
 if(profile?.role!=="global_admin")return null;
 const dirty=!!draft&&!!review&&JSON.stringify(draft)!==JSON.stringify(review.draft);
 const published=!!review?.published_thread_id;
 function edit(next:Draft){setDraft(next);setContentApproved(false);setPermissionApproved(false);}
 function load(data:Review){setReview(data);setDraft(data.draft);setContentApproved(false);setPermissionApproved(false);setOriginals({});setShowPublic(false);}
 async function open(t:ArchiveTopic){if(dirty&&!await confirmBmDiscard("Discard unsaved review changes?"))return;
  load(await request("get",{batch_id:t.batch_id,thread_key:t.thread_key}) as Review);}
 async function save(){if(!review||!draft)return;load(await request("save",{batch_id:review.batch_id,thread_key:review.thread_key,revision:review.revision,draft}) as Review);setMessage("Review saved privately. Nothing published.");}
 async function publish(){if(!review||!draft||dirty)return;
  if(!await confirmBmDiscard(`Publish "${draft.title}" with ${draft.messages.filter(m=>m.include).length} messages to the worldwide Beis Midrash for authorized Rabbanim? Phone identifiers and private originals will not be published.`))return;
  const result=await request("publish",{batch_id:review.batch_id,thread_key:review.thread_key,revision:review.revision,content_approved:contentApproved,permission_approved:permissionApproved}) as {thread_id:string};
  setReview({...review,published_thread_id:result.thread_id});await refresh();setMessage("Discussion published. Private attribution records and account matches retained.");}
 const missing=review?[
  ...review.original.notes_chunk_suggestions.filter(l=>!review.materials.some(c=>c.code===l.code)).map(l=>l.code),
  ...review.original.official_qa_suggestions.filter(l=>!review.materials.some(c=>c.code===l.code)).map(l=>l.code),
  ...review.original.marei_mekomos_suggestions.filter(l=>!review.materials.some(c=>c.tags.includes("source:"+l.source_number))).map(l=>"Source "+l.source_number)
 ]:[];
 return <View style={{gap:16}}>
  <StatusBanner message={message} tone="info" />
  <Card><SectionTitle>Archived Discussions</SectionTitle><MetaText>Private reviews only until you publish each discussion. Existing contributor matches are reused.</MetaText>
   <FormInput value={search} onChangeText={setSearch} placeholder="Find a discussion" />
   <Button label="Refresh Archive" variant="secondary" disabled={busy} onPress={()=>void run(refresh)} />
   <ScrollView style={{maxHeight:280}} nestedScrollEnabled><View style={{gap:8}}>{topics.filter(t=>(t.title+" "+t.thread_key).toLowerCase().includes(search.toLowerCase())).map(t=><Row key={t.batch_id+"/"+t.thread_key}>
    <View style={{flex:1,minWidth:180}}><Text style={styles.body}>{t.title}</Text><MetaText>{t.thread_key} - {t.messages} original messages - {t.published_thread_id?"Published":"Private draft"}</MetaText></View>
    <Button label={review?.batch_id===t.batch_id&&review.thread_key===t.thread_key?"Reload Review":"Review"} disabled={busy} variant="secondary" onPress={()=>void run(()=>open(t))} />
   </Row>)}</View></ScrollView>
   {!topics.length&&!busy?<MetaText>No staged archive found. Save the private archive from Global Admin first.</MetaText>:null}
  </Card>
  {review&&draft?<>
   <Card><SectionTitle>{published?"Published Discussion":"Review Discussion"}</SectionTitle>
    <MetaText>Winter 5787 - {review.thread_key}. Private originals and phone identifiers never go into the published discussion.</MetaText>
    {published?<Button label="Open Published Discussion" onPress={()=>router.push({pathname:"/(tabs)/beis-midrash",params:{thread:review.published_thread_id!}})} />:<>
     <FormInput value={draft.title} onChangeText={title=>edit({...draft,title})} placeholder="Discussion title" />
     <TextArea value={draft.body} onChangeText={body=>edit({...draft,body})} placeholder="Editorial introduction" />
     <BmChoices label="Category" value={draft.category} options={[{id:"torah",label:"Other Learning Questions"},{id:"notes",label:"Official Notes"},{id:"questions",label:"Official Questions"}]} onChange={category=>edit({...draft,category})} />
    </>}
   </Card>
   <Card><SectionTitle>Official Material Links</SectionTitle><MetaText>Review proposed connections. Source Sheets link to existing records and images, including source 57.</MetaText>
    {missing.length?<StatusBanner tone="error" message={"Unresolved suggestions (not linked): "+missing.join(", ")} />:null}
    {review.materials.map(c=><Row key={c.id}><View style={{flex:1,minWidth:180}}><Check label={`${c.source_type==="source"?"Source":c.source_type==="qa"?"Question":"Notes"} ${chunkDisplayCode(c.code)} - ${c.title}`} checked={draft.chunk_ids.includes(c.id)} disabled={busy||published}
     onChange={()=>edit({...draft,chunk_ids:draft.chunk_ids.includes(c.id)?draft.chunk_ids.filter(id=>id!==c.id):[...draft.chunk_ids,c.id]})} /></View>
     <Button label={`View ${chunkDisplayCode(c.code)}`} compact variant="secondary" onPress={()=>setPreview(c)} /></Row>)}
   </Card>
   <Card><Row><SectionTitle>Messages &amp; Attribution</SectionTitle><Button label={showPublic?"Edit Review":"Preview Public Text"} variant="secondary" onPress={()=>setShowPublic(v=>!v)} /></Row>
    <MetaText>Named attribution requires an account match and your permission approval. Matching alone does not make a name public.</MetaText>
    <ScrollView style={{maxHeight:620}} nestedScrollEnabled><View style={{gap:18}}>{draft.messages.map((m,index)=>{
     const c=review.contributors.find(c=>c.message_id===m.id),original=review.original.source_messages.find(o=>o.message_id===m.id);
     const display=m.use_name?(m.approved_name||c?.matched_name||"Unmatched contributor"):"Contributor "+c?.public_alias;
     if(showPublic)return m.include?<View key={m.id} style={{gap:6}}><Text style={[styles.body,{fontWeight:"700"}]}>{display}</Text><MetaText>{original?.date} {original?.time} (WhatsApp local time)</MetaText><BmBody text={m.body} /></View>:null;
     return <View key={m.id} style={{gap:8,borderBottomWidth:1,borderBottomColor:"#DDE4F0",paddingBottom:12}}>
      <MetaText>Message {index+1} - {m.id} - {original?.date} {original?.time}</MetaText>
      <MetaText>Private sender: {c?.original_label} {c?.phone_original} - {c?.matched_name?`Matched: ${c.matched_name}`:"Unmatched (can match later)"}</MetaText>
      <Check label="Include this message" checked={m.include} disabled={busy||published} onChange={()=>edit({...draft,messages:draft.messages.map(x=>x.id===m.id?{...x,include:!x.include}:x)})} />
      <Check label="Display matched name (permission required)" checked={m.use_name} disabled={busy||published||!c?.matched_profile_id} onChange={()=>edit({...draft,messages:draft.messages.map(x=>x.id===m.id?{...x,use_name:!x.use_name}:x)})} />
      {published?<BmBody text={m.body}/>:<TextArea value={m.body} onChangeText={body=>edit({...draft,messages:draft.messages.map(x=>x.id===m.id?{...x,body}:x)})} placeholder="Public message text" />}
      <Button label={originals[m.id]?"Hide Private Original":"View Private Original"} variant="ghost" onPress={()=>setOriginals(v=>({...v,[m.id]:!v[m.id]}))} />
      {originals[m.id]?<BmBody text={original?.original_text||""}/>:null}
     </View>;
    })}</View></ScrollView>
   </Card>
   {!published?<Card><SectionTitle>Publication Approval</SectionTitle>
    <MetaText>External URLs/contact details are redacted initially. Originals remain unchanged privately. No native WhatsApp reply-to relationships are invented.</MetaText>
    <Button label={busy?"Working...":"Save Review"} disabled={busy} onPress={()=>void run(save)} />
    {dirty?<MetaText>Save your changes before publishing.</MetaText>:null}
    <Check label="I reviewed public text, displayed authors, and all selected material links" checked={contentApproved} disabled={busy||dirty} onChange={()=>setContentApproved(v=>!v)} />
    <Check label="I have the required SCP/contributor permission to publish this discussion and selected names" checked={permissionApproved} disabled={busy||dirty} onChange={()=>setPermissionApproved(v=>!v)} />
    <Button label="Publish This Discussion" disabled={busy||dirty||!contentApproved||!permissionApproved} onPress={()=>void run(publish)} />
   </Card>:null}
  </>:null}
  {preview?<BmChunkPreview chunk={preview} close={()=>setPreview(null)}/>:null}
 </View>;
}
