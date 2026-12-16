import { ReactNode, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { ContentChunk, ContentChunkLink } from "./types";
import { bmMaterialLabel } from "./bmMaterialLabels";
import { Button, MetaText } from "./components";
import { chunkDisplayCode } from "./chunkLabels";
import { noteMaterialReferences } from "./noteSourceSheets";
import { materialTextStyle } from "./materialLanguages";
import { theme } from "./theme";

const categories = {
  source: { label: "Source Sheets", icon: "documents-outline" as const, ink: "#683D91", tint: "#F3EDFA", border: "#CBB5E2" },
  qa: { label: "Q&A", icon: "help-circle-outline" as const, ink: "#963656", tint: "#FCEEF3", border: "#E3B7C7" }
};

function label(chunk: ContentChunk) {
  const name = bmMaterialLabel({ code: chunk.chunkCode, title: chunk.chunkTitle, source_type: chunk.sourceType, program_id: chunk.programId });
  return chunk.sourceType === "qa" && chunk.chunkTitle ? `${name} - ${chunk.chunkTitle}` : name;
}

function noteCodes(notes: ContentChunk[]) {
  const codes = notes.filter(note => note.sourceType === "notes").map(note => chunkDisplayCode(note.chunkCode));
  return `Notes ${codes.slice(0, 5).join(", ")}${codes.length > 5 ? ` + ${codes.length - 5} more` : ""}`;
}

export function NoteMaterialMenu({ notes, chunks, links, renderMaterial }: {
  notes: ContentChunk[]; chunks: ReadonlyMap<string, ContentChunk>; links: ContentChunkLink[];
  renderMaterial: (chunk: ContentChunk) => ReactNode;
}) {
  const [kind, setKind] = useState<"source" | "qa" | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number; width: number } | null>(null);
  const buttonsRef = useRef<View>(null);
  const { height, width } = useWindowDimensions(), insets = useSafeAreaInsets();
  const references = useMemo(() => ({
    source: noteMaterialReferences(notes, "source", chunks, links),
    qa: noteMaterialReferences(notes, "qa", chunks, links)
  }), [notes, chunks, links]);
  const items = kind ? references[kind] : [];
  const selected = items.find(item => item.chunk.id === activeId);
  const close = () => { setKind(null); setActiveId(null); };
  const availableHeight = Math.max(120, height - Math.max(12, insets.top) - Math.max(12, insets.bottom));
  const menuWidth = Math.min(560, width - Math.max(12, insets.left) - Math.max(12, insets.right));
  function open(type: "source" | "qa") {
    setActiveId(null);
    if (buttonsRef.current) buttonsRef.current.measureInWindow((x, y, measuredWidth) => {
      setAnchor({ x, y, width: measuredWidth });
      setKind(type);
    });
    else setKind(type);
  }
  if (!notes.some(note => note.sourceType === "notes")) return null;
  return <View ref={buttonsRef} style={s.buttons}>
    {(["source", "qa"] as const).map(type => {
      const category = categories[type], count = references[type].length;
      return <Pressable key={type} accessibilityRole="button" accessibilityLabel={`${category.label} (${count})`}
        accessibilityState={{ expanded: kind === type }} onPress={() => open(type)}
        style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [s.menuButton, { backgroundColor: category.tint, borderColor: category.border }, pressed && { opacity: 0.8 }, focused && theme.focusRing]}>
        <Ionicons name={category.icon} size={18} color={category.ink} />
        <Text style={[s.buttonLabel, { color: category.ink }]}>{category.label}</Text>
        <Text style={[s.count, { color: category.ink }]}>{count}</Text>
        <Ionicons name="chevron-up" size={14} color={category.ink} />
      </Pressable>;
    })}
    {kind && <Modal transparent visible animationType="fade" onRequestClose={close}>
      <Pressable accessibilityLabel="Close linked material backdrop" style={[s.backdrop, {
        paddingTop: Math.max(12, insets.top), paddingBottom: Math.max(12, insets.bottom),
        paddingLeft: Math.max(12, insets.left), paddingRight: Math.max(12, insets.right),
        justifyContent: selected ? "center" : "flex-end", alignItems: selected || width < 700 ? "center" : "flex-end"
      }]} onPress={close}>
        <Pressable testID="linked-material-panel" accessibilityViewIsModal onPress={event => event.stopPropagation()}
          style={[s.panel, { maxWidth: selected ? 1040 : 560, height: selected ? availableHeight : Math.min(560, availableHeight, 140 + items.length * 100) }, !selected && anchor && {
            position: "absolute", width: menuWidth,
            left: Math.max(Math.max(12, insets.left), Math.min(width - Math.max(12, insets.right) - menuWidth, anchor.x + anchor.width - menuWidth)),
            bottom: Math.max(12, insets.bottom, height - anchor.y + 8),
            height: Math.min(560, Math.max(80, anchor.y - Math.max(12, insets.top) - 8), 140 + items.length * 100)
          }]}>
          <View style={s.heading}>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={s.title}>{selected ? label(selected.chunk).replace(/^View /, "") : categories[kind].label}</Text>
              <MetaText>{noteCodes(selected ? selected.notes : notes)}</MetaText>
            </View>
            <Button label="Back to Notes" icon="close" compact variant="secondary" onPress={close} />
          </View>
          {selected ? <Button label={`Back to ${categories[kind].label}`} icon="arrow-back" compact variant="ghost" onPress={() => setActiveId(null)} /> : null}
          <ScrollView key={activeId ?? "menu"} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingBottom: 12, gap: 8 }} keyboardShouldPersistTaps="handled">
            {selected ? renderMaterial(selected.chunk) : items.length ? items.map(item => <Pressable key={item.chunk.id}
              accessibilityRole="button" accessibilityLabel={label(item.chunk)} onPress={() => setActiveId(item.chunk.id)}
              style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [s.item, pressed && { backgroundColor: categories[kind].tint }, focused && theme.focusRing]}>
              <Ionicons name={categories[kind].icon} size={20} color={categories[kind].ink} />
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={[s.itemTitle, materialTextStyle(item.chunk.sourceType === "source" ? "en" : item.chunk.language)]}>{label(item.chunk).replace(/^View /, "")}</Text>
                <MetaText>{noteCodes(item.notes)}</MetaText>
              </View>
              <Ionicons name="chevron-forward" size={16} color={categories[kind].ink} />
            </Pressable>) : <MetaText>No {kind === "source" ? "Source Sheets" : "Q&A"} linked to {notes.length === 1 ? "this chunk" : "these chunks"}.</MetaText>}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>}
  </View>;
}

const s = StyleSheet.create({
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", flexShrink: 1 },
  menuButton: { flexDirection: "row", alignItems: "center", gap: 7, borderWidth: 1, borderRadius: 6, minHeight: 40, paddingHorizontal: 12, paddingVertical: 8 },
  buttonLabel: { fontSize: 13, lineHeight: 18, fontWeight: "700" },
  count: { fontSize: 12, fontWeight: "700", minWidth: 14, textAlign: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(11,25,51,0.55)" },
  panel: { width: "100%", backgroundColor: theme.colors.surface, borderRadius: 8, padding: 14, gap: 10, overflow: "hidden" },
  heading: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderBottomWidth: 1, borderColor: theme.colors.border, paddingBottom: 12 },
  title: { fontSize: 16, lineHeight: 23, fontWeight: "700", color: theme.colors.ink },
  item: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6 },
  itemTitle: { fontSize: 14, lineHeight: 21, fontWeight: "600", color: theme.colors.ink }
});
