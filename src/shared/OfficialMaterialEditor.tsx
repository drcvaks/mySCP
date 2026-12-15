import { useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { supabase } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { useAuthState } from "../state/AuthState";
import { Button, FormInput, MetaText, Pill, Row, SectionTitle, styles } from "./components";
import { Inline } from "./ui";
import { theme } from "./theme";
import { ImportDocument } from "./ImportDocument";
import { OfficialPreviewEditor } from "./OfficialPreviewEditor";
import { materialTextStyle } from "./materialLanguages";
import { chunkDisplayCode } from "./chunkLabels";
import { correctBlock, correctionBlocks, correctSpan, OfficialCorrection, OfficialCorrectionState, OfficialMaterialEntry } from "./officialCorrections";

interface Revision { id: string; edited_at: string; reason: string }
async function request<T>(action: string, targetId?: string, language = "en", payload: unknown = {}): Promise<T> {
  const { data, error } = await supabase.rpc("official_material_editor", { action, target_id: targetId ?? null, selected_language: language, payload: payload as Json });
  if (error?.message === "Keep paragraph structure, numbering, indents, tabs and links unchanged") throw new Error("Direct-preview formatting needs the latest database update: apply 202612140001_official_preview_editing.sql, then try saving again. Your unsaved corrections are still here.");
  if (error) throw new Error(error.code === "PGRST202" ? "Apply the official-material-editor database migration before opening this editor." : error.message);
  return data as T;
}
function confirm(message: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(message));
  return new Promise(resolve => Alert.alert("Official Material", message, [
    { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
    { text: "Continue", onPress: () => resolve(true) }
  ], { cancelable: true, onDismiss: () => resolve(false) }));
}
function Choices({ label, value, choices, onChange, disabled }: { label: string; value: string; choices: { id: string; label: string }[]; onChange: (id: string) => void; disabled: boolean }) {
  return <View style={{ gap: 6 }}><MetaText>{label}</MetaText><ScrollView horizontal contentContainerStyle={{ gap: 6 }}>
    {choices.map(option => <Pressable key={option.id} accessibilityRole="radio" accessibilityLabel={option.label}
      accessibilityState={{ selected: option.id === value, disabled }} disabled={disabled} onPress={() => onChange(option.id)}
      style={[s.choice, option.id === value && s.selected]}><Text style={[s.choiceText, option.id === value && { color: "#FFFFFF" }]}>{option.label}</Text></Pressable>)}
  </ScrollView></View>;
}
export function OfficialMaterialEditor() {
  const { profile } = useAuthState(), router = useRouter(), { width } = useWindowDimensions();
  const navigation = useNavigation();
  const [entries, setEntries] = useState<OfficialMaterialEntry[]>([]), [program, setProgram] = useState("winter-5787"), [workbook, setWorkbook] = useState("");
  const [kind, setKind] = useState("notes"), [language, setLanguage] = useState<"en" | "he">("en"), [search, setSearch] = useState("");
  const [saved, setSaved] = useState<OfficialCorrection | null>(null), [draft, setDraft] = useState<OfficialCorrectionState | null>(null);
  const [blockKey, setBlockKey] = useState(""), [spanIndex, setSpanIndex] = useState(0), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState("");
  const [imageBusy, setImageBusy] = useState(false);
  const [reason, setReason] = useState(""), [acknowledged, setAcknowledged] = useState(false), [history, setHistory] = useState<Revision[]>([]), [showHistory, setShowHistory] = useState(false);
  const [showPreview, setShowPreview] = useState(false), lock = useRef(false);
  const dirty = !!saved && !!draft && JSON.stringify(saved.state) !== JSON.stringify(draft);
  usePreventRemove(dirty || imageBusy, ({ data }) => {
    if (lock.current || imageBusy) return;
    void confirm("Discard your unsaved corrections?").then(ok => { if (ok) navigation.dispatch(data.action); });
  });
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setMessage("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Unable to edit official material."); }
    finally { lock.current = false; setBusy(false); }
  }
  useEffect(() => { if (profile?.role === "global_admin") void run(async () => {
    const rows = await request<OfficialMaterialEntry[]>("list"); setEntries(rows);
    const selected = rows.some(r => r.program_id === program) ? program : rows[0]?.program_id ?? "";
    setProgram(selected); setWorkbook(rows.find(r => r.program_id === selected)?.workbook ?? "");
  }); }, [profile?.role]);
  useEffect(() => {
    if ((!dirty && !imageBusy) || Platform.OS !== "web") return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent); return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty, imageBusy]);
  if (profile?.role !== "global_admin") return null;
  function edit(next: OfficialCorrectionState) { setDraft(next); setAcknowledged(false); }
  function load(next: OfficialCorrection) {
    setSaved(next); setDraft(structuredClone(next.state)); setReason(""); setAcknowledged(false); setHistory([]); setShowHistory(false); setBlockKey("");
  }
  async function discard() { return !dirty || await confirm("Discard your unsaved corrections?"); }
  async function filter(change: () => void) {
    if (busy || imageBusy || !await discard()) return;
    setSaved(null); setDraft(null); setError(""); setMessage(""); setSearch(""); change();
  }
  async function open(entry: OfficialMaterialEntry) {
    if (busy || imageBusy || !await discard()) return;
    void run(async () => load(await request<OfficialCorrection>("get", entry.id, language)));
  }
  async function save() {
    if (!saved || !draft || !dirty || !acknowledged || !reason.trim() || busy || imageBusy) return;
    if (!await confirm(`Save corrections to ${saved.code} (${language === "he" ? "Hebrew" : "English"})? Existing published packets using this language will show the corrected text when reopened. Printed and downloaded copies will not change.`)) return;
    void run(async () => {
      const next = await request<OfficialCorrection>("save", saved.id, language, { state: draft, token: saved.token, reason, acknowledged: true });
      load(next); setEntries(rows => rows.map(row => row.id === saved.id && language === "en" ? { ...row, title: next.state.title } : row));
      setMessage("Corrections saved. Existing links and the other language are unchanged.");
    });
  }
  const programs = [...new Set(entries.map(e => e.program_id))], workbooks = [...new Set(entries.filter(e => e.program_id === program).map(e => e.workbook))];
  const visible = entries.filter(e => e.program_id === program && e.workbook === workbook && e.source_type === kind &&
    (language === "en" || e.has_hebrew) && [e.code, e.title, e.section_title].join(" ").toLowerCase().includes(search.toLowerCase()));
  const blocks = draft?.document ? correctionBlocks(draft.document) : [], selected = blocks.find(b => b.key === blockKey);
  const activeSpan = selected?.block.spans?.[spanIndex];
  const wide = width >= 1050;
  const preview = draft ? <View style={{ gap: 10 }}>
    <SectionTitle>Preview</SectionTitle><Text style={[s.title, materialTextStyle(language)]}>{draft.title}</Text>
    {!!draft.summary && <Text style={[styles.muted, materialTextStyle(language)]}>{draft.summary}</Text>}
    {draft.document ? <ImportDocument blocks={draft.document.blocks} footnotes={draft.document.footnotes} language={language} contentPadding={12} /> : <Text style={styles.body}>{draft.markdown}</Text>}
  </View> : null;
  return <View style={{ gap: 16, minWidth: 0 }}>
    <Inline><Button label="Global Admin" icon="arrow-back" variant="secondary" disabled={busy} onPress={() => { void discard().then(ok => { if (ok) router.push("/(tabs)/global-admin"); }); }} />
      {saved && <Pill label={`${chunkDisplayCode(saved.code)} · ${language === "he" ? "Hebrew" : "English"}`} />}</Inline>
    {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{error}</Text>}
    {!!message && <Text accessibilityRole="alert" style={{ color: theme.colors.success }}>{message}</Text>}
    <View style={s.filters}>
      <Choices label="Learning Program" value={program} choices={programs.map(id => ({ id, label: id.replace(/^(winter|summer)-/, (_, season: string) => season[0].toUpperCase() + season.slice(1) + " ") }))} disabled={busy}
        onChange={id => { void filter(() => { setProgram(id); setWorkbook(entries.find(e => e.program_id === id)?.workbook ?? ""); }); }} />
      <Choices label="Packet" value={workbook} choices={workbooks.map(id => ({ id, label: id }))} disabled={busy} onChange={id => { void filter(() => setWorkbook(id)); }} />
      <Inline><Choices label="Material" value={kind} choices={[{ id: "notes", label: "Notes" }, { id: "qa", label: "Q&A" }]} disabled={busy} onChange={id => { void filter(() => setKind(id)); }} />
        <Choices label="Language" value={language} choices={[{ id: "en", label: "English" }, { id: "he", label: "Hebrew" }]} disabled={busy} onChange={id => { void filter(() => setLanguage(id as "en" | "he")); }} /></Inline>
      <FormInput value={search} onChangeText={setSearch} placeholder="Find a chunk or section" />
      <ScrollView style={{ maxHeight: 210 }} contentContainerStyle={{ gap: 5 }}>
        {visible.map(entry => <Pressable key={entry.id} disabled={busy} accessibilityRole="button" accessibilityLabel={`${chunkDisplayCode(entry.code)} - ${entry.title}`}
          accessibilityState={{ selected: saved?.id === entry.id, disabled: busy }} onPress={() => { void open(entry); }} style={[s.entry, saved?.id === entry.id && s.entrySelected]}>
          <Text style={s.entryTitle}>{chunkDisplayCode(entry.code)} - {entry.title}</Text><MetaText>{entry.section} · {entry.section_title}</MetaText>
        </Pressable>)}
      </ScrollView>
      {!visible.length && <MetaText>{busy ? "Loading material..." : language === "he" ? "No matching Hebrew material is available. English has not been substituted." : "No matching material."}</MetaText>}
    </View>
    {draft && saved ? <>
      <View style={s.warning}><Ionicons name="warning-outline" size={20} color={theme.colors.accentText} /><Text style={[styles.body, { flex: 1 }]}>Corrections also update existing published packets in this language. Printed and downloaded copies stay unchanged.</Text></View>
      {Platform.OS === "web" && draft.document ? <OfficialPreviewEditor value={draft} language={language} sessionKey={`${saved.id}/${saved.language}/${saved.token}`}
        disabled={busy || imageBusy} onChange={edit} onBusyChange={setImageBusy} /> : <View style={{ flexDirection: wide ? "row" : "column", gap: 20, alignItems: "flex-start" }}>
        <View style={{ flex: wide ? 1 : undefined, width: wide ? undefined : "100%", minWidth: 0, gap: 12 }}>
          <SectionTitle>Correction</SectionTitle>
          <FormInput disabled={busy} value={draft.title} onChangeText={title => edit({ ...draft, title })} placeholder="Chunk title" textDirection={language === "he" ? "rtl" : "ltr"} />
          <FormInput disabled={busy} value={draft.summary} onChangeText={summary => edit({ ...draft, summary })} placeholder="Chunk summary" multiline textDirection={language === "he" ? "rtl" : "ltr"} />
          {draft.document ? <>
            <ScrollView style={{ maxHeight: 220 }} contentContainerStyle={{ gap: 4 }}>
              {blocks.map(location => <Pressable key={location.key} accessibilityRole="button" accessibilityLabel={location.label} disabled={busy}
                onPress={() => { setBlockKey(location.key); setSpanIndex(Math.max(0, location.block.spans?.findIndex(span => span.footnote === undefined && !!span.text.trim()) ?? 0)); }} style={[s.entry, blockKey === location.key && s.entrySelected]}>
                <MetaText>{location.label}{location.block.kind === "image" ? " · Image (preserved)" : location.block.marker ? ` · ${location.block.marker}` : ""}</MetaText>
                <Text numberOfLines={2} style={[styles.body, { textAlign: location.block.rtl ? "right" : "left" }]}>{location.block.kind === "image" ? location.block.alt : location.block.spans?.map(span => span.text).join("")}</Text>
              </Pressable>)}
            </ScrollView>
            {selected && selected.block.kind !== "image" ? <View style={{ gap: 10 }}>
              <SectionTitle>{selected.label}</SectionTitle>
              <Inline><Text style={styles.body}>Right to left</Text><Switch accessibilityLabel="Paragraph right to left" disabled={busy} value={!!selected.block.rtl}
                onValueChange={rtl => edit({ ...draft, document: correctBlock(draft.document!, selected, block => ({ ...block, rtl, alignment: rtl ? "right" : "left" })) })} />
                {(["left", "center", "right"] as const).map(alignment => <FormatButton key={alignment} label={`Align ${alignment}`} icon={`format-align-${alignment}`}
                  selected={(selected.block.alignment ?? (selected.block.rtl ? "right" : "left")) === alignment} disabled={busy} onPress={() => edit({ ...draft, document: correctBlock(draft.document!, selected, block => ({ ...block, alignment })) })} />)}
              </Inline>
              <MetaText>Text passage</MetaText>
              <ScrollView style={{ maxHeight: 170 }} contentContainerStyle={{ gap: 3 }}>
                {selected.block.spans?.map((span, index) => span.footnote !== undefined ? <MetaText key={index}>Footnote reference [{span.footnote}] (preserved)</MetaText> :
                  <Pressable key={index} accessibilityRole="button" accessibilityLabel={`Text passage ${index + 1}`} disabled={busy}
                    accessibilityState={{ selected: spanIndex === index }} onPress={() => setSpanIndex(index)} style={[s.entry, spanIndex === index && s.entrySelected]}>
                    <Text numberOfLines={2} style={[styles.body, { fontWeight: span.bold ? "700" : "400", fontStyle: span.italic ? "italic" : "normal",
                      textDecorationLine: span.underline ? "underline" : "none", color: span.color ?? theme.colors.ink, textAlign: selected.block.rtl ? "right" : "left" }]}>{span.text || "(empty)"}</Text>
                  </Pressable>)}
              </ScrollView>
              {activeSpan && activeSpan.footnote === undefined ? <View style={s.run}>
                <Inline>{(["bold", "italic", "underline"] as const).map(format => <FormatButton key={format} label={`${format[0].toUpperCase() + format.slice(1)} text ${spanIndex + 1}`}
                  letter={format === "bold" ? "B" : format === "italic" ? "I" : "U"} format={format} selected={!!activeSpan[format]} disabled={busy}
                  onPress={() => edit({ ...draft, document: correctBlock(draft.document!, selected, block => correctSpan(block, spanIndex, { [format]: !activeSpan[format] })) })} />)}</Inline>
                <TextInput accessibilityLabel={`${selected.label}, text ${spanIndex + 1}`} editable={!busy} multiline value={activeSpan.text}
                  onChangeText={text => edit({ ...draft, document: correctBlock(draft.document!, selected, block => correctSpan(block, spanIndex, { text })) })}
                  style={[s.textInput, { writingDirection: selected.block.rtl ? "rtl" : "ltr", textAlign: selected.block.rtl ? "right" : "left",
                    fontWeight: activeSpan.bold ? "700" : "400", fontStyle: activeSpan.italic ? "italic" : "normal", textDecorationLine: activeSpan.underline ? "underline" : "none", color: activeSpan.color ?? theme.colors.ink }]} />
              </View> : null}
            </View> : null}
          </> : <FormInput disabled={busy} value={draft.markdown ?? ""} onChangeText={markdown => edit({ ...draft, markdown })} placeholder="Legacy Markdown text" multiline />}
          {!wide && <Button label={showPreview ? "Hide Preview" : "Preview"} icon="eye-outline" variant="secondary" onPress={() => setShowPreview(!showPreview)} />}
        </View>
        {(wide || showPreview) && <View style={{ flex: wide ? 1 : undefined, width: wide ? undefined : "100%", minWidth: 0 }}>{preview}</View>}
      </View>}
      <View style={s.footer}>
        <FormInput disabled={busy} value={reason} onChangeText={setReason} placeholder="Reason for correction" />
        <Pressable accessibilityRole="checkbox" accessibilityLabel="I understand existing published packets will also change" accessibilityState={{ checked: acknowledged, disabled: busy }}
          disabled={busy} onPress={() => setAcknowledged(!acknowledged)} style={s.warning}>
          <Ionicons name={acknowledged ? "checkbox" : "square-outline"} size={22} color={theme.colors.primary} />
          <Text style={[styles.body, { flex: 1 }]}>I understand existing published packets will also change.</Text>
        </Pressable>
        <Inline><Button label={busy ? "Working..." : "Save Corrections"} icon="save-outline" disabled={busy || imageBusy || !dirty || !acknowledged || !reason.trim()} onPress={() => { void save(); }} />
          <Button label="Discard Changes" icon="arrow-undo-outline" variant="secondary" disabled={busy || !dirty} onPress={() => { void discard().then(ok => { if (ok) load(saved); }); }} />
          <Button label="Revision History" icon="time-outline" variant="secondary" disabled={busy} onPress={() => { void run(async () => { setHistory(await request<Revision[]>("history", saved.id, language)); setShowHistory(true); }); }} />
          <Button label="Reload" icon="refresh-outline" variant="ghost" disabled={busy} onPress={() => { void discard().then(ok => { if (ok) void run(async () => load(await request<OfficialCorrection>("get", saved.id, language))); }); }} /></Inline>
        {dirty && <MetaText>Unsaved corrections</MetaText>}
      </View>
      {showHistory && <View style={{ gap: 8 }}><SectionTitle>Revision History</SectionTitle><ScrollView style={{ maxHeight: 250 }}>
        {!history.length && <MetaText>No corrections have been saved through this editor yet.</MetaText>}
        {history.map(revision => <View key={revision.id} style={s.entry}><Text style={styles.body}>{new Date(revision.edited_at).toLocaleString()} · {revision.reason}</Text>
          <Button label="Review Previous Version" icon="arrow-undo-outline" compact variant="secondary" disabled={busy} onPress={() => {
            void discard().then(ok => { if (ok) void run(async () => { edit(await request<OfficialCorrectionState>("revision", saved.id, language, { revision_id: revision.id })); setReason(`Restore before: ${revision.reason}`.slice(0, 500)); setShowPreview(true); }); });
          }} /></View>)}
      </ScrollView></View>}
    </> : null}
  </View>;
}
function FormatButton({ label, icon, letter, format, selected, disabled, onPress }: { label: string; icon?: keyof typeof MaterialCommunityIcons.glyphMap; letter?: string; format?: string; selected: boolean; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled }}
    {...(Platform.OS === "web" ? { title: label } : {})} disabled={disabled} onPress={onPress}
    style={[s.format, selected && s.selected, disabled && { opacity: 0.5 }]}>
    {icon ? <MaterialCommunityIcons name={icon} size={18} color={selected ? "#FFFFFF" : theme.colors.ink} /> : <Text style={{ color: selected ? "#FFFFFF" : theme.colors.ink,
      fontWeight: format === "bold" ? "800" : "500", fontStyle: format === "italic" ? "italic" : "normal", textDecorationLine: format === "underline" ? "underline" : "none" }}>{letter}</Text>}
  </Pressable>;
}
const s = StyleSheet.create({
  filters: { gap: 12, paddingBottom: 16, borderBottomWidth: 1, borderColor: theme.colors.border },
  choice: { paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6, justifyContent: "center" },
  choiceText: { fontSize: 13, color: theme.colors.ink, fontWeight: "600" }, selected: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  entry: { gap: 5, padding: 10, borderBottomWidth: 1, borderColor: theme.colors.border }, entrySelected: { backgroundColor: theme.colors.primarySoft },
  entryTitle: { fontSize: 13, fontWeight: "600", color: theme.colors.ink }, title: { fontSize: 19, fontWeight: "700", color: theme.colors.ink },
  warning: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  run: { gap: 5, paddingBottom: 10, borderBottomWidth: 1, borderColor: theme.colors.border },
  format: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 4 },
  textInput: { minHeight: 65, padding: 10, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: "#FFFFFF", borderRadius: 4, fontSize: 16, lineHeight: 25, textAlignVertical: "top" },
  footer: { gap: 10, paddingTop: 14, borderTopWidth: 1, borderColor: theme.colors.border }
});
