import type { OfficialMaterialEntry } from "./officialCorrections";
import { chunkDisplayCode } from "./chunkLabels";

export interface OfficialMaterialSection { key: string; section: string; title: string; supplemental: boolean; entries: OfficialMaterialEntry[] }
export function officialMaterialSections(entries: readonly OfficialMaterialEntry[]): OfficialMaterialSection[] {
  const groups = new Map<string, OfficialMaterialSection>();
  for (const entry of entries) {
    const section = (entry.source_type === "notes" ? entry.code.match(/^95-([A-Z])/i)?.[1] : undefined) ?? entry.section?.trim().toUpperCase() ?? "";
    const key = JSON.stringify([entry.program_id, entry.workbook, entry.source_type, section]);
    const existing = groups.get(key);
    if (existing) { existing.entries.push(entry); if (!existing.title) existing.title = entry.section_title?.trim() || ""; }
    else groups.set(key, { key, section, title: entry.section_title?.trim() || "", supplemental: /-CONCLUSION\d*$/i.test(entry.code), entries: [entry] });
  }
  const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
  return [...groups.values()].sort((a, b) => compare(a.entries[0].program_id, b.entries[0].program_id)
    || compare(a.entries[0].workbook, b.entries[0].workbook)
    || Number(a.supplemental) - Number(b.supplemental) || compare(a.section, b.section))
    .map(group => ({ ...group, entries: group.entries.sort((a, b) => compare(chunkDisplayCode(a.code), chunkDisplayCode(b.code)) || a.code.localeCompare(b.code, "en")) }));
}
export function officialMaterialSectionLabel(group: OfficialMaterialSection): string {
  const prefix = group.supplemental ? "" : /^[A-Z]$/i.test(group.section) ? `Section ${group.section}` : group.section || "Material";
  return [prefix, group.title !== prefix ? group.title : ""].filter(Boolean).join(" - ");
}
