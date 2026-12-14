import type { ImportBlock, ImportSpan } from "./ImportDocument";
import type { RichContentDocument } from "./documentContent";

export interface OfficialCorrectionState { title: string; summary: string; document: RichContentDocument | null; markdown?: string }
export interface OfficialCorrection { id: string; code: string; language: "en" | "he"; state: OfficialCorrectionState; token: string }
export interface OfficialMaterialEntry {
  id: string; code: string; title: string; section: string; section_title: string;
  workbook: string; program_id: string; source_type: "notes" | "qa"; has_hebrew: boolean;
}
export interface CorrectionBlock { key: string; label: string; block: ImportBlock; noteIndex?: number; blockIndex: number }

export function correctionBlocks(doc: RichContentDocument): CorrectionBlock[] {
  return [
    ...doc.blocks.map((block, blockIndex) => ({ key: `body-${blockIndex}`, label: `Paragraph ${blockIndex + 1}`, block, blockIndex })),
    ...doc.footnotes.flatMap((note, noteIndex) => note.blocks.map((block, blockIndex) => ({ key: `note-${noteIndex}-${blockIndex}`,
      label: `Source Note ${note.id}, paragraph ${blockIndex + 1}`, block, blockIndex, noteIndex })))
  ];
}

export function correctBlock(doc: RichContentDocument, location: CorrectionBlock, change: (block: ImportBlock) => ImportBlock): RichContentDocument {
  const next = structuredClone(doc);
  const blocks = location.noteIndex === undefined ? next.blocks : next.footnotes[location.noteIndex].blocks;
  blocks[location.blockIndex] = change(blocks[location.blockIndex]);
  return next;
}

export function correctSpan(block: ImportBlock, index: number, patch: Pick<ImportSpan, "text"> | Partial<Pick<ImportSpan, "bold" | "italic" | "underline">>): ImportBlock {
  if (!block.spans?.[index] || block.spans[index].footnote !== undefined) return block;
  const spans = block.spans.map((span, i) => i === index ? { ...span, ...patch } : span);
  return { ...block, spans, ...("text" in block ? { text: spans.map(span => span.text).join("") } : {}) };
}
