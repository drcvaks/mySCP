import type { ContentChunk, ContentChunkLink } from "./types";
import { SUMMER_PROGRAM } from "./learningPrograms";
import { chunkDisplayCode } from "./chunkLabels";
import { safeImageUri, type RichContentDocument } from "./documentContent";

export function sourceSheetsForNote(note: ContentChunk, chunks: ReadonlyMap<string, ContentChunk>, links: readonly ContentChunkLink[]): ContentChunk[] {
  return materialsForNote(note, "source", chunks, links);
}

function materialsForNote(note: ContentChunk, type: "source" | "qa", chunks: ReadonlyMap<string, ContentChunk>, links: readonly ContentChunkLink[]): ContentChunk[] {
  if (note.sourceType !== "notes") return [];
  const ids = new Set<string>();
  for (const link of links) {
    if (link.parentChunkId === note.id && link.relationType === (type === "source" ? "related_source" : "related_qa")) ids.add(link.relatedChunkId);
    if (link.relatedChunkId === note.id && link.relationType === "related_note") ids.add(link.parentChunkId);
  }
  return [...ids].map(id => chunks.get(id)).filter((source): source is ContentChunk => !!source && source.sourceType === type
    && source.isSelectable !== false && (source.programId ?? SUMMER_PROGRAM) === (note.programId ?? SUMMER_PROGRAM))
    .sort((a, b) => chunkDisplayCode(a.chunkCode).localeCompare(chunkDisplayCode(b.chunkCode), "en", { numeric: true }) || a.chunkCode.localeCompare(b.chunkCode, "en", { numeric: true }));
}

export type NoteMaterialReference = { chunk: ContentChunk; notes: ContentChunk[] };

export function noteMaterialReferences(notes: readonly ContentChunk[], type: "source" | "qa", chunks: ReadonlyMap<string, ContentChunk>, links: readonly ContentChunkLink[]): NoteMaterialReference[] {
  const references = new Map<string, NoteMaterialReference>();
  for (const note of notes) {
    for (const chunk of materialsForNote(note, type, chunks, links)) {
      const entry = references.get(chunk.id) ?? { chunk, notes: [] };
      if (!entry.notes.some(candidate => candidate.id === note.id)) entry.notes.push(note);
      references.set(chunk.id, entry);
    }
  }
  return [...references.values()].sort((a, b) => a.chunk.chunkCode.localeCompare(b.chunk.chunkCode, "en", { numeric: true }));
}

export function sourceSheetDocument(source: ContentChunk): RichContentDocument {
  if (source.contentDocument) return source.contentDocument;
  return { version: 1, language: source.language ?? "he", footnotes: [], blocks: source.contentMarkdown.split(/\n\s*\n/).filter(text => text.trim()).map((text, paragraph) => {
    const image = text.trim().match(/^!\[(.*?)\]\((.+)\)$/);
    return image && safeImageUri(image[2]) ? { kind: "image", paragraph, alt: image[1], uri: image[2] }
      : { kind: "paragraph", paragraph, spans: [{ text }] };
  }) };
}
