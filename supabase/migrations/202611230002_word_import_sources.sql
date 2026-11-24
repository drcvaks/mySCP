-- Originals are private audit files, never participant resources.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('official-import-sources','official-import-sources',false,2097152,
  array['application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

create policy "Global admins read Word originals"
on storage.objects for select to authenticated
using(bucket_id='official-import-sources' and private.is_global_admin());

create policy "Global admins upload owned Word originals"
on storage.objects for insert to authenticated
with check(bucket_id='official-import-sources' and private.is_global_admin()
  and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(notes|qa)\.docx$'));
