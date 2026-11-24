import type { WordTable } from "./wordImport";
import type { ImportBlock } from "./ImportDocument";
export function wordTableHtml(_table:WordTable) {return "";}
export async function rasterizeWordTable(_table:WordTable):Promise<ImportBlock> {
  throw new Error("Word extraction is available in the web Global Admin.");
}
