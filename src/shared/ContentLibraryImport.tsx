import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Platform, ScrollView, Switch, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import { toByteArray } from "base64-js";
import { supabase } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { useAuthState } from "../state/AuthState";
import { useAppState } from "../state/AppState";
import { Button, Card, FilterChip, MetaText, Pill, Row, SectionTitle, StatusBanner, styles } from "./components";
import { ImportDocument } from "./ImportDocument";
import { CONTENT_PACKAGE_LIMIT, CONTENT_PACKAGE_TEMPLATE, ContentImportDraft, ContentImportListItem,
  ContentImportPlan, ContentPackage, parseContentPackage, previewContentDocument } from "./contentPackage";

type Request = (args: {action: string; targetId?: string; package?: ContentPackage; expectedHash?: string}) => Promise<unknown>;
async function request(args: Parameters<Request>[0]) {
  const result = await supabase.rpc("content_library_import", {
    action:args.action,target_id:args.targetId ?? null,package:(args.package ?? null) as unknown as Json,expected_hash:args.expectedHash ?? null
  });
  if (result.error) throw new Error(result.error.code === "PGRST202"
    ? "Content import is not installed in Supabase yet. Apply the content-library-import migration." : result.error.message);
  return result.data;
}

export async function contentImportImageBytes(blob: Blob):Promise<Uint8Array> {
  if(typeof blob.arrayBuffer==="function")return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error("Could not verify an existing image."));
    reader.onload=()=>{
      if(typeof reader.result!=="string" || !reader.result.includes(","))return reject(new Error("Invalid image data."));
      resolve(toByteArray(reader.result.slice(reader.result.indexOf(",")+1)));
    };
    reader.readAsDataURL(blob);
  });
}

export async function uploadContentImportImages(pkg: ContentPackage) {
  const bucket = supabase.storage.from("official-learning-materials");
  for (const asset of pkg.assets) {
    const bytes = new Uint8Array(toByteArray(asset.base64));
    const existing = await bucket.download(asset.storagePath);
    if (!existing.error && existing.data) {
      const found = await contentImportImageBytes(existing.data);
      if (found.length !== bytes.length || !found.every((value,index) => value === bytes[index]))
        throw new Error("An existing image has a different checksum. Nothing was overwritten.");
    } else {
      const result = await bucket.upload(asset.storagePath,bytes.buffer,{contentType:asset.contentType,upsert:false,cacheControl:"3600"});
      if (result.error) throw new Error("Image upload did not complete. Retry safely: " + result.error.message);
    }
  }
}

export function ContentLibraryImport() {
  const { profile } = useAuthState();
  const { refresh } = useAppState();
  if (profile?.role !== "global_admin") return null;
  return <ContentLibraryImportTool request={request} uploadImages={uploadContentImportImages} refresh={refresh} />;
}

function confirmImport(pkg: ContentPackage, plan: ContentImportPlan) {
  const message = `Add ${plan.new_count} chunks and ${plan.new_links} links to ${pkg.workbook_title} (${pkg.program_id})? Existing material will not be replaced. This does not publish a packet to any chaburah.`;
  if (Platform.OS === "web") return Promise.resolve(window.confirm(message));
  return new Promise<boolean>(resolve => Alert.alert("Approve Official Material?",message,[
    {text:"Cancel",style:"cancel",onPress:()=>resolve(false)},{text:"Import",onPress:()=>resolve(true)}
  ],{cancelable:true,onDismiss:()=>resolve(false)}));
}

