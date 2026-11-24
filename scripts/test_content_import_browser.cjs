// Production browser workflow using isolated PostgreSQL and intercepted APIs only.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {createContentImportDatabase}=require("./content_import_test_fixture.cjs");
const {USER}=require("./test_learning_programs.cjs");
const {chromium}=require("../tmp/webkit-tests/node_modules/playwright");
const root=path.resolve("tmp/content-import-web");
const output=path.resolve("tmp/content-import-tests");
const raw=fs.readFileSync("tmp/shiur-import-preview/challah-part2/import/mySCP_Challah_Part2_Reviewed.myscp.json");
async function main(){
  fs.mkdirSync(output,{recursive:true});
  const server=http.createServer((req,res)=>{
    let file=path.resolve(root,"."+new URL(req.url,"http://localhost").pathname);
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())file=path.join(root,"index.html");
    const type={".js":"application/javascript",".html":"text/html",".ttf":"font/ttf",".png":"image/png"}[path.extname(file)]||"application/octet-stream";
    res.writeHead(200,{"Content-Type":type,"Cache-Control":"no-store"});fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base="http://localhost:"+server.address().port;
  process.env.MYSCP_TEST_URL=base;
  const {fixture,signIn}=require("./test_mobile_webkit.cjs");
  const browser=await chromium.launch({channel:"msedge",headless:true});
  let page;
  try{
    for(const width of [1440,390]){
      const db=await createContentImportDatabase();
      const context=await browser.newContext({viewport:{width,height:width===390?844:1000},serviceWorkers:"block"});
      try{
        await db.query("select set_config('request.jwt.claim.sub',$1,false)",[USER]);await db.exec("set role authenticated");
        await fixture(context,"global_admin");
        const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*","content-type":"application/json"};
        const images=new Map();let uploadCount=0,failOnce=width===1440,lostReceipt=false;
        await context.route("**/rest/v1/rpc/content_library_import",async route=>{
          if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
          const a=route.request().postDataJSON();
          try{
            const result=(await db.query("select public.content_library_import($1,$2,$3::jsonb,$4) result",
              [a.action,a.target_id,a.package?JSON.stringify(a.package):null,a.expected_hash])).rows[0].result;
            if(width===390 && a.action==="approve" && !lostReceipt){
              lostReceipt=true;
              return route.fulfill({status:503,headers,body:JSON.stringify({message:"Simulated lost approval receipt"})});
            }
            await route.fulfill({status:200,headers,body:JSON.stringify(result)});
          }catch(error){await route.fulfill({status:400,headers,body:JSON.stringify({code:"P0001",message:error.message})});}
        });
        await context.route("**/storage/v1/object/**",async route=>{
          const request=route.request(),url=new URL(request.url());
          if(request.method()==="OPTIONS")return route.fulfill({status:204,headers});
          const name=url.pathname.slice(url.pathname.indexOf("sha256/"));
          if(request.method()==="GET"){
            const bytes=images.get(name);
            return route.fulfill(bytes?{status:200,headers:{"access-control-allow-origin":"*"},body:bytes}
              :{status:404,headers,body:JSON.stringify({statusCode:"404",error:"not_found",message:"Object not found"})});
          }
          uploadCount++;
          if(failOnce && uploadCount===2){failOnce=false;return route.fulfill({status:500,headers,body:JSON.stringify({message:"Simulated upload interruption"})});}
          const bytes=request.postDataBuffer();images.set(name,bytes);
          await db.exec("reset role");
          await db.query("insert into storage.objects values($1,$2,$3)",["official-learning-materials",name,{size:bytes.length,mimetype:request.headers()["content-type"]}]);
          await db.exec("set role authenticated");
          await route.fulfill({status:200,headers,body:JSON.stringify({Key:"official-learning-materials/"+name})});
        });
        page=await context.newPage();page.setDefaultTimeout(15000);
        const errors=[];page.on("pageerror",error=>errors.push(error.message));
        await signIn(page);await page.goto(base+"/global-admin");
        const tool=page.getByTestId("content-library-import");
        await tool.getByRole("button",{name:"Choose JSON Package",exact:true}).waitFor();
        const chooser=page.waitForEvent("filechooser");
        await tool.getByRole("button",{name:"Choose JSON Package",exact:true}).click();
        await (await chooser).setFiles({name:"Challah-Part2.myscp.json",mimeType:"application/json",buffer:raw});
        assert.equal(await tool.locator("img").count(),0,"Launcher no longer contains the reading pane");
        await tool.getByRole("button",{name:"Open Review",exact:true}).click();
        const review=page.getByTestId("content-import-review");
        await review.getByRole("heading",{name:"Import Review",exact:true}).waitFor();
        async function selectCloth(){
          if((await page.viewportSize()).width<760)await review.getByRole("button",{name:"Sections",exact:true}).click();
          await review.getByRole("button",{name:/^Section I:/}).click();
          await review.getByRole("button",{name:"View I3: Cloth covering: Semak vs Maharil",exact:true}).click();
          await review.getByText("Cloth covering: Semak vs Maharil",{exact:true}).first().waitFor();
        }
        await selectCloth();
        assert.equal(images.size,0,"Local preview does not upload");
        assert(await review.locator("img").count()>0);
        await review.getByRole("tab",{name:"Full Section",exact:true}).click();
        assert.equal(await review.getByTestId("import-review-chunk").count(),5);
        await review.getByRole("tab",{name:"Chunk",exact:true}).click();
        await review.getByRole("button",{name:"Q5",exact:true}).click();
        assert.equal(await review.getByRole("tab",{name:/^Q&A/}).getAttribute("aria-selected"),"true");
        await review.getByRole("button",{name:"I3",exact:true}).click();
        await review.getByRole("button",{name:"Save Draft",exact:true}).click();
        await review.getByText("Draft saved. Nothing has been added to the official library.",{exact:true}).waitFor();
        await page.waitForURL(/\/import-review\?draft=/);
        const savedUrl=page.url();
        await page.reload();
        await review.getByRole("button",{name:"Check Library",exact:true}).click();
        await selectCloth();
        assert.equal(page.url(),savedUrl,"Saved drafts reopen directly after refresh");
        if(width===390){
          await page.setViewportSize({width:844,height:390});
          await review.getByTestId("import-review-navigator").waitFor({state:"visible"});
          assert(await review.getByTestId("import-review-reading").evaluate(el=>el.clientHeight)>=100);
          await page.screenshot({path:path.join(output,"review-landscape.png")});
          await page.setViewportSize({width:390,height:844});
        }
        assert(await review.getByTestId("import-review-reading").evaluate(el=>el.clientHeight)>=250);
        assert.equal((await db.query("select count(*)::int n from public.content_chunks where chunk_code like 'HC2-%'")).rows[0].n,0);
        assert(await review.getByRole("button",{name:"Approve & Import",exact:true}).isDisabled());
        await review.getByRole("switch",{name:"I reviewed the text, images and material links"}).click();
        if(width===1440){
          page.once("dialog",dialog=>dialog.dismiss());
          await review.getByRole("button",{name:"Approve & Import",exact:true}).click();
          assert.equal(images.size,0,"Canceled confirmation writes no assets");
          page.once("dialog",dialog=>dialog.accept());
          await review.getByRole("button",{name:"Approve & Import",exact:true}).click();
          await review.getByText(/Image upload did not complete/).waitFor();
          assert.equal(images.size,1);
          assert.equal((await db.query("select count(*)::int n from public.content_chunks where chunk_code like 'HC2-%'")).rows[0].n,0);
          await review.getByRole("button",{name:"Check Library",exact:true}).click();
        }
        await review.getByRole("button",{name:"Approve & Import",exact:true}).waitFor({state:"visible"});
        page.once("dialog",dialog=>dialog.accept());
        await review.getByRole("button",{name:"Approve & Import",exact:true}).click();
        await review.getByText("Imported 44 chunks and 116 links. Existing material was retained.",{exact:true}).waitFor();
        assert.equal(images.size,6);
        assert.equal((await db.query("select count(*)::int n from public.content_chunks where chunk_code like 'HC2-%'")).rows[0].n,44);
        assert(await review.getByRole("button",{name:"Approve & Import",exact:true}).isDisabled());
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.screenshot({path:path.join(output,"import-"+width+".png")});
        await review.getByRole("button",{name:"Global Admin",exact:true}).click();
        await page.waitForURL(base+"/global-admin");
        await tool.getByRole("button",{name:"Open Review",exact:true}).last().click();
        await review.getByRole("button",{name:"Approve & Import",exact:true}).waitFor({state:"visible"});
        assert(await review.getByRole("button",{name:"Approve & Import",exact:true}).isDisabled());
        assert.deepEqual(errors,[]);
        console.log("PASS: "+width+"px local preview, private draft, reviewer gate, approval, images and real isolated SQL.");
      }finally{await context.close();await db.close();}
    }
    for(const role of ["participant","local_rabbi"]){
      const context=await browser.newContext();
      await fixture(context,role);
      let privateRequests=0;
      await context.route("**/rest/v1/rpc/content_library_import",route=>{privateRequests++;return route.abort();});
      page=await context.newPage();await signIn(page);
      await page.goto(base+"/import-review?draft=00000000-0000-4000-8000-000000000001");
      await page.waitForURL(base+"/dashboard");
      assert.equal(await page.getByTestId("content-import-review").count(),0);
      assert.equal(privateRequests,0);
      await context.close();
    }
  }catch(error){
    if(page&&!page.isClosed())await page.screenshot({path:path.join(output,"failure.png"),fullPage:true}).catch(()=>{});
    throw error;
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
