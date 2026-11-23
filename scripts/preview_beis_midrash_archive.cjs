const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const input = process.argv[2] ?? path.join(root, "Content", "Beis Midrash",
  "mySCP_Challah_Attribution_Complete_Package_v3", "mySCP_Challah_Beis_Midrash_Attribution_DRAFT_v3.json");
const archive = JSON.parse(fs.readFileSync(input, "utf8").replace(/^\uFEFF/, ""));
assert.equal(archive.format, "myscp.beis_midrash_curated_whatsapp.v3_complete_source_attribution_draft");
assert.equal(archive.entries.length, 25);
const sql = fs.readFileSync(path.join(root, "supabase/imports/202610070002_challah_part1.sql"), "utf8");
const catalog = JSON.parse(sql.split("$hc1_payload$")[1]).chunks;
const topicKeys = new Set();
const messageKeys = new Set();
const categories = { torah_discussion: "torah", practical_case: "torah", notes_clarification: "notes",
  teaching_tip: "teaching", resource: "resources" };
const stats = { topics: 0, messages: 0, notes: 0, qa: 0, unmatched: 0, missingOriginals: 0,
  missingMedia: 0, resources: 0, invalidUrls: 0, redactions: 0, namedSenders: 0, unnamedSenders: 0 };
const contactPattern = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?:\+\s*)?(?:\(\d{2,4}\)|\d)(?:[ .()\-\u00a0]*\d){8,}(?!\d)/gi;
function withoutContacts(value) {
  return value.replace(contactPattern, () => {
    stats.redactions++;
    return "[contact detail hidden]";
  });
}
function safe(value) {
  assert.equal(typeof value, "string");
  // Do not carry contact details or link tokens into the rendered editorial copy.
  return value.replace(/https?:\/\/[^\s<>]+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?<!\w)\+?\d(?:[ .()-]*\d){8,}(?!\w)/gi, () => {
    stats.redactions++;
    return "[redacted]";
  });
}
function resource(r) {
  stats.resources++;
  try {
    const url = new URL(r.url);
    if (url.protocol !== "https:" || url.username || url.password || r.url.length > 2048) throw new Error();
    return { host: url.hostname, status: "Unverified external link" };
  } catch {
    stats.invalidUrls++;
    return { host: "", status: "Missing or unsupported URL" };
  }
}
const topics = archive.entries.map(e => {
  assert.match(e.import_key, /^CH-WA-\d{3}$/);
  assert(!topicKeys.has(e.import_key), "Duplicate topic key");
  topicKeys.add(e.import_key);
  assert.equal(e.publication_status, "draft_review_required");
  assert.equal(e.official_halacha, false);
  const category = categories[e.entry_type];
  assert(category);
  const links = [["notes", e.chunk_codes], ["qa", e.qa_codes]].flatMap(([type, codes]) => [...new Set(codes)].map(code => {
    assert.match(code, /^HC\d+-[A-Z]\d+$/);
    const matches = catalog.filter(c => c.program_id === "winter-5787" && c.chunk_code === code && c.source_type === type);
    const match = matches.length === 1;
    stats[match ? type : "unmatched"]++;
    const compatible = category !== "notes" || type === "notes";
    return { type, code, title: match ? matches[0].chunk_title : "", match, compatible };
  }));
  const anonymous = new Map();
  const timeline = [...e.source_messages].sort((a, b) => a.timestamp_local_as_exported.localeCompare(b.timestamp_local_as_exported)).map(m => {
    assert(typeof m.message_key === "string" && m.message_key, "Missing message key");
    assert(!messageKeys.has(m.message_key), "Duplicate message key");
    messageKeys.add(m.message_key);
    assert.match(m.timestamp_local_as_exported, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    const missingMedia = /media omitted/i.test(m.original_text ?? "");
    stats.missingMedia += Number(missingMedia);
    stats.missingOriginals += Number(!m.original_text);
    const identity = String(m.sender_display_name_raw ?? "").trim();
    const name = withoutContacts(identity);
    const named = /\p{L}/u.test(identity) && name === identity && !/^https?:/i.test(identity);
    stats[named ? "namedSenders" : "unnamedSenders"]++;
    const senderKey = m.sender_phone_raw || identity || m.message_key;
    if (!named && !anonymous.has(senderKey)) anonymous.set(senderKey, anonymous.size + 1);
    const original = typeof m.original_text === "string" ? withoutContacts(m.original_text)
      .replace(/^.*\b(?:password|passcode|api[ _-]?key|verification code)\s*[:=].*$/gim, () => {
        stats.redactions++;
        return "[credential hidden]";
      }) : "";
    return { time: m.timestamp_local_as_exported, sender: named ? name : "WhatsApp participant " + anonymous.get(senderKey),
      original, missingMedia };
  });
  stats.messages += timeline.length;
  const title = safe(e.title);
  const summary = safe(e.editorial_summary);
  const takeaways = e.discussion_takeaways.map(safe);
  assert(title.trim().length > 0 && [...title.trim()].length <= 160, "Title exceeds thread limit");
  assert(summary.trim().length > 0 && [...[summary, ...takeaways].join("\n").trim()].length <= 20000, "Editorial body exceeds thread limit");
  assert(links.length <= 20, "Too many material links");
  return { key: e.import_key, category, title, summary, takeaways, timeline, links,
    resources: e.external_resources.map(resource) };
});
stats.topics = topics.length;
const out = path.join(root, "tmp", "beis-midrash-archive-preview", "index.html");
fs.mkdirSync(path.dirname(out), { recursive: true });
const template = fs.readFileSync(path.join(__dirname, "beis_midrash_archive_preview.html"), "utf8");
fs.writeFileSync(out, template.replace("/* PREVIEW_DATA */", () => JSON.stringify({ topics, stats }).replace(/</g, "\\u003c")));
console.log(JSON.stringify({ ...stats, out }, null, 2));
