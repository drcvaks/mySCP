// Render with the app's existing rich-text and table renderers; no network or database access.
const fs=require("node:fs"),path=require("node:path"),ts=require("typescript");
const root=path.resolve(__dirname,".."),out=path.join(root,"tmp/shiur-import-preview/challah-part3");
function load(file,deps={}){
  const module={exports:{}},code=ts.transpileModule(fs.readFileSync(path.join(root,file),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  new Function("module","exports","require",code)(module,module.exports,name=>{
    if(name in deps)return deps[name];throw new Error("Unexpected dependency "+name);
  });return module.exports;
}
const content=load("src/shared/documentContent.ts");
const rich=load("src/shared/richDocumentHtml.ts",{"./documentContent":content});
const tables=load("src/shared/wordTable.web.ts",{"./richDocumentHtml":rich,
  "html-to-image":{toPng:()=>{throw new Error("Not used by static preview");}}});
function tableHtml(table){
  const total=table.columnWidths.reduce((n,w)=>n+w,0);
  const columns="<colgroup>"+table.columnWidths.map(w=>'<col style="width:'+100*w/total+'%">').join("")+"</colgroup>";
  return tables.wordTableHtml(table).replace(/(<table[^>]*>)/,"$1"+columns);
}
const data=JSON.parse(fs.readFileSync(path.join(out,"review-package.json"),"utf8"));
for(const c of data.chunks){
  c.rendered_html=c.content_document.blocks.map(b=>b.kind==="table"?
    '<figure class="source-table"><div class="table-scroll" data-table="'+b.tableNumber+'">'+tableHtml(b)+'</div><figcaption>Original comparison table '+b.tableNumber+'</figcaption></figure>':
    rich.renderRichDocument({version:1,language:"en",blocks:[b],footnotes:[]})).join("")+
    '<div class="chunk-footnotes">'+rich.renderRichDocument({version:1,language:"en",blocks:[],footnotes:c.content_document.footnotes})+"</div>";
}
data.table_html=data.tables.map(t=>({number:t.tableNumber,html:tableHtml(t)}));
const template=fs.readFileSync(path.join(root,"scripts/challah_part3_preview.html"),"utf8");
fs.writeFileSync(path.join(out,"index.html"),template.replace("__DATA__",JSON.stringify(data).replace(/</g,"\\u003c")));
console.log("Local preview: "+path.join(out,"index.html"));
module.exports={load,data,tableHtml};
