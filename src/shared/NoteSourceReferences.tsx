import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { ContentChunk } from "./types";
import { BmMaterialButton } from "./BmMaterialButton";
import { bmMaterialLabel } from "./bmMaterialLabels";
import { Button, MetaText } from "./components";
import { ImportDocument } from "./ImportDocument";
import { Inline } from "./ui";
import { chunkDisplayCode } from "./chunkLabels";
import { theme } from "./theme";
import { sourceSheetDocument } from "./noteSourceSheets";

function material(source: ContentChunk) {
  return { id: source.id, code: source.chunkCode, title: source.chunkTitle, section: source.sectionKey, source_type: "source" as const, program_id: source.programId };
}
export function NoteSourceReferences({ note, sources }: { note: ContentChunk; sources: ContentChunk[] }) {
  const [sourceId, setSourceId] = useState<string | null>(null), { height } = useWindowDimensions(), insets = useSafeAreaInsets();
  const source = sources.find(candidate => candidate.id === sourceId);
  const document = useMemo(() => source ? sourceSheetDocument(source) : null, [source]);
  const close = () => setSourceId(null);
  if (note.sourceType !== "notes" || !sources.length) return null;
  return <View style={s.references}>
    <View style={[s.heading, note.language === "he" && { flexDirection: "row-reverse" }]}>
      <Ionicons name="documents-outline" size={18} color={theme.colors.primary} />
      <Text style={s.headingText}>{note.language === "he" ? "דפי מקורות מקושרים" : "Referenced Source Sheets"}</Text>
    </View>
    <Inline gap={8}>{sources.map(item => <BmMaterialButton key={item.id} chunk={material(item)} onPress={() => setSourceId(item.id)} />)}</Inline>
    {source && <Modal transparent visible animationType="fade" onRequestClose={close}>
      <Pressable accessibilityLabel="Close source preview backdrop" style={[s.backdrop, {
        paddingTop: Math.max(12, insets.top), paddingBottom: Math.max(12, insets.bottom), paddingLeft: Math.max(12, insets.left), paddingRight: Math.max(12, insets.right)
      }]} onPress={close}>
        <Pressable accessibilityViewIsModal style={[s.viewer, { height: Math.max(180, height - Math.max(12, insets.top) - Math.max(12, insets.bottom)) }]}
          onPress={event => event.stopPropagation()}>
          <View style={s.viewerHeading}>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}><MetaText>Notes {chunkDisplayCode(note.chunkCode)} · {note.workbookTitle}</MetaText>
              <Text style={s.viewerTitle}>{bmMaterialLabel(material(source)).replace(/^View /, "")}</Text></View>
            <Button label="Back to Notes" icon="arrow-back" compact variant="secondary" onPress={close} />
          </View>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
            {document && <ImportDocument language={source.language} blocks={document.blocks} footnotes={document.footnotes} compactSources contentPadding={0} />}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>}
  </View>;
}
const s = StyleSheet.create({
  references: { borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 12, marginTop: 12, gap: 9 },
  heading: { flexDirection: "row", alignItems: "center", gap: 7 },
  headingText: { fontSize: 13, lineHeight: 19, fontWeight: "700", color: theme.colors.ink },
  backdrop: { flex: 1, backgroundColor: "rgba(11,25,51,0.55)", alignItems: "center", justifyContent: "center" },
  viewer: { width: "100%", maxWidth: 1040, backgroundColor: theme.colors.surface, borderRadius: 8, padding: 14, gap: 12, overflow: "hidden" },
  viewerHeading: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderBottomWidth: 1, borderColor: theme.colors.border, paddingBottom: 12 },
  viewerTitle: { fontSize: 16, lineHeight: 23, fontWeight: "700", color: theme.colors.ink }
});
