const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("../tmp/webkit-tests/node_modules/playwright");
const out = path.resolve(__dirname, "../tmp/shiur-import-preview/challah-part2");
const data = JSON.parse(fs.readFileSync(path.join(out, "review-package.json"), "utf8"));
const crypto = require("node:crypto");
const ts = require("typescript");
const payload = JSON.parse(fs.readFileSync(path.join(out, "import/payload.json"), "utf8"));
const contentModule = { exports: {} };
new Function("module", "exports", ts.transpileModule(fs.readFileSync(path.resolve(__dirname, "../src/shared/documentContent.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(contentModule, contentModule.exports);
assert.equal(payload.program, "winter-5787");
assert.equal(payload.workbook, "Hafrashas Challah Part 2");
assert.equal(payload.chunks.length, 44);
assert(!JSON.stringify(payload).includes("data:image"));
assert(payload.chunks.every(c => contentModule.exports.readRichContent(c.content_document)));
assert(payload.chunks.every(c => c.source_start_page === null && c.source_end_page === null));
for (const asset of payload.assets) {
  const raw = fs.readFileSync(path.join(out, "import", asset.file));
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"), asset.sha256);
  assert.equal(raw.length, asset.bytes);
}
assert.equal(data.chunks.length, 44);
assert.equal(data.chunks.filter(c => c.source_type === "notes").length, 31);
assert.equal(data.chunks.filter(c => c.source_type === "qa").length, 13);
assert.equal(data.report.footnotesPreserved.length, 29);
assert.equal(data.links.length, 116);
assert.deepEqual(data.report.errors, []);
assert(data.chunks.every(c => c.source_matches_package));
assert(data.chunks.every(c => c.content_document.blocks.every(b => b.kind !== "table" && b.kind !== "unsupported")));
assert(data.chunks.filter(c => c.source_type === "qa").every(c =>
  c.content_document.blocks.some(b => b.kind === "question") && c.content_document.blocks.some(b => b.kind === "answer")));
for (const c of data.chunks) {
  for (const edge of data.links.filter(l => l.from_chunk_code === c.chunk_code)) {
    assert(data.links.some(l => l.from_chunk_code === edge.to_chunk_code && l.to_chunk_code === c.chunk_code && l.strength === edge.strength));
  }
}
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setContent(fs.readFileSync(path.join(out, "index.html"), "utf8"));
      for (const c of data.chunks) {
        await page.evaluate(code => choose(code), c.chunk_code);
        assert((await page.locator("#position").textContent()).includes(c.chunk_code));
        await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, c.chunk_code + " overflows");
        assert.equal(await page.evaluate(() => [...document.querySelectorAll(".marker")].every(marker => {
          if (!/^\[\d+\]$/.test(marker.textContent)) return true;
          const range = document.createRange();
          range.selectNodeContents(marker);
          return range.getClientRects().length === 1 && getComputedStyle(marker).whiteSpace === "nowrap";
        })), true, c.chunk_code + " footnote number wraps");
      }
      for (const code of ["HC2-H4", "HC2-I3", "HC2-K4", "HC2-L7", "HC2-Q2"]) {
        await page.evaluate(code => choose(code), code);
        await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
        await page.screenshot({ path: path.join(out, code + "-" + width + ".png"), fullPage: true });
      }
      await page.evaluate(() => { choose("HC2-Q2"); document.getElementById("full").click(); });
      assert(await page.locator(".paper").count() > 1);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("44 chunks checked on desktop and mobile; Q&A boundaries, links, footnotes, images and overflow passed.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
