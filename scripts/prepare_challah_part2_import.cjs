// Compile the approved review artifacts into an additive-only SQL import.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const directory = path.join(root, "tmp/shiur-import-preview/challah-part2/import");
const payload = JSON.parse(fs.readFileSync(path.join(directory, "payload.json"), "utf8"));
const metadata = JSON.parse(fs.readFileSync(path.join(directory, "review-metadata.json"), "utf8"));
assert.equal(payload.chunks.length, 44);
assert.equal(payload.assets.length, 6);
assert.equal(payload.links.length, 116);
assert.deepEqual(metadata.report.errors, []);
assert(metadata.report.sourceFiles.every(file => file.matches));
for (const chunk of payload.chunks) {
  const source = metadata.provenance.find(item => item.code === chunk.chunk_code);
  assert(source);
  chunk.content_document.provenance = {
    file: chunk.source_file_name, sha256: source.sha256,
    paragraph_range: source.paragraph_range, paragraph_numbering: "python-docx-1-based"
  };
  chunk.content_document.editorial_links = metadata.links.filter(link => link.from_chunk_code === chunk.chunk_code)
    .map(link => ({ code: link.to_chunk_code, strength: link.strength }));
  if (chunk.source_type === "qa") {
    assert(source.question_text?.trim() && source.answer_text?.trim());
    chunk.content_document.official_question_text = source.question_text;
    chunk.content_document.official_answer_text = source.answer_text;
  }
}
for (const asset of payload.assets) {
  const raw = fs.readFileSync(path.join(directory, asset.file));
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"), asset.sha256);
}
const encoded = JSON.stringify(payload);
assert(!encoded.includes("$hc2_payload$"));
const template = fs.readFileSync(path.join(__dirname, "challah_part2_import_template.sql"), "utf8");
const output = path.join(root, "supabase/imports/202611220001_challah_part2.sql");
fs.writeFileSync(output, template.replace("__PAYLOAD__", () => encoded));
const manifest = { program: payload.program, workbook: payload.workbook, bucket: payload.bucket,
  assets: payload.assets, bytes: payload.assets.reduce((sum, asset) => sum + asset.bytes, 0) };
fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log("Prepared approved Part 2 SQL:", output);
console.log("44 chunks, 116 links, 6 shared assets. Nothing was uploaded or applied.");
