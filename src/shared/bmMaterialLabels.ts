import { challahSourceLabels } from "../data/challahSourceLabels";
import { chunkDisplayCode } from "./chunkLabels";

type Material = { code: string; title: string; source_type?: string; program_id?: string | null };

export function bmMaterialLabel(chunk: Material): string {
  const kind = chunk.source_type === "source" ? "Source" : chunk.source_type === "qa" ? "Question" : "Notes";
  const prefix = `View ${kind} ${chunkDisplayCode(chunk.code)}`;
  const title = chunk.title.trim();
  if (chunk.source_type !== "source") {
    return chunk.source_type !== "qa" && title && !/^Notes$/i.test(title) ? `${prefix} - ${title}` : prefix;
  }
  const description = title && !/^Source\s+\d+$/i.test(title)
    ? title
    : (!chunk.program_id || chunk.program_id === "winter-5787") ? challahSourceLabels[chunk.code] : undefined;
  return description ? `${prefix} - ${description}` : prefix;
}

export function bmOrderedMaterials<T extends Material>(chunks: readonly T[]): T[] {
  const rank = (chunk: Material) => chunk.source_type === "source" ? 1 : chunk.source_type === "qa" ? 2 : 0;
  return [...chunks].sort((a, b) => rank(a) - rank(b)
    || chunkDisplayCode(a.code).localeCompare(chunkDisplayCode(b.code), "en", { numeric: true })
    || a.code.localeCompare(b.code, "en", { numeric: true }));
}

export function bmMaterialDescription(chunk: Material): string {
  if (chunk.source_type === "source") {
    const prefix = `View Source ${chunkDisplayCode(chunk.code)}`;
    return bmMaterialLabel(chunk).slice(prefix.length).replace(/^ - /, "");
  }
  const title = chunk.title.trim();
  return /^(Notes|Question\s*\d*|Q&A)$/i.test(title) ? "" : title;
}

export function bmSourceGroups<T extends Material>(chunks: readonly T[]): { description: string; chunks: T[] }[] {
  const groups = new Map<string, { description: string; chunks: T[] }>();
  const seen = new Set<string>();
  for (const chunk of bmOrderedMaterials(chunks.filter(chunk => chunk.source_type === "source"))) {
    const identity = JSON.stringify([chunk.program_id, chunk.code]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const description = bmMaterialDescription(chunk);
    const key = JSON.stringify([chunk.program_id, description]);
    const group = groups.get(key) ?? { description, chunks: [] };
    group.chunks.push(chunk);
    groups.set(key, group);
  }
  return [...groups.values()];
}
