import type { ImportBlock } from "./ImportDocument";
import type { ContentPackage, ContentImportAsset } from "./contentPackage";
import { parseContentPackage } from "./contentPackage";

export interface WordTable {kind:"table";paragraph:number;rows:{colspan:number;rowspan:number;blocks:ImportBlock[]}[][]}
export type WordBlock = ImportBlock | WordTable;
export interface WordDocument {
  kind:"notes"|"qa";filename:string;sha256:string;source_path:string;paragraph_count:number;
  units:{paragraph:number;text:string;heading:boolean;marker:string;blocks:WordBlock[]}[];
  footnotes:{id:number;source_id:number;blocks:ImportBlock[]}[];warnings:string[];blockers:string[];
}
export interface WordChunk {
  code:string;kind:"notes"|"qa";section:string;sectionTitle:string;title:string;summary:string;
  start:number;end:number;questionEnd:number|null;shiur:number|null;
}
export interface WordExtraction {
  format:"myscp.word-extraction.v1";program_id:string;workbook_title:string;code_prefix:string;
  documents:WordDocument[];proposals:WordChunk[];
  analysis?:{id:string;source_hash:string;model:string;prompt_version:string};
}
export type WordLink = {note:string;qa:string};
export function wordBlocks(doc:WordDocument,chunk:WordChunk) {
  return doc.units.filter(u=>u.paragraph>=chunk.start && u.paragraph<=chunk.end).flatMap(u=>u.blocks);
}
export function wordFootnotes(doc:WordDocument,blocks:WordBlock[]) {
  const references=new Set<number>();
  const visit=(block:WordBlock)=>{
    if("rows" in block)block.rows.forEach(row=>row.forEach(cell=>cell.blocks.forEach(visit)));
    else block.spans?.forEach(span=>{if(span.footnote)references.add(span.footnote);});
  };
  blocks.forEach(visit);
  return doc.footnotes.filter(note=>references.has(note.id));
}
export function wordText(block:WordBlock):string {
  return block.kind==="table" && "rows" in block ? block.rows.map(row=>row.map(cell=>cell.blocks.map(wordText).join(" ")).join(" | ")).join("\n")
    : (block as ImportBlock).spans?.map(s=>s.text).join("") ?? (block as ImportBlock).text ?? "";
}
export function validateWordChunks(extraction:WordExtraction,chunks:WordChunk[],links:WordLink[]) {
  const errors:string[]=[];
  if(chunks.length<1 || chunks.length>200)errors.push("Create 1-200 chunks.");
  const codes=new Set<string>();
  for(const c of chunks) {
    const doc=extraction.documents.find(d=>d.kind===c.kind);
    if(!doc) {errors.push("Missing source document.");continue;}
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/.test(c.code) || codes.has(c.code))errors.push("Use unique chunk codes: "+c.code);
    codes.add(c.code);
    if(!c.title.trim() || c.title.length>500 || !c.sectionTitle.trim() || c.sectionTitle.length>200 || !c.section.trim() || c.section.length>30)
      errors.push(c.code+": enter a section and title.");
    if(!Number.isInteger(c.start) || !Number.isInteger(c.end) || c.start<1 || c.start>c.end || c.end>doc.paragraph_count)
      errors.push(c.code+": invalid paragraph range.");
    if(!wordBlocks(doc,c).some(b=>wordText(b).trim() || b.kind==="image" || b.kind==="table"))errors.push(c.code+": empty chunk.");
    if(c.kind==="qa" && (!Number.isInteger(c.questionEnd) || c.questionEnd!<c.start || c.questionEnd!>=c.end ||
      !wordBlocks(doc,c).some(b=>b.paragraph<=c.questionEnd! && wordText(b).trim()) ||
      !wordBlocks(doc,c).some(b=>b.paragraph>c.questionEnd! && wordText(b).trim())))errors.push(c.code+": choose the last question paragraph, before the answer.");
    if(c.shiur!==null && (!Number.isInteger(c.shiur) || c.shiur<1 || c.shiur>999))errors.push(c.code+": invalid shiur number.");
  }
  for(const doc of extraction.documents) {
    errors.push(...doc.blockers);
    const relevant=chunks.filter(c=>c.kind===doc.kind).sort((a,b)=>a.start-b.start);
    for(let i=1;i<relevant.length;i++)if(relevant[i].start<=relevant[i-1].end)errors.push(doc.kind+": overlapping chunk ranges.");
    const missing=doc.units.find(u=>u.blocks.some(b=>wordText(b).trim() || b.kind==="image" || b.kind==="table") &&
      relevant.filter(c=>c.start<=u.paragraph && c.end>=u.paragraph).length!==1);
    if(missing)errors.push(doc.kind+": paragraph "+missing.paragraph+" must belong to exactly one chunk.");
    const sections=new Map<string,string>();
    for(const c of relevant) {
      if(sections.has(c.section) && sections.get(c.section)!==c.sectionTitle)errors.push(c.section+": section titles must match.");
      sections.set(c.section,c.sectionTitle);
    }
  }
  const pairs=new Set<string>();
  for(const l of links) {
    if(!chunks.some(c=>c.code===l.note && c.kind==="notes") || !chunks.some(c=>c.code===l.qa && c.kind==="qa") ||
      pairs.has(l.note+":"+l.qa))errors.push("Remove invalid or duplicate Q&A links.");
    pairs.add(l.note+":"+l.qa);
  }
  return [...new Set(errors)];
}

