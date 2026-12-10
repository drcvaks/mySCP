// Local fixture verification and screenshots only. No Supabase or model calls.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {chromium}=require("../tmp/webkit-tests/node_modules/playwright");
const {load,data,tableHtml}=require("./render_challah_part3_preview.cjs");
const out=path.resolve("tmp/shiur-import-preview/challah-part3"),shots=path.resolve("tmp/challah-part3-qa");
const content=load("src/shared/documentContent.ts");
const audit=JSON.parse(fs.readFileSync(path.join(out,"source-audit.json"),"utf8"));
assert.equal(data.chunks.length,59);assert.equal(data.links.length,36);
assert.equal(data.links.filter(l=>l.recommended).length,33);
assert(data.links.every(l=>l.status==="pending"));
assert.equal(new Set(data.chunks.map(c=>c.chunk_code)).size,59);
assert(data.chunks.every(c=>c.official_shiur_number===null && c.chunk_summary===null));
const notes=data.chunks.filter(c=>c.source_type==="notes"),qa=data.chunks.filter(c=>c.source_type==="qa");
assert.equal(notes.length,40);assert.equal(qa.length,19);
assert.deepEqual([...new Set(notes.map(c=>c.section_key))],[..."MNOPQRSTUV","CONCLUSION"]);
assert.equal(notes.reduce((n,c)=>n+c.content_document.footnotes.length,0),25);
assert.equal(data.report.stats.headerImages,1);
assert(data.headerLogo.uri.startsWith("data:image/png;base64,"));
for(const kind of ["notes","qa"]){
  const ranges=data.chunks.filter(c=>c.source_type===kind).flatMap(c=>Array.from(
    {length:c.source_span.last_paragraph-c.source_span.first_paragraph+1},(_,i)=>c.source_span.first_paragraph+i));
  assert.deepEqual(ranges,Array.from({length:audit[kind].paragraphs.length},(_,i)=>i));
  for(const c of data.chunks.filter(c=>c.source_type===kind))for(const block of c.content_document.blocks){
    if(block.kind==="table"||block.kind==="image")continue;
    const original=audit[kind].paragraphs[block.paragraph-1];
    for(const key of ["spans","indent","firstLine","hanging","rightIndent","leadingTabs","tabStops","defaultTabWidth","alignment","rtl"])
      assert.deepEqual(block[key],original[key],c.chunk_code+" changed original formatting: "+key);
    if(block.kind!=="question")assert.equal(block.marker,original.marker);
  }
}
for(const c of notes){
  const refs=new Set(c.content_document.blocks.flatMap(b=>b.spans||[]).filter(s=>s.footnote).map(s=>s.footnote));
  assert.deepEqual(c.content_document.footnotes.map(n=>n.id).sort((a,b)=>a-b),[...refs].sort((a,b)=>a-b));
}
qa.forEach((c,i)=>{
  const question=c.content_document.blocks.find(b=>b.kind==="question");
  assert.equal(question.marker,(i+1)+")");
  assert.equal(c.question_number,i+1);
});
const lists=qa[6].content_document.blocks.filter(b=>b.kind==="list").map(b=>b.marker);
assert.deepEqual(lists,["1.","2.","3.","4.","1.","2.","3.","4.","5."]);
assert.equal(qa[10].original_question_marker,"1)");
assert.equal(qa[16].original_question_marker,"1)");
assert.equal(notes.find(c=>c.chunk_code==="HC3-T2").source_span.first_paragraph,125);
assert.equal(notes.find(c=>c.chunk_code==="HC3-T1").source_span.last_paragraph,124);
for(const doc of data.report.sourceFiles){
  const file=path.resolve("Content/Hafrashas Challah Part 3/Hafrashas Challah Part 3",doc.filename);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),doc.sha256);
}
async function main(){
  fs.mkdirSync(shots,{recursive:true});fs.mkdirSync(path.join(out,"assets"),{recursive:true});
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try{
    const tablePage=await browser.newPage({viewport:{width:1200,height:1200},deviceScaleFactor:2});
    const native=structuredClone(data.chunks);
    for(const table of data.tables){
      await tablePage.setContent('<html><meta charset="utf-8"><body style="margin:0;background:#fff"><div id="capture" style="width:1100px;padding:12px;background:#fff">'+tableHtml(table)+'</div></body></html>');
      const png=await tablePage.locator("#capture").screenshot();
      fs.writeFileSync(path.join(out,"assets","table-"+table.tableNumber+".png"),png);
      const uri="data:image/png;base64,"+png.toString("base64");
      const pixels=await tablePage.evaluate(async uri=>{
        const image=new Image();image.src=uri;await image.decode();
        const canvas=document.createElement("canvas");canvas.width=image.width;canvas.height=image.height;
        const context=canvas.getContext("2d");context.drawImage(image,0,0);
        const data=context.getImageData(0,0,image.width,image.height).data;let ink=0;
        for(let i=0;i<data.length;i+=4)if(data[i]<180&&data[i+1]<180&&data[i+2]<180)ink++;
        return {width:image.width,height:image.height,ink};
      },uri);
      assert(pixels.width>=2000&&pixels.height>150&&pixels.ink>10000,"Table raster must contain real text");
      for(const c of native)c.content_document.blocks=c.content_document.blocks.map(b=>b.kind==="table"&&b.tableNumber===table.tableNumber?
        {kind:"image",paragraph:b.paragraph,uri,alt:"Original comparison table "+b.tableNumber,
          width:pixels.width,height:pixels.height,displayWidth:900}:b);
    }
    await tablePage.close();
    assert(native.every(c=>content.readRichContent(c.content_document)),"Native version must satisfy existing rich-document v1");
    fs.writeFileSync(path.join(out,"app-rendering.json"),JSON.stringify({
      format:"myscp.part3-native-preview.v1",approval:"pending",chunks:native.map(c=>{
        delete c.rendered_html;return c;
      }),links:data.links,tables:data.tables},null,2));
    for(const width of [1440,390]){
      const page=await browser.newPage({viewport:{width,height:1000}}),errors=[],requests=[];
      page.on("pageerror",e=>errors.push(e.message));
      page.on("request",request=>requests.push(request.url()));
      await page.setContent(fs.readFileSync(path.join(out,"index.html"),"utf8"));
      for(const c of data.chunks){
        await page.evaluate(code=>choose(code),c.chunk_code);
        assert(await page.locator(".source-logo").evaluate(img=>img.complete&&img.naturalWidth>0),"Original SCP header logo must load");
        assert((await page.locator("#position").textContent()).includes(c.source_type==="qa"?"Question "+c.question_number:c.chunk_code.slice(4)));
        const ids=await page.locator(".chunk-footnotes .rich-document>section>div>span").allTextContents();
        assert.deepEqual(ids,c.content_document.footnotes.map(n=>"["+n.id+"]"));
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),c.chunk_code+" overflows "+width);
        assert(await page.locator(".chunk-footnotes .rich-document>section>div>span").evaluateAll(labels=>labels.every(label=>{
          const range=document.createRange();range.selectNodeContents(label);return range.getClientRects().length===1;
        })),c.chunk_code+" wraps a footnote label");
        await page.screenshot({path:path.join(shots,width+"-"+c.chunk_code+".png"),fullPage:true});
      }
      await page.evaluate(()=>choose("HC3-P3"));
      await page.getByRole("button",{name:/Question 5 .*The bracha/}).click();
      assert((await page.locator("#position").textContent()).startsWith("Question 5"));
      await page.getByRole("button",{name:/P3 - Halacha and customs/}).click();
      assert((await page.locator("#position").textContent()).startsWith("P3"));
      await page.locator('select[aria-label="Review link P3 to Q05"]').selectOption("approved");
      const download=page.waitForEvent("download");await page.getByRole("button",{name:"Download review decisions",exact:true}).click();
      const downloaded=await download;const file=await downloaded.path();
      const decisions=JSON.parse(fs.readFileSync(file,"utf8"));
      assert.equal(decisions.links.find(l=>l.note==="HC3-P3"&&l.qa==="HC3-Q05").status,"approved");
      assert.equal(decisions.approval,"pending","Link review never approves a whole import");
      await page.evaluate(()=>choose("HC3-V1"));await page.getByRole("button",{name:"Full section",exact:true}).click();
      assert.equal(await page.locator("article.paper").count(),8);
      await page.getByRole("button",{name:"Official Q&A",exact:true}).click();
      await page.getByRole("button",{name:"All questions",exact:true}).click();
      assert.equal(await page.locator("article.paper").count(),19);
      await page.getByRole("button",{name:"Review findings",exact:true}).click();
      assert(await page.locator("#findings").isVisible());
      assert.deepEqual(errors,[]);assert.deepEqual(requests.filter(url=>!url.startsWith("data:")&&!url.startsWith("blob:")),[],"Offline preview must not contact any server");
      await page.close();console.log("PASS: all 59 chunks at "+width+"px, per-chunk footnotes, continuous questions, nested lists, reciprocal navigation, review decisions, full sections, all questions, no external requests.");
    }
    console.log("PASS: source coverage/hashes, exact Q&A, all 25 footnotes, two nonblank native-compatible table images and 36 unapproved links.");
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
