import type { RichContentDocument } from "./documentContent";
import { readRichContent } from "./documentContent";

export const CONTENT_PACKAGE_LIMIT = 12 * 1024 * 1024;
export interface ContentImportAsset { storagePath: string; sha256: string; contentType: string; base64: string }
export interface ContentImportRow {
  program_id: string; language: "en"; chunk_code: string; source_type: "notes" | "qa" | "source";
  workbook_title: string; siman: string; section_key: string; section_title: string;
  chunk_title: string; chunk_summary: string | null; content_markdown: string;
  content_document: RichContentDocument; sort_order: number; official_shiur_number: number | null;
  estimated_minutes: number | null; difficulty: "core" | "advanced" | "practical"; tags: string[];
  source_file_name: string; source_start_page: null; source_end_page: null; is_selectable: true;
}
export interface ContentPackage {
  format: "myscp.content-package.v1"; program_id: string; workbook_title: string; language: "en";
  chunks: ContentImportRow[];
  links: { parent: string; related: string; relation_type: "related_note" | "related_qa" | "related_source" }[];
  assets: ContentImportAsset[];
}
export interface ContentImportPlan { new_count: number; unchanged_count: number; conflicts: string[]; new_links: number; committed?: boolean }
export interface ContentImportDraft { id: string; package_hash: string; status: "draft" | "imported" | "discarded"; package: ContentPackage; receipt?: ContentImportPlan | null }
export interface ContentImportListItem { id: string; status: string; workbook: string; program_id: string; created_at: string }