// Tables become self-contained images so existing web and native viewers remain compatible.
export async function buildWordPackage(extraction:WordExtraction,chunks:WordChunk[],links:WordLink[],
  rasterize:(table:WordTable)=>Promise<ImportBlock>):Promise<ContentPackage> {
  const errors=validateWordChunks(extraction,chunks,links);
  if(errors.length)throw new Error(errors.join("\n"));
  const assets:ContentImportAsset[]=[];
  async function convert(block:WordBlock):Promise<ImportBlock> {
    const raw="rows" in block ? await rasterize(block as WordTable) : block as ImportBlock;
    const allowed=["kind","paragraph","text","spans","marker","level","indent","firstLine","hanging","rightIndent","defaultTabWidth",
      "tabStops","leadingTabs","alignment","rtl","alt","width","height","displayWidth"];
    const clean=Object.fromEntries(Object.entries(raw).filter(([k])=>allowed.includes(k))) as unknown as ImportBlock;
    if(raw.kind==="image") {
      const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(raw.uri??"");
      if(!match)throw new Error("Unsupported image. No material was saved.");
      const bytes=Uint8Array.from(atob(match[2]),s=>s.charCodeAt(0));
      if(bytes.length>1572864)throw new Error("An image exceeds 1.5 MB. Split a large table in Word.");
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(n=>n.toString(16).padStart(2,"0")).join("");
      const storagePath="sha256/"+hash+"."+(match[1]==="image/jpeg"?"jpg":match[1].split("/")[1]);
      if(!assets.some(a=>a.storagePath===storagePath))assets.push({storagePath,sha256:hash,contentType:match[1],base64:match[2]});
      clean.storagePath=storagePath;
    }
    return clean;
  }
  const rows:ContentPackage["chunks"]=[];
  const ordered=[...chunks].sort((a,b)=>a.kind===b.kind?a.start-b.start:a.kind==="notes"?-1:1);
  const questionNumbers=new Map(ordered.filter(c=>c.kind==="qa").map((c,i)=>[c.code,i+1]));
  for(const [index,c] of ordered.entries()) {
    const doc=extraction.documents.find(d=>d.kind===c.kind)!;
    const source=wordBlocks(doc,c);
    const referencedNotes=wordFootnotes(doc,source);
    const blocks:ImportBlock[]=[];
    // Word may restart its outer list mid-document. Keep sublists and source spans intact.
    const questionMarker=c.kind==="qa"?source.find(b=>b.paragraph<=c.questionEnd! && b.kind==="list" &&
      (b as ImportBlock).level===0 && /^\d+[.)]$/.test((b as ImportBlock).marker??"")) as ImportBlock|undefined:undefined;
    let answerMarked=false;
    for(const b of source) {
      const converted=await convert(b);
      if(b===questionMarker)converted.marker=questionMarker.marker!.replace(/^\d+/,String(questionNumbers.get(c.code)));
      if(c.kind==="qa" && converted.kind!=="image") {
        if(b.paragraph<=c.questionEnd!)converted.kind="question";
        else if(!answerMarked && converted.spans?.some(s=>s.text.trim())) {
          answerMarked=true;
          if(converted.marker) {
            converted.spans=[{text:converted.marker+" "},...converted.spans];
            converted.marker="";
          }
          converted.kind="answer";
        }
      }
      blocks.push(converted);
    }
    const footnotes=[];
    for(const note of referencedNotes) {
      const nb=[];for(const b of note.blocks)nb.push(await convert(b));
      footnotes.push({id:note.id,blocks:nb});
    }
    const text=source.map(wordText).filter(Boolean).join("\n\n");
    const sourceNumbers=[...new Set([...text.matchAll(/\((\d{1,3})\)/g)].map(m=>Number(m[1])))];
    rows.push({program_id:extraction.program_id,language:"en",chunk_code:c.code,source_type:c.kind,
      workbook_title:extraction.workbook_title,siman:extraction.workbook_title,section_key:c.section,section_title:c.sectionTitle,
      chunk_title:c.title,chunk_summary:c.summary.trim()||null,content_markdown:text||"[Official diagram]",
      content_document:{version:1,language:"en",blocks,footnotes,
        ...{provenance:{source_path:doc.source_path,sha256:doc.sha256,paragraph_start:c.start,paragraph_end:c.end,
          ...(extraction.analysis?{ai_suggestion_run:extraction.analysis}:{}),
          ...(questionMarker?{question_number:questionNumbers.get(c.code),original_question_marker:questionMarker.marker}:{}),
          original_footnote_ids:referencedNotes.map(n=>({id:n.id,source_id:n.source_id}))}}},
      sort_order:(index+1)*10,official_shiur_number:c.shiur,estimated_minutes:null,difficulty:"core",
      tags:sourceNumbers.map(n=>"source:"+n),source_file_name:doc.filename,source_start_page:null,source_end_page:null,is_selectable:true});
  }
  return parseContentPackage(JSON.stringify({format:"myscp.content-package.v1",program_id:extraction.program_id,
    workbook_title:extraction.workbook_title,language:"en",chunks:rows,assets,
    links:links.flatMap(l=>[{parent:l.note,related:l.qa,relation_type:"related_qa"},{parent:l.qa,related:l.note,relation_type:"related_note"}])}));
}