export function ContentLibraryImportTool({request,uploadImages,refresh}: {
  request: Request; uploadImages:(pkg: ContentPackage)=>Promise<void>; refresh:()=>Promise<unknown>;
}) {
  const [pkg,setPackage] = useState<ContentPackage | null>(null);
  const [filename,setFilename] = useState("");
  const [draft,setDraft] = useState<{id:string;package_hash:string;status:string} | null>(null);
  const [recent,setRecent] = useState<ContentImportListItem[]>([]);
  const [plan,setPlan] = useState<ContentImportPlan | null>(null);
  const [selected,setSelected] = useState("");
  const [reviewed,setReviewed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [tone,setTone] = useState<"info" | "error" | "success">("info");
  const locked = useRef(false);
  const previewDoc = useMemo(()=>pkg && selected ? previewContentDocument(pkg,selected) : null,[pkg,selected]);
  const current = pkg?.chunks.find(c=>c.chunk_code===selected);
  const imported = draft?.status === "imported";
  useEffect(()=>{
    let active=true;
    void request({action:"list"}).then(data=>{if(active)setRecent(data as ContentImportListItem[]);})
      .catch(error=>{if(active){setTone("error");setMessage(error instanceof Error?error.message:"Could not load import drafts.");}});
    return ()=>{active=false;};
  },[request]);
  async function run(work:()=>Promise<void>) {
    if(locked.current)return;
    locked.current=true;setBusy(true);setMessage("");setTone("info");
    try {await work();}
    catch(error){setPlan(null);setTone("error");setMessage(error instanceof Error?error.message:"Import could not be confirmed. Check the library before retrying.");}
    finally {locked.current=false;setBusy(false);}
  }
  function load(value:ContentPackage,name:string) {
    setPackage(value);setFilename(name);setSelected(value.chunks[0].chunk_code);setReviewed(false);setPlan(null);setDraft(null);
  }
  async function updateList() {setRecent(await request({action:"list"}) as ContentImportListItem[]);}
  async function chooseFile() {
    await run(async()=>{
      const result=await DocumentPicker.getDocumentAsync({type:["application/json","text/plain"],multiple:false,copyToCacheDirectory:true});
      if(result.canceled)return;
      setPackage(null);setDraft(null);setPlan(null);setReviewed(false);setFilename("");
      const asset=result.assets[0];
      if(!asset.name.toLowerCase().endsWith(".json") || (asset.size??0)>CONTENT_PACKAGE_LIMIT)throw new Error("Choose a JSON package of 12 MB or less.");
      const text=Platform.OS==="web" && asset.file ? await asset.file.text()
        : Platform.OS==="web" ? await (await fetch(asset.uri)).text()
        : await FileSystem.readAsStringAsync(asset.uri,{encoding:FileSystem.EncodingType.UTF8});
      load(parseContentPackage(text),asset.name);
    });
  }
  async function openDraft(id:string) {
    await run(async()=>{
      const saved=await request({action:"get",targetId:id}) as ContentImportDraft;
      load(parseContentPackage(JSON.stringify(saved.package)),saved.package.workbook_title);
      setDraft({id:saved.id,package_hash:saved.package_hash,status:saved.status});
      if(saved.status==="imported" && saved.receipt)setPlan(saved.receipt);
    });
  }
  async function saveOrCheck(save:boolean) {
    if(!pkg)return;
    await run(async()=>{
      if(save) {
        const result=await request({action:"save",package:pkg}) as {id:string;package_hash:string;status:string;plan:ContentImportPlan};
        setDraft({id:result.id,package_hash:result.package_hash,status:result.status});setPlan(result.plan);
        setMessage("Draft saved. Nothing has been added to the official library.");
        await updateList();
      } else setPlan(await request(draft?{action:"check",targetId:draft.id}:{action:"validate",package:pkg}) as ContentImportPlan);
    });
  }
  async function approve() {
    if(!pkg || !draft || !plan || plan.conflicts.length || !reviewed || imported)return;
    await run(async()=>{
      if(!(await confirmImport(pkg,plan)))return;
      // Use only the immutable server-saved package for uploads and approval.
      const saved=await request({action:"get",targetId:draft.id}) as ContentImportDraft;
      if(saved.package_hash!==draft.package_hash)throw new Error("Draft changed. Reload it before approving.");
      const checked=await request({action:"check",targetId:draft.id}) as ContentImportPlan;
      if(checked.conflicts.length)throw new Error("Existing material changed: " + checked.conflicts.join(", ") + ". Check the library again.");
      setMessage("Uploading approved images...");
      await uploadImages(parseContentPackage(JSON.stringify(saved.package)));
      let receipt:ContentImportPlan;
      try {receipt=await request({action:"approve",targetId:draft.id,expectedHash:draft.package_hash}) as ContentImportPlan;}
      catch(error){
        const recovered=await request({action:"get",targetId:draft.id}).catch(()=>null) as ContentImportDraft | null;
        if(recovered?.status!=="imported" || !recovered.receipt)
          throw new Error("Approval could not be confirmed. Reopen the saved draft before retrying. " + (error instanceof Error?error.message:""));
        receipt=recovered.receipt;
      }
      setPlan(receipt);setDraft({...draft,status:"imported"});setReviewed(false);
      setTone("success");
      setMessage(`Imported ${receipt.new_count} chunks and ${receipt.new_links} links. Existing material was retained.`);
      try {await updateList();await refresh();}
      catch {setMessage("Import completed. Refresh the screen to reload the library.");}
    });
  }
  function downloadTemplate() {
    const url=URL.createObjectURL(new Blob([CONTENT_PACKAGE_TEMPLATE],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="mySCP_Content_Package_Template.json";
    document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <View testID="content-library-import"><Card>
    <SectionTitle icon="library-outline">Official Content Library</SectionTitle>
    <MetaText>Import reviewed Notes, official Q&A and Source Sheets</MetaText>
    <Row>
      <Button icon="cloud-upload-outline" label="Choose JSON Package" variant="secondary" disabled={busy} onPress={chooseFile} />
      {Platform.OS==="web"?<Button icon="download-outline" label="Download Template" variant="ghost" disabled={busy} onPress={downloadTemplate}/>:null}
    </Row>
    <StatusBanner message={message} tone={tone}/>
    {recent.length?<View style={{gap:6}}>
      <MetaText>Recent Imports</MetaText>
      <ScrollView style={{maxHeight:170}} contentContainerStyle={{gap:6}}>
        {recent.map(item=><Row key={item.id}><View style={{flex:1,minWidth:100}}><Text style={styles.body}>{item.workbook}</Text>
          <MetaText>{item.program_id} · {item.status==="imported"?"Imported":"Draft"}</MetaText></View>
          <Button label="Open" variant="secondary" disabled={busy} onPress={()=>openDraft(item.id)}/></Row>)}
      </ScrollView>
    </View>:null}
    {pkg?<View style={{gap:10}}>
      <Text style={styles.body}>{pkg.workbook_title}</Text><MetaText>{pkg.program_id} · English · {filename}</MetaText>
      <Row>{(["notes","qa","source"] as const).map(kind=><Pill key={kind} label={`${pkg.chunks.filter(c=>c.source_type===kind).length} ${kind==="qa"?"Q&A":kind==="source"?"Sources":"Notes"}`}/>)}
        <Pill label={`${pkg.assets.length} images`}/></Row>
      <ScrollView style={{maxHeight:150}} contentContainerStyle={{flexDirection:"row",flexWrap:"wrap",gap:6}}>
        {pkg.chunks.map(c=><FilterChip key={c.chunk_code} label={c.chunk_code} selected={selected===c.chunk_code}
          onPress={()=>setSelected(c.chunk_code)}/>)}
      </ScrollView>
      {current && previewDoc?<View style={{gap:6}}>
        <SectionTitle>{current.chunk_title}</SectionTitle><MetaText>{current.section_key} · {current.section_title}{current.official_shiur_number?` · Shiur ${current.official_shiur_number}`:""}</MetaText>
        {current.chunk_summary?<MetaText>{current.chunk_summary}</MetaText>:null}
        <ScrollView style={{maxHeight:420}}><ImportDocument blocks={previewDoc.blocks} footnotes={previewDoc.footnotes} language="en"/></ScrollView>
        <Row>{pkg.links.filter(l=>l.parent===selected).map(l=><Button key={l.related+l.relation_type} label={l.related}
          variant="ghost" onPress={()=>setSelected(l.related)}/>)}</Row>
      </View>:null}
      {plan?<View style={{gap:5}}><MetaText>{plan.new_count} new · {plan.unchanged_count} identical · {plan.new_links} new links</MetaText>
        {plan.conflicts.length?<StatusBanner tone="error" message={`Import blocked. Existing material differs: ${plan.conflicts.join(", ")}`}/>:null}</View>:null}
      {!imported?<Row><Switch accessibilityLabel="I reviewed the text, images and material links" value={reviewed} disabled={busy} onValueChange={setReviewed}/>
        <View style={{flex:1,minWidth:120}}><MetaText>I reviewed the text, images and material links.</MetaText></View></Row>:null}
      <Row>
        <Button label="Save Draft" icon="save-outline" variant="secondary" disabled={busy||!!draft} onPress={()=>saveOrCheck(true)}/>
        <Button label="Check Library" variant="secondary" disabled={busy||imported} onPress={()=>saveOrCheck(false)}/>
        <Button label={busy?"Working...":"Approve & Import"} icon="checkmark-circle-outline"
          disabled={busy||!draft||!plan||!!plan.conflicts.length||!reviewed||imported} onPress={approve}/>
        {draft && !imported?<Button label="Discard Draft" variant="ghost" disabled={busy} onPress={()=>run(async()=>{
          await request({action:"discard",targetId:draft.id});setPackage(null);setDraft(null);setPlan(null);setReviewed(false);await updateList();
        })}/>:null}
      </Row>
    </View>:null}
  </Card></View>;
}
