const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const source = fs.readFileSync("app/(tabs)/shiur-builder.tsx", "utf8");
const helpers = source.slice(source.indexOf("function groupChunksBySection("), source.indexOf("function mapContentChunk("));
const js = ts.transpileModule(helpers, {compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;
const context = {SUMMER_PROGRAM:"summer-5786",hebrewSectionLabels:{A:"Aleph"}};
vm.createContext(context);
vm.runInContext(js,context);
for (const key of ["A","G","H","I","J","K","L"]) {
  const chunk = {sourceType:"qa",sectionKey:key,sectionTitle:"Test section",workbookTitle:"Hafrashas Challah Part 2",programId:"winter-5787",chunkCode:"HC2-Q1",language:"en"};
  assert.equal(context.sectionCodeForChunk(chunk),key);
  assert.equal(context.sectionTitleForChunk(chunk),"Q&A - Section "+key+" - Test section");
  assert.equal(context.sectionCodeForChunk({...chunk,programId:"summer-5786"}),"Q&A");
}
console.log("PASS: Part 1 and Part 2 Q&A sections group correctly; Summer behavior unchanged.");
const make = (part, section, order, number = 1) => ({
  id: part + section + number, sourceType:"notes", sectionKey:section, sectionTitle:section,
  workbookTitle:"Hafrashas Challah Part " + part, programId:"winter-5787",
  chunkCode:"HC" + part + "-" + section + number, sortOrder:order, language:"en"
});
const chunks = [make(1,"A",10),make(1,"B",20),make(2,"H",30),make(1,"C",40),
  make(1,"D",50),make(1,"E",60),make(1,"F",70),make(1,"G",80),
  make(2,"I",90),make(2,"J",100),make(2,"K",110),make(2,"L",120),make(2,"H",20,2)];
const sections = context.groupChunksBySection(chunks);
assert.deepEqual(Array.from(sections,s=>s.chunks[0].sectionKey),Array.from("ABCDEFGHIJKL"));
assert.deepEqual(Array.from(sections.find(s=>s.chunks[0].sectionKey==="H").chunks,c=>c.chunkCode),["HC2-H2","HC2-H1"]);
assert.deepEqual(Array.from(context.groupSelectedChunksBySection([chunks[2],chunks[0]]),s=>s.chunks[0].sectionKey),["H","A"]);
assert.deepEqual(Array.from(context.groupChunksBySection([make(10,"A",1),make(2,"H",2)]),s=>s.chunks[0].workbookTitle),
  ["Hafrashas Challah Part 2","Hafrashas Challah Part 10"]);
assert(source.includes(": materialSections.flatMap((section) => section.chunks)"));
console.log("PASS: interleaved library sections sort A-L by workbook; numeric workbook order and chunk order retained; selected packet order unchanged.");
