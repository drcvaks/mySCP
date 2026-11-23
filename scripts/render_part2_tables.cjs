const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require("../tmp/webkit-tests/node_modules/playwright");
const out = path.resolve(__dirname, "../tmp/shiur-import-preview/challah-part2");
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent(fs.readFileSync(path.join(out, "index.html"), "utf8"));
    const tables = JSON.parse(fs.readFileSync(path.join(out, "tables.json"), "utf8"));
    for (const table of tables) {
      await page.evaluate(table => {
        document.querySelector("header").remove();
        document.querySelector(".workspace").innerHTML = '<main class="document" style="width:900px"></main>';
        document.querySelector(".workspace").style.cssText = "display:block;padding:0;width:900px;margin:0;background:white";
        document.querySelector("main").innerHTML = block(table);
      }, table);
      await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
      await page.locator("#table-" + table.tableNumber).screenshot({ path: path.join(out, "assets", "table-" + table.tableNumber + ".png"), animations: "disabled" });
      // Restore the source page before rendering the next table.
      await page.goto("about:blank");
      await page.setContent(fs.readFileSync(path.join(out, "index.html"), "utf8"));
    }
    assert.deepEqual(errors, []);
    console.log("Rendered all three tables from original cells and graphics.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
