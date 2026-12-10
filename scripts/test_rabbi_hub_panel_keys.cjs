// Test the screen's actual key expressions with React DOM; no server or Supabase needed.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
const {chromium}=require('../tmp/webkit-tests/node_modules/playwright');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'app/(tabs)/rabbi-hub.tsx'),'utf8');
const ast=ts.createSourceFile('rabbi-hub.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const keys={};
function visit(node){
 if((ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node))&&['AutomaticModelQuestions','ChaburahReviewResults'].includes(node.tagName.getText(ast))){
  const key=node.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.text==='key');
  assert(key&&key.initializer&&ts.isJsxExpression(key.initializer));
  keys[node.tagName.getText(ast)]=key.initializer.expression.getText(ast);
 }
 ts.forEachChild(node,visit);
}
visit(ast);assert.equal(Object.keys(keys).length,2);
const keyFn=e=>new Function('managedChaburahId','selectedProgramId','return '+e);
for(const cid of ['chaburah-a','chaburah-b'])for(const pid of ['winter-5787','summer-5787'])
 assert.notEqual(keyFn(keys.AutomaticModelQuestions)(cid,pid),keyFn(keys.ChaburahReviewResults)(cid,pid));
// Bundle the installed React development runtime for a fully offline browser test.
const modules=new Map();
function collect(file){
 file=require.resolve(file);if(modules.has(file))return;
 const code=fs.readFileSync(file,'utf8'),deps={};modules.set(file,{code,deps});
 for(const match of code.matchAll(/require\(['"]([^'"]+)['"]\)/g)){
  const resolved=require.resolve(match[1],{paths:[path.dirname(file)]});deps[match[1]]=resolved;collect(resolved);
 }
}
const react=require.resolve('react'),dom=require.resolve('react-dom/client');collect(react);collect(dom);
const runtime='const process={env:{NODE_ENV:"development"}}; const mods={'+[...modules].map(([id,m])=>JSON.stringify(id)+':[function(module,exports,require){'+m.code+'\n},'+JSON.stringify(m.deps)+']').join(',')+'};const cache={};function load(id){if(cache[id])return cache[id].exports;const m={exports:{}};cache[id]=m;mods[id][0](m,m.exports,n=>load(mods[id][1][n]));return m.exports;}';
async function main(){
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>r.abort());
   await page.setContent('<main id="app"></main>');
   await page.addScriptTag({content:runtime+'\nwindow.React=load('+JSON.stringify(react)+');window.ReactDOM=load('+JSON.stringify(dom)+');'});
   const result=await page.evaluate(async keys=>{
    const React=window.React,root=window.ReactDOM.createRoot(document.getElementById('app'));
    const makeKey=e=>new Function('managedChaburahId','selectedProgramId','return '+e);
    const warnings=[],originalError=console.error;
    console.error=(...args)=>{warnings.push(args.join(' '));originalError(...args);};
    function Automatic(){const [expanded,setExpanded]=React.useState(false);return React.createElement('section',null,
     React.createElement('label',null,React.createElement('input',{type:'checkbox',defaultChecked:true}),'Automatically include official model questions'),
     React.createElement('button',{onClick:()=>setExpanded(x=>!x)},expanded?'Hide automatic questions':'View automatic questions'));}
    function Results(){return React.createElement('section',{'data-results':true},'Chaburah Results');}
    async function render(a,b,pid,loading,tool='quick-review'){
     root.render(React.createElement('main',null,null,loading?React.createElement('p',null,'Refreshing...'):null,
      tool==='quick-review'?React.createElement(Automatic,{key:a('chaburah-a',pid)}):null,
      React.createElement('div',null,'Week '+(loading?2:1)),null,
      tool==='quick-review'?React.createElement(Results,{key:b('chaburah-a',pid)}):null));
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    }
    // Confirm the old screen identities trigger React's duplicate-key diagnostic.
    const old=(cid,pid)=>cid+'/'+pid;
    await render(old,old,'winter-5787',false);
    const reproduced=warnings.some(w=>/same key/.test(w));
    root.unmount();document.getElementById('app').textContent='';
    console.error=originalError;
    return {reproduced};
   },keys);
   assert(result.reproduced,'Original shared keys must reproduce the React warning');
   const fixed=await page.evaluate(async keys=>{
    const React=window.React,root=window.ReactDOM.createRoot(document.getElementById('app'));
    const a=new Function('managedChaburahId','selectedProgramId','return '+keys.AutomaticModelQuestions);
    const b=new Function('managedChaburahId','selectedProgramId','return '+keys.ChaburahReviewResults);
    const warnings=[],originalError=console.error;console.error=(...args)=>{warnings.push(args.join(' '));};
    function Automatic(){return React.createElement('label',null,React.createElement('input',{type:'checkbox',defaultChecked:true}),'Automatically include official model questions');}
    function Results(){return React.createElement('section',{'data-results':true},'Chaburah Results');}
    const counts=[];
    for(let i=0;i<40;i++){
     const pid=i%4<2?'winter-5787':'summer-5787',cid=i%10<5?'chaburah-a':'chaburah-b',show=i%7!==0;
     root.render(React.createElement('main',null,null,i%2?React.createElement('p',null,'Refreshing...'):null,
      show?React.createElement(Automatic,{key:a(cid,pid)}):null,
      React.createElement('div',null,'Week '+(i%16+1)),null,
      show?React.createElement(Results,{key:b(cid,pid)}):null));
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     counts.push({checkboxes:document.querySelectorAll('input[type="checkbox"]').length,results:document.querySelectorAll('[data-results]').length,expected:show?1:0});
    }
    console.error=originalError;root.unmount();return {counts,warnings};
   },keys);
   for(const c of fixed.counts){assert.equal(c.checkboxes,c.expected);assert.equal(c.results,c.expected);}
   assert.deepEqual(fixed.warnings,[]);assert.deepEqual(errors,[]);await page.close();
   console.log('PASS '+width+'px: original duplicate-key warning reproduced; distinct screen keys retain exactly one panel through 40 refresh/week/program/chaburah/tool updates.');
  }
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
