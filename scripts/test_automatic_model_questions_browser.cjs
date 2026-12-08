// Synthetic users and intercepted APIs only; no live Supabase reads/writes.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {chromium}=require("../tmp/webkit-tests/node_modules/playwright");
const {fixture,signIn}=require("./test_mobile_webkit.cjs");
const base=process.env.MYSCP_TEST_URL||"http://localhost:8081";
const cid="00000000-0000-4000-8000-000000000020";
async function main(){
  const browser=await chromium.launch({channel:"msedge",headless:true});
  fs.mkdirSync("tmp/automatic-model-tests",{recursive:true});
  try{
    for(const width of [1440,390]){
      const context=await browser.newContext({viewport:{width,height:1000},serviceWorkers:"block"});
      const settings=[
        {chaburah_id:cid,program_id:"winter-5787",current_week:1,auto_model_questions:true},
        {chaburah_id:cid,program_id:"summer-5787",current_week:1,auto_model_questions:false}
      ];
      const questions=[
        {id:"automatic",source_question_id:"official",is_automatic_model:true,prompt:"Automatic official question",enabled:true},
        {id:"manual",is_automatic_model:false,prompt:"My explicitly published question",enabled:true}
      ].map(q=>({chaburah_id:cid,program_id:"winter-5787",topic:"Challah",week:1,kind:"true_false",
        choices:["True","False"],visibility:"chaburah",publication_status:"published",
        is_library_question:false,is_model_question:false,...q}));
      await fixture(context,"global_admin",{chaburah_programs:settings,review_questions:questions});
      let fail=false;const writes=[];
      await context.route("**/rest/v1/chaburah_programs?*",async route=>{
        if(route.request().method()!=="PATCH")return route.fallback();
        const headers={"access-control-allow-origin":"*","content-type":"application/json"};
        if(fail)return route.fulfill({status:400,headers,body:JSON.stringify({message:"Test setting update denied"})});
        const args=route.request().postDataJSON(),url=new URL(route.request().url());
        assert.equal(url.searchParams.get("chaburah_id"),"eq."+cid);
        const pid=url.searchParams.get("program_id").slice(3);writes.push({pid,...args});
        const row=settings.find(s=>s.program_id===pid);row.auto_model_questions=args.auto_model_questions;
        questions.filter(q=>q.program_id===pid&&q.is_automatic_model).forEach(q=>q.enabled=args.auto_model_questions);
        await route.fulfill({status:200,headers,body:JSON.stringify(row)});
      });
      const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
      try{
        await signIn(page);await page.goto(base+"/rabbi-hub");
        const checkbox=page.getByRole("checkbox",{name:"Automatically include official model questions",exact:true});
        await checkbox.waitFor();assert(await checkbox.isChecked());
        assert.equal(writes.length,0,"Loading a default must not send a setting update");
        await page.getByRole("button",{name:/View automatic questions/}).click();
        await page.getByText("1. Automatic official question",{exact:true}).waitFor();
        await page.screenshot({path:path.resolve("tmp/automatic-model-tests/on-"+width+".png"),fullPage:true});
        await checkbox.click();await page.getByText("Automatic model questions disabled. Explicitly published questions are unchanged.",{exact:true}).waitFor();
        assert(!(await checkbox.isChecked()));
        assert.equal(questions.find(q=>q.id==="manual").enabled,true);
        assert.equal(await page.getByRole("button",{name:/View automatic questions/}).count(),0);
        await checkbox.click();await page.getByText("Automatic model questions enabled for all weeks.",{exact:true}).waitFor();
        assert(await checkbox.isChecked());assert.equal(questions.find(q=>q.id==="automatic").enabled,true);
        fail=true;await checkbox.click();await page.getByText("Test setting update denied",{exact:true}).waitFor();
        assert(await checkbox.isChecked(),"Failed save keeps previous setting");
        fail=false;
        await page.getByRole("button",{name:"Summer 5787",exact:true}).click();
        assert(!(await checkbox.isChecked()),"Setting is separate for each program");
        await page.getByRole("button",{name:"Winter 5787",exact:true}).click();
        assert(await checkbox.isChecked());
        assert(writes.every(w=>w.pid==="winter-5787"));
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        assert.deepEqual(errors,[]);
        await page.goto(base+"/review");
        await page.getByText("Automatic official question",{exact:true}).waitFor();
        console.log("PASS: "+width+"px default checkbox, automatic list, toggle/save failure, manual preservation, program isolation and participant Review visibility.");
      }finally{await context.close();}
    }
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