function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function parseContentPackage(text: string): ContentPackage {
  ensure(text.length <= CONTENT_PACKAGE_LIMIT, "Package must be 12 MB or smaller.");
  const pkg = JSON.parse(text.replace(/^\uFEFF/, "")) as ContentPackage;
  ensure(pkg && pkg.format === "myscp.content-package.v1", "Choose a reviewed mySCP content-package.v1 JSON, not the original AI draft.");
  ensure(pkg.language === "en", "This importer currently adds English canonical material. Hebrew translations use a separate workflow.");
  ensure(typeof pkg.program_id === "string" && typeof pkg.workbook_title === "string" && pkg.workbook_title.trim(), "Missing program or workbook.");
  ensure(Array.isArray(pkg.chunks) && pkg.chunks.length > 0 && pkg.chunks.length <= 200, "Import 1-200 chunks.");
  ensure(Array.isArray(pkg.links) && pkg.links.length <= 4000 && Array.isArray(pkg.assets) && pkg.assets.length <= 200, "Invalid links or assets.");
  const assets = new Set<string>();
  for (const a of pkg.assets) {
    ensure(a && /^[a-f0-9]{64}$/.test(a.sha256) && ["image/png","image/jpeg","image/webp"].includes(a.contentType), "Invalid image asset.");
    const extension = a.contentType === "image/jpeg" ? "jpg" : a.contentType.split("/")[1];
    ensure(a.storagePath === "sha256/" + a.sha256 + "." + extension && !assets.has(a.storagePath), "Duplicate or invalid image path.");
    ensure(typeof a.base64 === "string" && a.base64.length <= 2097152 && /^[A-Za-z0-9+/]+={0,2}$/.test(a.base64), "Invalid image encoding.");
    assets.add(a.storagePath);
  }
  const codes = new Set<string>();
  for (const c of pkg.chunks) {
    ensure(c && /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/.test(c.chunk_code) && !codes.has(c.chunk_code), "Missing or duplicate chunk code.");
    codes.add(c.chunk_code);
    ensure(c.program_id === pkg.program_id && c.workbook_title === pkg.workbook_title && c.siman === pkg.workbook_title && c.language === "en", "Chunk belongs to a different program, workbook or language.");
    for (const field of ["section_key","section_title","chunk_title","content_markdown","source_file_name"] as const)
      ensure(typeof c[field] === "string" && c[field].trim(), c.chunk_code + ": missing " + field + ".");
    ensure(c.chunk_summary === null || typeof c.chunk_summary === "string", "Invalid summary.");
    ensure(["notes","qa","source"].includes(c.source_type) && ["core","advanced","practical"].includes(c.difficulty), "Invalid material type or difficulty.");
    ensure(Number.isInteger(c.sort_order) && c.sort_order >= 0 && c.sort_order <= 99999999, "Invalid chunk order.");
    ensure(c.source_start_page === null && c.source_end_page === null && c.is_selectable === true, "Invalid page metadata or availability.");
    ensure(Array.isArray(c.tags) && c.tags.every(t => typeof t === "string"), "Invalid tags.");
    for (const n of [c.official_shiur_number,c.estimated_minutes]) ensure(n === null || Number.isInteger(n) && n > 0 && n <= 999, "Invalid shiur or duration.");
    const doc = readRichContent(c.content_document);
    ensure(doc && doc.language === "en" && doc.blocks.length > 0 && doc.blocks.length <= 2000 && doc.footnotes.length <= 200, "Invalid rich document.");
    const ids = new Set(doc.footnotes.map(n => n.id));
    ensure(ids.size === doc.footnotes.length && doc.footnotes.every(n => n.blocks.length > 0 && n.blocks.length <= 100), "Duplicate or empty footnote.");
    for (const b of [...doc.blocks,...doc.footnotes.flatMap(n => n.blocks)]) {
      ensure(!("uri" in b), "Use package assets instead of external image URLs.");
      if (b.kind === "image") ensure(assets.has(b.storagePath ?? "") && typeof b.alt === "string" && b.alt, "Unresolved image.");
      for (const prop of ["indent","firstLine","hanging","rightIndent","defaultTabWidth"] as const)
        ensure(b[prop] === undefined || typeof b[prop] === "number" && Number.isFinite(b[prop]) && b[prop]! >= -500 && b[prop]! <= 2000, "Invalid paragraph layout.");
      for (const prop of ["paragraph","level","leadingTabs","width","height","displayWidth"] as const)
        ensure(b[prop] === undefined || Number.isInteger(b[prop]) && b[prop]! >= 0 && b[prop]! <= 10000, "Invalid document dimension.");
      ensure(b.marker === undefined || typeof b.marker === "string" && b.marker.length <= 128, "Invalid list marker.");
      ensure(b.rtl === undefined || typeof b.rtl === "boolean", "Invalid writing direction.");
      ensure(b.alignment === undefined || ["left","right","center"].includes(b.alignment), "Invalid alignment.");
      ensure(b.tabStops === undefined || Array.isArray(b.tabStops) && b.tabStops.length <= 40 && b.tabStops.every(s =>
        s && typeof s.position === "number" && Number.isFinite(s.position) && s.position >= 0 && s.position <= 2000 &&
        ["left","right","center","clear","decimal","bar"].includes(s.alignment)), "Invalid tab stops.");
      for (const s of b.spans ?? []) {
        for (const prop of ["bold","italic","underline"] as const) ensure(s[prop] === undefined || typeof s[prop] === "boolean", "Invalid text formatting.");
        ensure(s.color === undefined || /^#[a-fA-F0-9]{6}$/.test(s.color), "Invalid text color.");
        ensure(s.href === undefined || /^https?:\/\//.test(s.href), "Unsafe resource link.");
        ensure(s.footnote === undefined || ids.has(s.footnote), "Unresolved footnote reference.");
      }
    }
    if (c.source_type === "qa") for (const kind of ["question","answer"])
      ensure(doc.blocks.some(b => b.kind === kind && b.spans?.some(s => s.text.trim())), "Official Q&A needs separate question and answer blocks.");
  }
  const pairs = new Set<string>();
  for (const l of pkg.links) {
    ensure(l && codes.has(l.parent) && codes.has(l.related) && l.parent !== l.related, "Unresolved material link.");
    const parent = pkg.chunks.find(c => c.chunk_code === l.parent)!;
    const related = pkg.chunks.find(c => c.chunk_code === l.related)!;
    ensure(l.relation_type === "related_qa" && parent.source_type === "notes" && related.source_type === "qa" ||
      l.relation_type === "related_note" && ["qa","source"].includes(parent.source_type) && related.source_type === "notes" ||
      l.relation_type === "related_source" && ["notes","qa"].includes(parent.source_type) && related.source_type === "source", "Link material types do not match.");
    const key = [l.parent,l.related,l.relation_type].join(":");
    ensure(!pairs.has(key), "Duplicate material link.");
    pairs.add(key);
  }
  return pkg;
}

export function previewContentDocument(pkg: ContentPackage, code: string): RichContentDocument {
  const doc = pkg.chunks.find(c => c.chunk_code === code)!.content_document;
  const resolve = (b: RichContentDocument["blocks"][number]) => {
    if (b.kind !== "image") return b;
    const asset = pkg.assets.find(a => a.storagePath === b.storagePath)!;
    const { storagePath: _, ...block } = b;
    return { ...block, uri: "data:" + asset.contentType + ";base64," + asset.base64 };
  };
  return {...doc, blocks:doc.blocks.map(resolve),footnotes:doc.footnotes.map(n => ({...n,blocks:n.blocks.map(resolve)}))};
}

const sampleRow = (code: string, type: "notes" | "qa", blocks: RichContentDocument["blocks"]) => ({
  program_id:"winter-5787",language:"en",chunk_code:code,source_type:type,siman:"Example Workbook",workbook_title:"Example Workbook",
  section_key:"A",section_title:"Example Section",chunk_title:type === "notes" ? "Example topic" : "Example question",
  chunk_summary:"Reviewer-written summary",content_markdown:blocks.map(b => b.spans!.map(s => s.text).join("")).join("\n\n"),
  content_document:{version:1,language:"en",blocks,footnotes:[]},sort_order:type === "notes" ? 10 : 20,
  official_shiur_number:1,estimated_minutes:5,difficulty:"core",tags:[],source_file_name:"Example source.docx",
  source_start_page:null,source_end_page:null,is_selectable:true
});
export const CONTENT_PACKAGE_TEMPLATE = JSON.stringify({
  format:"myscp.content-package.v1",program_id:"winter-5787",workbook_title:"Example Workbook",language:"en",
  chunks:[sampleRow("EXAMPLE-A1","notes",[{kind:"paragraph",paragraph:1,spans:[{text:"Replace with exact, approved source text."}]}]),
    sampleRow("EXAMPLE-Q1","qa",[{kind:"question",paragraph:1,spans:[{text:"Replace with the official question."}]},
      {kind:"answer",paragraph:2,spans:[{text:"Replace with the official answer."}]}])],
  links:[{parent:"EXAMPLE-A1",related:"EXAMPLE-Q1",relation_type:"related_qa"},{parent:"EXAMPLE-Q1",related:"EXAMPLE-A1",relation_type:"related_note"}],assets:[]
},null,2);
