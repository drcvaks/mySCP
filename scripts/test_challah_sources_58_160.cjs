const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {chromium} = require('../tmp/webkit-tests/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'tmp/shiur-import-preview/challah-sources-parts2-3');
const data = JSON.parse(fs.readFileSync(path.join(dir, 'review-package.json'), 'utf8'));
assert.equal(data.chunks.length, 103);
assert.deepEqual(data.report.sources.map(s => s.number), Array.from({length:103}, (_,i) => 58+i));
assert.equal(new Set(data.chunks.map(c => c.chunk_code)).size, 103);
const byCode = new Map(data.references.map(c => [c.chunk_code,c]));
for (const s of data.report.sources) {
  const raw = fs.readFileSync(path.join(dir, s.asset));
  assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), s.sha256);
  assert(raw.length < 1572864);
  assert(s.cropBox[0] <= s.bounds[0] && s.cropBox[1] <= s.bounds[1]);
  assert(s.cropBox[2] >= s.bounds[2] && s.cropBox[3] >= s.bounds[3]);
  const expected = data.references.filter(c => c.tags.includes('source:'+s.number)).map(c=>c.chunk_code);
  assert.deepEqual(s.related, expected);
  for (const code of s.related) {
    assert(data.links.some(l=>l.parent===code && l.related===s.code && l.relation_type==='related_source'));
    if (byCode.get(code).source_type==='notes') assert(data.links.some(l=>l.parent===s.code && l.related===code && l.relation_type==='related_note'));
  }
}
assert(!data.chunks.some(c=>c.chunk_code==='HC1-S57'));
assert(data.links.some(l=>l.parent==='HC2-H2' && l.related==='HC1-S57'));
assert.deepEqual(data.report.qaOnlySources,[141]);
(async()=>{
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage();
    const failures=[];
    page.on('pageerror',e=>failures.push(e.message));
    page.on('request',r=>assert(r.url().startsWith('file:')||r.url().startsWith('data:')));
    await page.goto(pathToFileURL(path.join(dir,'index.html')).href);
    const shots=path.join(root,'tmp/challah-sources-qa');fs.mkdirSync(shots,{recursive:true});
    for (const width of [1440,390]) {
      await page.setViewportSize({width,height:900});
      for (const part of [2,3]) {
        await page.locator('[data-part="'+part+'"]').click();
        const numbers=data.report.sources.filter(s=>s.part===part).map(s=>s.number);
        for (const number of numbers) {
          await page.locator('[data-number="'+number+'"]').click();
          await page.locator('#viewer .sheet').evaluate(img=>img.decode());
          assert.equal(await page.locator('h2').innerText(),'Source '+number);
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
          assert(await page.locator('#viewer .sheet').evaluate(i=>i.naturalWidth>100 && i.naturalHeight>30));
        }
        await page.screenshot({path:path.join(shots,'part'+part+'-'+width+'.png'),fullPage:true});
      }
    }
    await page.setViewportSize({width:1440,height:900});
    await page.locator('[data-part="2"]').click();
    await page.locator('#choices [data-number="58"]').click();
    await page.locator('#viewer details').first().locator('summary').click();
    assert(await page.locator('#viewer details').first().evaluate(e=>e.open));
    await page.locator('#search').fill('HC2-H2');
    assert(await page.locator('#choices button').count()>0);
    await page.locator('#search').fill('not-a-source');
    assert.equal(await page.locator('#choices button').count(),0);
    await page.locator('#search').fill('');
    await page.locator('#printing img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
    await page.pdf({path:path.join(shots,'part2-print.pdf'),format:'A4',margin:{top:'10mm',bottom:'10mm',left:'10mm',right:'10mm'},printBackground:true});
    assert.deepEqual(failures,[]);
    console.log('PASS: 103 image hashes/crops, direct reference links, reuse of source 57, all sources on desktop/mobile, search and expandable references. No network or database writes.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
