import { useState } from "react";
import { useRouter } from "expo-router";
import { Platform, ScrollView, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import { supabase } from "../lib/supabase";
import { useAuthState } from "../state/AuthState";
import { Button, Card, FormInput, MetaText, Row, SectionTitle, StatusBanner, styles } from "./components";
import { confirmBmDiscard } from "./BeisMidrashEditor";

interface Sender { id: string; original_label: string; phone_original: string | null; phone_normalized: string | null;
 matched_name: string | null; matched_email: string | null; message_count: number }
async function request(action: string, payload: unknown = {}) {
 const { data, error } = await supabase.rpc("bm_archive_admin" as never, { action, payload } as never);
 if (error) throw new Error(error.code === "PGRST202" ? "Install the private Beis Midrash archive database update first." : error.message);
 return data as unknown;
}
export function BmArchiveAdmin() {
 const router=useRouter();
 const { profile } = useAuthState();
 const [rows, setRows] = useState<Sender[]>([]), [emails, setEmails] = useState<Record<string,string>>({});
 const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
 if (profile?.role !== "global_admin") return null;
 async function run(work: () => Promise<void>) { if (busy) return; setBusy(true); setMessage("");
  try { await work(); } catch(e) { setMessage(e instanceof Error ? e.message : "Unable to update private archive."); } finally { setBusy(false); } }
 async function refresh() { setRows(await request("list") as Sender[]); }
 async function stage() {
  const picked = await DocumentPicker.getDocumentAsync({ type: ["application/json","text/plain"],copyToCacheDirectory:true });
  if (picked.canceled) return;
  const asset = picked.assets[0];
  if (asset.size && asset.size > 2 * 1024 * 1024) throw new Error("Archive must be 2 MB or smaller.");
  const text = Platform.OS === "web" ? await (await fetch(asset.uri)).text() : await FileSystem.readAsStringAsync(asset.uri);
  if (text.length > 2 * 1024 * 1024) throw new Error("Archive must be 2 MB or smaller.");
  const archive = JSON.parse(text.replace(/^\uFEFF/,""));
  if (!await confirmBmDiscard("Save this archive, including original sender identifiers and messages, privately for Global Admin review? Nothing will appear in Beis Midrash or be published.")) return;
  await request("stage", archive); await refresh(); setMessage("Private archive saved. Nothing published. Contributors can be matched now or after registration.");
 }
 return <Card><SectionTitle icon="lock-closed-outline">Beis Midrash Private Attribution</SectionTitle>
  <MetaText>Global Admin only. Original phone identifiers remain private. Matching does not publish a name or change account permissions.</MetaText>
  <Row><Button label="Save Private Archive JSON" icon="cloud-upload-outline" disabled={busy} onPress={() => void run(stage)} />
   <Button label="Load Contributors" variant="secondary" disabled={busy} onPress={() => void run(refresh)} />
   <Button label="Review & Publish Discussions" icon="eye-outline" variant="secondary" onPress={()=>router.push("/bm-archive-review" as never)} /></Row>
  <StatusBanner message={message} tone="info" />
  <ScrollView style={{maxHeight:480}} nestedScrollEnabled><View style={{gap:16}}>
   {rows.map(s => <View key={s.id} style={{gap:8,borderBottomWidth:1,borderBottomColor:"#DDE4F0",paddingBottom:12}}>
    <Text style={styles.body}>{s.original_label}</Text><MetaText>{s.phone_original || s.phone_normalized || "No phone supplied"} - {s.message_count} messages</MetaText>
    <MetaText>{s.matched_email ? `Matched: ${s.matched_name || "Registered member"} (${s.matched_email})` : "Unmatched - may be linked after registration"}</MetaText>
    <FormInput value={emails[s.id] ?? ""} onChangeText={value => setEmails(v => ({...v,[s.id]:value}))} placeholder="Registered Rabbi email" />
    <Row><Button label="Match Account" disabled={busy || !emails[s.id]?.trim()} onPress={() => void run(async () => {
     if (!await confirmBmDiscard("Link all archived messages from this contributor to the account with this email? Original messages and identifiers will remain unchanged; nothing will be published.")) return;
     await request("match",{sender_id:s.id,email:emails[s.id].trim()}); await refresh(); setMessage("Account linked privately. Nothing published.");
    })} />{s.matched_email ? <Button label="Remove Match" variant="secondary" disabled={busy} onPress={() => void run(async () => {
     if (!await confirmBmDiscard("Remove this private account match? Original messages and sender identifiers will remain stored.")) return;
     await request("unmatch",{sender_id:s.id}); await refresh();
    })} /> : null}</Row>
   </View>)}
  </View></ScrollView>
 </Card>;
}
