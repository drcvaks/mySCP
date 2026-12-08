import { validateWordChunks, WordChunk, WordExtraction, WordLink } from "./wordImport";
export interface WordAiSuggestion {
  reply?:string;refinement?:boolean;
  chunks:WordChunk[];links:WordLink[];warnings:string[];
  audit:NonNullable<WordExtraction["analysis"]>;
  usage:{input_tokens:number|null;output_tokens:number|null;reserved_usd:number;provider:"gemini";cached:boolean};
}
export function readWordAiSuggestion(data:WordExtraction,value:unknown):WordAiSuggestion {
  const result=value as WordAiSuggestion;
  const invalid=()=>{throw new Error("Invalid AI suggestions. Your existing chunking was kept.");};
  if(result?.refinement!==undefined && result.refinement!==true)return invalid();
  if(result?.refinement && (typeof result.reply!=="string" || !result.reply.trim() || result.reply.length>1500))return invalid();
  if(!result || !Array.isArray(result.chunks) || !Array.isArray(result.links) ||
    !Array.isArray(result.warnings) || !result.warnings.every(w=>typeof w==="string" && w.length<=1000) ||
    !result.audit || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(result.audit.id) || !/^[a-f0-9]{64}$/.test(result.audit.source_hash) ||
    result.audit.model!=="gemini-3.1-flash-lite" || result.audit.prompt_version!=="word-chunks-v2-gemini" ||
    !result.usage || typeof result.usage.cached!=="boolean" || result.usage.reserved_usd!==0 || result.usage.provider!=="gemini" ||
    [result.usage.input_tokens,result.usage.output_tokens].some(n=>n!==null && (!Number.isInteger(n) || n<0 || n>1000000)))return invalid();
  try {
    if(validateWordChunks(data,result.chunks,result.links).length)return invalid();
    const oldQa=data.proposals.filter(c=>c.kind==="qa");
    const newQa=result.chunks.filter(c=>c.kind==="qa");
    if(newQa.length!==oldQa.length)return invalid();
    for(const original of oldQa) {
      const proposed=newQa.find(c=>c.code===original.code);
      if(!proposed || proposed.start!==original.start || proposed.end!==original.end ||
        proposed.questionEnd!==original.questionEnd || proposed.section!==original.section ||
        proposed.sectionTitle!==original.sectionTitle || proposed.shiur!==original.shiur)return invalid();
    }
    for(const c of result.chunks.filter(c=>c.kind==="notes")) {
      if(!data.proposals.some(p=>p.kind==="notes" && p.section===c.section && p.sectionTitle===c.sectionTitle &&
        p.start<=c.start && p.end>=c.end && p.shiur===c.shiur))return invalid();
    }
  }catch {return invalid();}
  return result;
}

export function wordRefinementPlan(chunks:WordChunk[],links:WordLink[]) {
  return {chunks:chunks.map(({code,kind,section,sectionTitle,title,summary,start,end,questionEnd,shiur})=>
    ({code,kind,section,sectionTitle,title,summary,start,end,questionEnd,shiur})),
    links:links.map(({note,qa})=>({note,qa}))};
}

export function keepWordAiWeeks(proposed:WordChunk[],current:WordChunk[]) {
  let conflicts=0;
  const chunks=proposed.map(c=>{
    const weeks=new Set(current.filter(old=>old.kind===c.kind && old.start<=c.end && old.end>=c.start).map(old=>old.shiur));
    if(weeks.size>1)conflicts++;
    return {...c,shiur:weeks.size===1?[...weeks][0]:null};
  });
  return {chunks,conflicts};
}
