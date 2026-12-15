import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { OfficialMaterialEntry } from "./officialCorrections";
import { officialMaterialSectionLabel, officialMaterialSections } from "./officialMaterialSections";
import { chunkDisplayCode } from "./chunkLabels";
import { theme } from "./theme";

export function OfficialChunkPicker({ entries, selectedId, search, disabled, onSelect }: {
  entries: OfficialMaterialEntry[]; selectedId?: string; search: string; disabled: boolean; onSelect: (entry: OfficialMaterialEntry) => void;
}) {
  const groups = officialMaterialSections(entries);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const keys = JSON.stringify(groups.map(group => group.key));
  const selectedKey = groups.find(group => group.entries.some(entry => entry.id === selectedId))?.key;
  useEffect(() => {
    if (search.trim()) setExpanded(current => ({ ...current, ...Object.fromEntries(groups.map(group => [group.key, true])) }));
  }, [search, keys]);
  useEffect(() => {
    if (selectedKey) setExpanded(current => current[selectedKey] ? current : { ...current, [selectedKey]: true });
  }, [selectedKey]);
  return <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 7 }}>
    {groups.map(group => {
      const open = !!expanded[group.key], active = group.key === selectedKey;
      const label = officialMaterialSectionLabel(group);
      return <View key={group.key}>
        <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open, disabled }} aria-expanded={open}
          disabled={disabled} onPress={() => setExpanded(current => ({ ...current, [group.key]: !current[group.key] }))}
          style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [s.folder, active && s.activeFolder, pressed && { opacity: 0.85 }, focused && theme.focusRing]}>
          <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={16} color={theme.colors.muted} />
          <Ionicons name={open ? "folder-open-outline" : "folder-outline"} size={22} color={theme.colors.accentText} />
          <Text style={s.folderTitle}>{label}</Text>
          <View style={s.count} accessibilityLabel={`${group.entries.length} chunks`}><Text style={s.countText}>{group.entries.length}</Text></View>
        </Pressable>
        {open && <View style={s.children}>{group.entries.map(entry => {
          const selected = entry.id === selectedId;
          return <Pressable key={entry.id} accessibilityRole="button" accessibilityLabel={`${chunkDisplayCode(entry.code)} - ${entry.title}`}
            accessibilityState={{ selected, disabled }} {...(Platform.OS === "web" ? { "aria-current": selected ? "true" as const : undefined } : {})} disabled={disabled} onPress={() => onSelect(entry)}
            style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [s.chunk, selected && s.selected, pressed && { opacity: 0.85 }, focused && theme.focusRing]}>
            <Text style={[s.chunkTitle, selected && s.selectedTitle]}>{chunkDisplayCode(entry.code)} - {entry.title}</Text>
            <Ionicons name={selected ? "checkmark-circle" : "create-outline"} size={18} color={selected ? theme.colors.primary : theme.colors.muted} />
          </Pressable>;
        })}</View>}
      </View>;
    })}
  </ScrollView>;
}
const s = StyleSheet.create({
  folder: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 10,
    borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6, backgroundColor: theme.colors.surface },
  activeFolder: { borderColor: theme.colors.primaryBorder, backgroundColor: theme.colors.primarySoft },
  folderTitle: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19, fontWeight: "700", color: theme.colors.ink },
  count: { minWidth: 30, height: 24, paddingHorizontal: 7, alignItems: "center", justifyContent: "center", borderRadius: 4, backgroundColor: theme.colors.surfaceMuted },
  countText: { fontSize: 12, color: theme.colors.muted, fontWeight: "600" },
  children: { marginLeft: 25, borderLeftWidth: 2, borderLeftColor: theme.colors.primaryBorder, paddingLeft: 7, gap: 3, paddingVertical: 5 },
  chunk: { minHeight: 42, paddingVertical: 9, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 4 },
  selected: { backgroundColor: theme.colors.primarySoft },
  chunkTitle: { flex: 1, minWidth: 0, color: theme.colors.ink, fontSize: 13, lineHeight: 19 },
  selectedTitle: { fontWeight: "700", color: theme.colors.primary }
});
