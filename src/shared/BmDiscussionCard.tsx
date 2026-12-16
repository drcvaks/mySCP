import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { bmCategories, bmIsRtl, bmStatuses, BmThread } from "./beisMidrash";
import { Pill } from "./components";
import { chunkDisplayCode } from "./chunkLabels";
import { bmOrderedMaterials } from "./bmMaterialLabels";
import { theme } from "./theme";
import { Avatar, Inline } from "./ui";

type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean };

const statusTone = { answered: "success", resolved: "success" } as const;

/** One discussion in the list. Whole card is the button; unread discussions get a gold edge. */
export function BmDiscussionCard({ thread, programLabel, activityLabel, onOpen }: {
  thread: BmThread; programLabel: string; activityLabel: string; onOpen: () => void;
}) {
  const rtlTitle = bmIsRtl(thread.title);
  const rtlExcerpt = bmIsRtl(thread.excerpt ?? "");
  const statusKey = String(thread.status);
  const tone = (statusTone as Record<string, "success">)[statusKey] ?? "neutral";
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open discussion: ${thread.title}`}
    accessibilityHint="Open the full discussion and its replies." onPress={onOpen}
    style={({ pressed, hovered, focused }: PressState) => [s.card, !!thread.unread && s.unread, (hovered || pressed) && s.hover, focused && theme.focusRing]}>
    <View style={s.head}>
      <Avatar name={thread.author_name || "?"} size={38} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={2} style={[s.title, { textAlign: rtlTitle ? "right" : "left", writingDirection: rtlTitle ? "rtl" : "ltr" }]}>{thread.title}</Text>
        <Text numberOfLines={1} style={s.meta}>{thread.author_name} - {programLabel}</Text>
      </View>
      {thread.unread ? <View style={s.dot} accessibilityElementsHidden /> : null}
    </View>
    <Inline>
      <Pill label={bmCategories[thread.category]} tone="primary" />
      <Pill label={bmStatuses[thread.status]} tone={tone} />
      {thread.unread ? <Pill label="Unread" tone="accent" /> : null}
      {thread.is_hidden ? <Pill label="Hidden" tone="danger" /> : null}
      {thread.deleted_at ? <Pill label="Removed" tone="danger" /> : null}
    </Inline>
    {thread.excerpt ? <Text numberOfLines={3} style={[s.excerpt, rtlExcerpt && theme.type.bodyHebrew,
      { textAlign: rtlExcerpt ? "right" : "left", writingDirection: rtlExcerpt ? "rtl" : "ltr" }]}>{thread.excerpt}</Text> : null}
    <DiscussionReferences chunks={thread.chunks ?? []} />
    <View style={s.footer}>
      <Ionicons name="chatbubble-ellipses-outline" size={15} color={theme.colors.muted} />
      <Text style={[s.meta, { flexShrink: 1 }]}>{thread.reply_count ?? 0} {thread.reply_count === 1 ? "reply" : "replies"} - {activityLabel}</Text>
      <View style={{ flex: 1 }} />
      <Text style={s.open}>Open Discussion</Text>
      <Ionicons name="chevron-forward" size={16} color={theme.colors.primary} />
    </View>
  </Pressable>;
}

const referenceGroups = [
  { type: "notes", label: "Notes", icon: "reader-outline", ink: "#285897", tint: "#EFF5FF", border: "#C3D5EE" },
  { type: "source", label: "Source Sheets", icon: "documents-outline", ink: "#704296", tint: "#F5EFFA", border: "#D8C6E9" },
  { type: "qa", label: "Q&A", icon: "help-circle-outline", ink: "#963D5C", tint: "#FCF0F4", border: "#E7C5D1" }
] as const;

function DiscussionReferences({ chunks }: { chunks: NonNullable<BmThread["chunks"]> }) {
  const [width, setWidth] = useState(0);
  const ordered = bmOrderedMaterials([...new Map(chunks.map(chunk => [chunk.id, chunk])).values()]);
  if (!ordered.length) return null;
  return <View style={[s.references, width > 0 && width < 720 && { flexDirection: "column", gap: 7 }]}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    {referenceGroups.map(group => {
      const items = ordered.filter(chunk => (chunk.source_type ?? "notes") === group.type);
      if (!items.length) return null;
      return <View key={group.type} style={s.referenceGroup}>
        <View style={s.referenceHeading}>
          <Ionicons name={group.icon} size={14} color={group.ink} />
          <Text style={[s.referenceLabel, { color: group.ink }]}>{group.label}</Text>
        </View>
        <View style={s.referenceCodes}>
          {items.map(chunk => {
            const code = group.type === "source" ? chunk.code.match(/(?:^|-)S(\d+)$/i)?.[1] ?? chunkDisplayCode(chunk.code) : chunkDisplayCode(chunk.code);
            return <View key={chunk.id} style={[s.referenceTag, { backgroundColor: group.tint, borderColor: group.border }]}>
              <Text style={[s.referenceCode, { color: group.ink }, group.type === "source" && s.sourceNumber]}>{code}</Text>
            </View>;
          })}
        </View>
      </View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  card: { backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radius.lg, padding: 14, gap: 10, ...theme.shadow.card },
  unread: { borderLeftWidth: 4, borderLeftColor: theme.colors.accent },
  hover: { borderColor: theme.colors.primaryBorder, backgroundColor: "#FAFBFE" },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  title: { fontSize: 17, lineHeight: 24, fontWeight: "700", color: theme.colors.ink },
  meta: { fontSize: 12.5, lineHeight: 17, color: theme.colors.muted },
  excerpt: { fontSize: 14.5, lineHeight: 21, color: theme.colors.ink },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.colors.accent, marginTop: 6 },
  footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 10 },
  open: { fontSize: 13, fontWeight: "700", color: theme.colors.primary },
  references: { flexDirection: "row", flexWrap: "wrap", gap: 16, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 9 },
  referenceGroup: { flexDirection: "row", alignItems: "flex-start", gap: 7, maxWidth: "100%", flexShrink: 1 },
  referenceHeading: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 30, flexShrink: 0 },
  referenceLabel: { fontSize: 12, lineHeight: 17, fontWeight: "700" },
  referenceCodes: { flexDirection: "row", flexWrap: "wrap", gap: 5, flexShrink: 1, minWidth: 0 },
  referenceTag: { minWidth: 32, minHeight: 30, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderRadius: 5, alignItems: "center", justifyContent: "center" },
  referenceCode: { fontSize: 12, lineHeight: 20, fontWeight: "700" },
  sourceNumber: { fontFamily: Platform.select({ web: "Arial, Helvetica, sans-serif", android: "sans-serif", default: "System" }), fontSize: 16, lineHeight: 22, fontWeight: "600", fontVariant: ["tabular-nums"], color: "#59317B" }
});
