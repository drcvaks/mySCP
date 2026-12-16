import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { BmChunk } from "./beisMidrash";
import { bmMaterialDescription, bmMaterialLabel, bmOrderedMaterials } from "./bmMaterialLabels";
import { chunkDisplayCode } from "./chunkLabels";
import { theme } from "./theme";

const groups = [
  { type: "notes", label: "Notes", icon: "reader-outline", ink: "#285897", tint: "#EFF5FF", border: "#C3D5EE" },
  { type: "source", label: "Source Sheets", icon: "documents-outline", ink: "#704296", tint: "#F5EFFA", border: "#D8C6E9" },
  { type: "qa", label: "Q&A", icon: "help-circle-outline", ink: "#963D5C", tint: "#FCF0F4", border: "#E7C5D1" }
] as const;

export function BmDiscussionMaterials({ chunks, onOpen }: { chunks: BmChunk[]; onOpen: (chunk: BmChunk) => void }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const { width } = useWindowDimensions();
  const [layoutWidth, setLayoutWidth] = useState(0);
  const compact = (layoutWidth || width) < 600;
  const ordered = bmOrderedMaterials([...new Map(chunks.map(chunk => [chunk.id, chunk])).values()]);
  if (!ordered.length) return null;
  return <View style={s.materials} onLayout={event => setLayoutWidth(event.nativeEvent.layout.width)}>
    {groups.map(group => {
      const items = ordered.filter(chunk => (chunk.source_type ?? "notes") === group.type);
      if (!items.length) return null;
      const hidden = Boolean(collapsed[group.type]);
      function materialButton(chunk: BmChunk) {
        const description = group.type === "source" ? "" : bmMaterialDescription(chunk);
        const code = group.type === "source" ? chunk.code.match(/(?:^|-)S(\d+)$/i)?.[1] ?? chunkDisplayCode(chunk.code) : chunkDisplayCode(chunk.code);
        const baseLabel = group.type === "source" ? `View Source Sheet ${code}` : bmMaterialLabel(chunk);
        const label = description && !baseLabel.endsWith(` - ${description}`) ? `${baseLabel} - ${description}` : baseLabel;
        return <Pressable key={chunk.id} accessibilityRole="button" accessibilityLabel={label}
          {...(Platform.OS === "web" ? { title: label } : {})} onPress={() => onOpen(chunk)}
          style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [s.link, { backgroundColor: group.tint, borderColor: group.border }, group.type === "source" && s.sourceLink, compact && { minHeight: 36 }, pressed && { opacity: 0.75 }, focused && theme.focusRing]}>
          <Text style={[s.linkText, { color: group.ink }, group.type === "source" && s.sourceNumber]}>
            <Text style={{ fontWeight: group.type === "source" ? "600" : "800" }}>{code}</Text>
            {description ? ` · ${description}` : ""}
          </Text>
        </Pressable>;
      }
      return <View key={group.type} style={[s.band, compact && s.stacked]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${hidden ? "Expand" : "Collapse"} ${group.label}`}
          accessibilityState={{ expanded: !hidden }} onPress={() => setCollapsed(current => ({ ...current, [group.type]: !current[group.type] }))}
          style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [s.groupHeading, pressed && { opacity: 0.75 }, focused && theme.focusRing]}>
          <Ionicons name={group.icon} size={17} color={group.ink} />
          <Text style={[s.groupTitle, { color: group.ink }]}>{group.label}</Text>
          <Text style={s.count}>{items.length}</Text>
          <Ionicons name={hidden ? "chevron-forward" : "chevron-down"} size={13} color={group.ink} />
        </Pressable>
        {!hidden ? <View style={s.content}>
          <View style={s.links}>{items.map(chunk => materialButton(chunk))}</View>
        </View> : null}
      </View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  materials: { borderTopWidth: 1, borderTopColor: theme.colors.border },
  band: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  stacked: { flexDirection: "column", gap: 6 },
  groupHeading: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 32, width: 156, flexShrink: 0 },
  groupTitle: { fontSize: 12, lineHeight: 18, fontWeight: "700" },
  count: { fontSize: 11, lineHeight: 16, color: theme.colors.muted },
  content: { flex: 1, minWidth: 0, maxWidth: "100%", gap: 8 },
  links: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  link: { borderWidth: 1, borderRadius: 5, minHeight: 32, maxWidth: "100%", paddingVertical: 5, paddingHorizontal: 9, justifyContent: "center", flexShrink: 1 },
  linkText: { fontSize: 14, lineHeight: 21, flexShrink: 1 },
  sourceLink: { minWidth: 44, minHeight: 36, alignItems: "center", paddingHorizontal: 8 },
  sourceNumber: {
    fontFamily: Platform.select({ web: "Arial, Helvetica, sans-serif", android: "sans-serif", default: "System" }),
    fontSize: 16, lineHeight: 22, fontVariant: ["tabular-nums"], color: "#59317B", textAlign: "center"
  },
});
