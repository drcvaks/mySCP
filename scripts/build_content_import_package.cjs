// Bundle reviewed rows and images into one browser-importable package. No network access.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname,"..");
const directory = path.join(root,"tmp/shiur-import-preview/challah-part2/import");
const sql = fs.readFileSync(path.join(root,"supabase/imports/202611220001_challah_part2.sql"),"utf8");
const source = JSON.parse(sql.split("$hc2_payload$")[1]);
const pkg = {format:"myscp.content-package.v1",program_id:source.program,workbook_title:source.workbook,language:"en",
  chunks:source.chunks,links:source.links,assets:source.assets.map(asset=>{
    const raw = fs.readFileSync(path.join(directory,asset.file));
    assert.equal(crypto.createHash("sha256").update(raw).digest("hex"),asset.sha256);
    return {storagePath:asset.storagePath,sha256:asset.sha256,contentType:asset.contentType,base64:raw.toString("base64")};
  })};
const out = path.join(directory,"mySCP_Challah_Part2_Reviewed.myscp.json");
fs.writeFileSync(out,JSON.stringify(pkg,null,2));
console.log("Prepared",out,"("+fs.statSync(out).size+" bytes). Nothing uploaded.");
