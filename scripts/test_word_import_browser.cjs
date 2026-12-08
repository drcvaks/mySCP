// Synthetic authentication and intercepted Supabase only; no live project writes.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {chromium}=require("../tmp/webkit-tests/node_modules/playwright");
const {createContentImportDatabase}=require("./content_import_test_fixture.cjs");
const {USER}=require("./test_learning_programs.cjs");
async function main() {
  const root=path.resolve("tmp/content-import-web"),output=path.resolve("tmp/word-import-tests");
  fs.mkdirSync(output,{recursive:true});
  const server=http.createServer((req,res)=>{
    let file=path.resolve(root,"."+new URL(req.url,"http://localhost").pathname);
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())file=path.join(root,"index.html");
    const type={".js":"application/javascript",".html":"text/html",".ttf":"font/ttf",".png":"image/png"}[path.extname(file)]||"application/octet-stream";
    res.writeHead(200,{"Content-Type":type,"Cache-Control":"no-store"});fs.createReadStream(file).pipe(res);
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const base=process.env.MYSCP_TEST_DEV_URL||"http://localhost:"+server.address().port;
  process.env.MYSCP_TEST_URL=base;
  const {fixture,signIn}=require("./test_mobile_webkit.cjs");
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try {
    for(const width of [1440,390]) {
      const db=await createContentImportDatabase(),context=await browser.newContext({viewport:{width,height:width===390?844:1000},serviceWorkers:"block"});
      try {
        await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);await db.exec("set role authenticated");
        await fixture(context,"global_admin");
        const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*","content-type":"application/json"};
        let sources=0,savedPackage=null,aiCalls=0,refineCalls=0,firstRefine=null;
        const aiIds=[];
        await context.route("**/storage/v1/object/official-import-sources/**",async route=>{
          if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
          assert.equal(route.request().method(),"POST");
          assert.match(route.request().url(),/\/00000000-0000-4000-8000-000000000010\/[a-f0-9-]+\/(notes|qa)\.docx$/);
          sources++;await route.fulfill({status:200,headers,body:'{"Key":"private-source"}'});
        });
        await context.route("**/api/word-import",async route=>{
          assert.equal(sources,2);assert.match(route.request().headers().authorization,/^Bearer /);
          const input=route.request().postDataJSON();
          if(input.action==="refine") {
            refineCalls++;
            assert.equal(input.current_plan.chunks.length,23);
            assert(input.instruction.includes("topic"));
            assert.equal(input.extraction,undefined);
            if(refineCalls===1) {
              firstRefine=input;
              return route.fulfill({status:429,headers,body:JSON.stringify({error:"Shared daily AI limit reached."})});
            }
            assert.deepEqual(input,firstRefine,"Retry retains exact context and request ID");
            const proposal=JSON.parse(fs.readFileSync("tmp/word-ai-suggestion.json","utf8"));
            proposal.refinement=true;proposal.reply="I made the first topic title more specific.";
            proposal.chunks[0].title="Refined topic";
            proposal.audit.id="00000000-0000-4000-8000-000000000077";
            return route.fulfill({status:200,headers,body:JSON.stringify(proposal)});
          }
          if(input.action==="suggest") {
            aiCalls++;aiIds.push(input.request_id);
            assert.equal(input.code_prefix,"WORDTEST");
            assert.equal(input.extraction,undefined,"AI source text is not trusted from the browser");
            if(width===1440 && aiCalls===1)return route.fulfill({status:503,headers,
              body:JSON.stringify({error:"Gemini is not connected yet. Configure the private server GEMINI_API_KEY."})});
            return route.fulfill({status:200,headers,body:fs.readFileSync("tmp/word-ai-suggestion.json","utf8")});
          }
          assert.equal(input.code_prefix,width===1440?"WORDTEST":"");assert.equal(input.program_id,"winter-5787");
          await route.fulfill({status:200,headers,body:fs.readFileSync("tmp/word-extraction.json","utf8")});
        });
        await context.route("**/rest/v1/rpc/content_library_import",async route=>{
          if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
          const a=route.request().postDataJSON();
          assert.notEqual(a.action,"approve","Word import never approves automatically");
          if(a.package)savedPackage=a.package;
          try {
            const result=(await db.query("select public.content_library_import($1,$2,$3::jsonb,$4) result",
              [a.action,a.target_id,a.package?JSON.stringify(a.package):null,a.expected_hash])).rows[0].result;
            await route.fulfill({status:200,headers,body:JSON.stringify(result)});
          }catch(e){await route.fulfill({status:400,headers,body:JSON.stringify({message:e.message})});}
        });
        const page=await context.newPage();page.setDefaultTimeout(20000);
        const errors=[];page.on("pageerror",e=>errors.push(e.message));
        await signIn(page);await page.goto(base+"/global-admin");
        await page.getByRole("button",{name:"Import Word Documents",exact:true}).click();
        await page.getByRole("heading",{name:"Word Import",exact:true}).waitFor();
        await page.getByLabel("Packet Title",{exact:true}).fill("Word Import Test");
        if(width===1440)await page.getByLabel("Packet Code",{exact:true}).fill("WORDTEST");
        const folder="Content/Hafrashas Challah Part 2/Hafrashas Challah Part 2";
        await page.getByLabel("Notes (.docx)",{exact:true}).setInputFiles(path.join(folder,fs.readdirSync(folder).find(n=>n.startsWith("Notes")&&n.endsWith(".docx"))));
        await page.getByLabel("Q&A (.docx, optional)",{exact:true}).setInputFiles(path.join(folder,fs.readdirSync(folder).find(n=>n.startsWith("Q&A")&&n.endsWith(".docx"))));
        await page.getByRole("button",{name:"Extract Word",exact:true}).click();
        await page.getByText("Private extraction ready. No official content has been imported.",{exact:true}).waitFor();
        assert.equal(await page.getByLabel("Packet Code",{exact:true}).inputValue(),"WORDTEST");
        const extraction=JSON.parse(fs.readFileSync("tmp/word-extraction.json","utf8"));
        const notesDoc=extraction.documents.find(d=>d.kind==="notes");
        const previewIds=()=>page.locator('iframe[title="Word source preview"]').evaluate(frame=>{
          const html=new DOMParser().parseFromString(frame.getAttribute("srcdoc"),"text/html");
          return [...html.querySelectorAll(".rich-document>section>div>span")].map(s=>Number(s.textContent.replace(/\D/g,"")));
        });
        const expectedIds=(start,end)=>{
          const ids=new Set();
          const visit=b=>b.rows?b.rows.flat().forEach(cell=>cell.blocks.forEach(visit)):
            (b.spans||[]).forEach(s=>{if(s.footnote)ids.add(s.footnote);});
          notesDoc.units.filter(u=>u.paragraph>=start&&u.paragraph<=end).flatMap(u=>u.blocks).forEach(visit);
          return notesDoc.footnotes.filter(n=>ids.has(n.id)).map(n=>n.id);
        };
        assert.deepEqual(await previewIds(),expectedIds(extraction.proposals[0].start,extraction.proposals[0].end));
        assert((await previewIds()).length<29,"A chunk preview must not repeat all source notes");
        await page.getByLabel("All paragraphs",{exact:true}).check();
        assert.equal((await previewIds()).length,29,"Full source view retains every source note");
        await page.getByLabel("All paragraphs",{exact:true}).uncheck();
        await page.getByLabel("Split before paragraph",{exact:true}).fill("5");
        await page.getByRole("button",{name:"Split",exact:true}).click();
        await page.getByRole("navigation",{name:"Proposed chunks"}).getByRole("button",{name:/WORDTEST-H1_2/}).click();
        await page.getByLabel("Chunk code",{exact:true}).fill("WORDTEST-H2");
        assert.deepEqual(await previewIds(),expectedIds(5,25),"Split preview uses only references in its new range");
        await page.getByLabel("WORDTEST-Q1 · Question 1",{exact:true}).check();
        page.once("dialog",dialog=>dialog.accept());
        await page.getByRole("button",{name:"Suggest Chunks with AI",exact:true}).click();
        if(width===1440) {
          await page.getByRole("alert").filter({hasText:"Gemini is not connected yet"}).waitFor();
          assert.equal(await page.getByLabel("Last paragraph",{exact:true}).inputValue(),"25","An AI error leaves edits unchanged");
          await page.getByRole("button",{name:"Check AI Analysis",exact:true}).click();
        }
        await page.getByText("AI suggestions ready for review. Your current chunking has not changed.",{exact:true}).waitFor();
        assert.equal(await page.getByLabel("Last paragraph",{exact:true}).inputValue(),"25","Suggestions do not apply automatically");
        if(width===1440)assert.equal(aiIds[0],aiIds[1],"Retry checks the same analysis request");
        page.once("dialog",dialog=>dialog.accept());
        await page.getByRole("button",{name:"Apply AI Suggestions",exact:true}).click();
        assert.equal(await page.getByLabel("Last paragraph",{exact:true}).inputValue(),"13");
        assert.equal(await page.getByLabel("Chunk title",{exact:true}).inputValue(),"Topic");
        await page.screenshot({path:path.join(output,"word-ai-"+width+".png"),fullPage:true});
        assert.equal(await page.getByRole("button",{name:"Refine AI Suggestions",exact:true}).count(),0);
        assert.equal(await page.getByLabel("Refinement request",{exact:true}).count(),0);
        assert.equal(refineCalls,0,"Hidden refinement must not send model requests");
        assert.equal(await page.getByLabel("Last paragraph",{exact:true}).inputValue(),"13");
        assert.equal(aiCalls,width===1440?2:1);
        assert(await page.getByRole("button",{name:"Open Import Review",exact:true}).isEnabled());
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.screenshot({path:path.join(output,"word-editor-"+width+".png"),fullPage:true});
        await page.getByRole("button",{name:"Open Import Review",exact:true}).click();
        const review=page.getByTestId("content-import-review");
        await review.getByRole("heading",{name:"Import Review",exact:true}).waitFor({timeout:60000});
        await review.getByRole("button",{name:"Save Draft",exact:true}).click();
        await review.getByText("Draft saved. Nothing has been added to the official library.",{exact:true}).waitFor();
        assert.equal(savedPackage.chunks.length,23);
        assert.equal(savedPackage.links.length,2*JSON.parse(fs.readFileSync("tmp/word-ai-suggestion.json","utf8")).links.length);
        savedPackage.chunks.filter(c=>c.source_type==="qa").forEach((c,i)=>{
          const marker=c.content_document.blocks.find(b=>b.kind==="question" && /^\d+[.)]$/.test(b.marker??""));
          assert.equal(marker.marker,(i+1)+")");
        });
        assert.equal(savedPackage.chunks.filter(c=>c.source_type==="notes").reduce((n,c)=>n+c.content_document.footnotes.length,0),29);
        const tables=savedPackage.assets.filter(a=>a.contentType==="image/png").filter(a=>
          savedPackage.chunks.some(c=>c.content_document.blocks.some(b=>b.storagePath===a.storagePath&&b.alt.startsWith("Official table"))));
        assert.equal(tables.length,3);
        for(const [i,a] of tables.entries()) {
          const pixels=await page.evaluate(async asset=>{
            const img=new Image();img.src="data:"+asset.contentType+";base64,"+asset.base64;await img.decode();
            const canvas=document.createElement("canvas");canvas.width=img.width;canvas.height=img.height;
            const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);const p=ctx.getImageData(0,0,img.width,img.height).data;
            let ink=0;for(let n=0;n<p.length;n+=4)if(p[n]<200&&p[n+1]<200&&p[n+2]<200&&p[n+3]>0)ink++;
            return {width:img.width,height:img.height,ink};
          },a);
          assert(pixels.width>=900 && pixels.height>30 && pixels.ink>1000,"Rasterized table must contain visible text/graphics");
          fs.writeFileSync(path.join(output,"table-"+i+".png"),Buffer.from(a.base64,"base64"));
        }
        fs.writeFileSync(path.join(output,"generated-package.json"),JSON.stringify(savedPackage));
        assert.equal((await db.query("select count(*)::int n from public.content_chunks where chunk_code like 'WORDTEST-%'")).rows[0].n,0);
        assert.deepEqual(errors,[]);
        await page.screenshot({path:path.join(output,"word-review-"+width+".png")});
        console.log("PASS: "+width+"px Word upload, AI failure/retry/proposal/apply/restore, continuous Q&A, nonblank tables and private review.");
      }finally{await context.close();await db.close();}
    }
    for(const role of ["participant","local_rabbi"]) {
      const context=await browser.newContext();await fixture(context,role);
      const page=await context.newPage();await signIn(page);await page.goto(base+"/word-import");
      await page.waitForURL(base+"/dashboard");assert.equal(await page.getByRole("heading",{name:"Word Import",exact:true}).count(),0);
      await context.close();
    }
    console.log("PASS: non-admin direct Word route denied.");
  }finally{await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
