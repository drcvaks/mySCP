const fs=require("node:fs");
const {createLegacyDatabase}=require("./test_learning_programs.cjs");
async function createContentImportDatabase(){
  const db=await createLegacyDatabase();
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
    create table storage.objects(bucket_id text,name text,metadata jsonb,primary key(bucket_id,name));
    grant usage on schema storage to authenticated;
  `);
  await db.exec(fs.readFileSync("supabase/migrations/202610070001_learning_programs.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/202610070002_rich_learning_content.sql","utf8"));
  await db.exec("grant select on public.content_chunks to authenticated");
  await db.exec(fs.readFileSync("supabase/migrations/202611230001_content_library_import.sql","utf8"));
  return db;
}
module.exports={createContentImportDatabase};
