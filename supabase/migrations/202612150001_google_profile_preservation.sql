-- OAuth metadata must not overwrite names/cities maintained in mySCP Profile.
create or replace function public.handle_user_updated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set
    email = coalesce(new.email, ''),
    full_name = coalesce(nullif(full_name, ''), nullif(new.raw_user_meta_data ->> 'full_name', ''), ''),
    city = coalesce(nullif(city, ''), nullif(new.raw_user_meta_data ->> 'city', ''))
  where id = new.id;
  return new;
end;
$$;

revoke all on function public.handle_user_updated() from public;
