import { challahSourceLabels } from "../data/challahSourceLabels";
import { chunkDisplayCode } from "./chunkLabels";

type Material = { code: string; title: string; source_type?: string; program_id?: string | null };

export function bmMaterialLabel(chunk: Material): string {
  const kind = chunk.source_type === "source" ? "Source" : chunk.source_type === "qa" ? "Question" : "Notes";
  const prefix = `View ${kind} ${chunkDisplayCode(chunk.code)}`;
  if (chunk.source_type !== "source") return prefix;
  const title = chunk.title.trim();
  const description = title && !/^Source\s+\d+$/i.test(title)
    ? title
    : (!chunk.program_id || chunk.program_id === "winter-5787") ? challahSourceLabels[chunk.code] : undefined;
  return description ? `${prefix} - ${description}` : prefix;
}

export function bmOrderedMaterials<T extends Material>(chunks: readonly T[]): T[] {
  // Only reorder source slots; keep the existing relative placement of Notes and Q&A.
  const sources = chunks.filter(c => c.source_type === "source").sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  let index = 0;
  return chunks.map(c => c.source_type === "source" ? sources[index++] : c);
}
