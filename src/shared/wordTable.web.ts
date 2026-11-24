import { toPng } from "html-to-image";
import type { WordTable } from "./wordImport";
import type { ImportBlock } from "./ImportDocument";
import { renderRichDocument } from "./richDocumentHtml";

export function wordTableHtml(table:WordTable) {
  return '<table style="border-collapse:collapse;width:100%;table-layout:fixed;background:#fff;color:#111;font:16px Arial,sans-serif">' +
    table.rows.map(row=>"<tr>"+row.map(cell=>'<td colspan="'+cell.colspan+'" rowspan="'+cell.rowspan+
      '" style="border:1px solid #777;padding:8px;vertical-align:top;overflow-wrap:anywhere">'+
      renderRichDocument({version:1,language:"en",blocks:cell.blocks,footnotes:[]})+"</td>").join("")+"</tr>").join("")+"</table>";
}
export async function rasterizeWordTable(table:WordTable):Promise<ImportBlock> {
  const node=document.createElement("div");
  node.style.cssText="position:fixed;left:-10000px;top:0;width:900px;padding:8px;background:white;pointer-events:none";
  node.innerHTML=wordTableHtml(table);
  document.body.appendChild(node);
  try {
    await Promise.all(Array.from(node.querySelectorAll("img")).map(img=>img.decode()));
    await document.fonts.ready;
    const height=node.scrollHeight;
    if(height>3000)throw new Error("Split this large table in Word before importing.");
    const uri=await toPng(node,{pixelRatio:1.5,backgroundColor:"#ffffff",skipFonts:true,
      style:{position:"static",left:"0",top:"0"}});
    return {kind:"image",paragraph:table.paragraph,uri,alt:"Official table at paragraph "+table.paragraph,
      width:1374,height:Math.ceil(height*1.5),displayWidth:900};
  } finally {node.remove();}
}
