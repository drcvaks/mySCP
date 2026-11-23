// Execute only in isolated PostgreSQL. Never connects to Supabase.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createLegacyDatabase } = require("./test_learning_programs.cjs");
async function main() {
  const db = await createLegacyDatabase();
  const sql = fs.readFileSync("supabase/imports/202611220001_challah_part2.sql", "utf8");
  const payload = JSON.parse(sql.split("$hc2_payload$")[1]);
  try {
    await db.exec(`
      create type public.content_source_type as enum ('notes','qa','source','intro','pace');
      create type public.content_difficulty as enum ('core','advanced','practical');
      alter table public.content_chunks alter column id set default gen_random_uuid();
      alter table public.content_chunks alter column source_type type public.content_source_type using source_type::public.content_source_type;
      alter table public.content_chunks add column siman text default 'Summer',
        add column workbook_title text default 'Summer', add column chunk_title text default 'Summer',
        add column chunk_summary text, add column content_markdown text default 'Original Summer text',
        add column sort_order integer default 1, add column official_shiur_number smallint,
        add column estimated_minutes smallint, add column difficulty public.content_difficulty default 'core',
        add column tags text[] default '{}', add column source_file_name text, add column source_start_page integer,
        add column source_end_page integer, add column is_selectable boolean default true,
        add column language text not null default 'en' check (language='en'),
        add column updated_at timestamptz default now();
      alter table public.content_chunk_links add column relation_type text default 'related_qa';
      alter table public.content_chunk_links add unique(parent_chunk_id,related_chunk_id,relation_type);
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean default false);
      create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
    `);
    await db.exec(fs.readFileSync("supabase/migrations/202610070001_learning_programs.sql", "utf8"));
    await db.exec(fs.readFileSync("supabase/migrations/202610070002_rich_learning_content.sql", "utf8"));
    await db.exec(`
      insert into public.content_chunks(chunk_code,source_type,program_id,workbook_title,content_markdown)
        values ('HC1-A1','notes','winter-5787','Hafrashas Challah Part 1','Approved Part 1');
    `);
    const snapshot = async () => {
      const result = {};
      for (const table of ["content_chunks","content_chunk_links","review_packets","review_packet_items","learning_files","review_questions","review_sessions"]) {
        result[table] = (await db.query("select to_jsonb(t) as row from public." + table + " t order by to_jsonb(t)::text")).rows;
      }
      return result;
    };
    const before = await snapshot();
    await assert.rejects(db.exec(sql), /images are missing/);
    await db.exec("rollback");
    assert.deepEqual(await snapshot(), before);
    for (const asset of payload.assets) await db.query("insert into storage.objects values ($1,$2)", [payload.bucket,asset.storagePath]);
    await db.exec("insert into public.content_chunks(chunk_code,source_type,program_id) values ('HC2-H1','notes','summer-5786')");
    await assert.rejects(db.exec(sql), /Existing Part 2 content differs/);
    await db.exec("rollback");
    await db.exec("delete from public.content_chunks where chunk_code='HC2-H1'");
    const broken = structuredClone(payload);
    broken.links[0].related = "HC1-A1";
    await assert.rejects(db.exec(sql.replace(sql.split("$hc2_payload$")[1],JSON.stringify(broken))), /Invalid or unresolved/);
    await db.exec("rollback");
    assert.deepEqual(await snapshot(), before);
    await db.exec(sql);
    const after = await snapshot();
    const untouched = {...after, content_chunks:after.content_chunks.filter(({row})=>!row.chunk_code.startsWith("HC2-")),
      content_chunk_links:[]};
    assert.deepEqual(untouched,before);
    const rows = (await db.query("select * from public.content_chunks where chunk_code like 'HC2-%' order by chunk_code")).rows;
    assert.equal(rows.length,44);
    assert.equal(rows.filter(r=>r.source_type==="notes").length,31);
    assert.equal(rows.filter(r=>r.source_type==="qa").length,13);
    assert.equal(rows.reduce((n,r)=>n+r.content_document.footnotes.length,0),29);
    assert.equal(after.content_chunk_links.length,116);
    assert(rows.every(r=>r.content_document.provenance.sha256.length===64));
    await db.exec(sql);
    assert.deepEqual(await snapshot(),after);
    await db.exec("update public.content_chunks set content_markdown='Human revision' where chunk_code='HC2-H1'");
    const edited = await snapshot();
    await assert.rejects(db.exec(sql), /Existing Part 2 content differs/);
    await db.exec("rollback");
    assert.deepEqual(await snapshot(),edited);
    console.log("PASS: SQL executes; 44 chunks/116 links/29 footnotes; source provenance retained; missing assets/collisions/bad links roll back; unchanged reimport is a no-op; human revisions protected; Part 1, Summer and packets unchanged.");
  } finally { await db.close(); }
}
main().catch(error=>{console.error(error.message,error.where??"");process.exitCode=1;});
