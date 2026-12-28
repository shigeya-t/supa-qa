-- 新しい参加コードを6文字から8文字にする。
-- join_room には回数制限がなく、6文字(約10.7億通り)だとルームが増えるほど総当たりで当てやすい。
-- 8文字(約1.1兆通り)なら1,024倍難しくなる。すでにある6文字のコードは、そのまま使える

alter table public.rooms
  drop constraint rooms_code_check,
  add constraint rooms_code_check check (code ~ '^([A-HJ-NP-Z2-9]{6}|[A-HJ-NP-Z2-9]{8})$');

create or replace function public.create_room(title text, closes_at timestamptz default null)
returns public.rooms
language plpgsql security definer set search_path = ''
as $$
declare
  -- 読み間違えやすい I, O, 0, 1 を除いた32文字
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes    bytea;
  new_code text;
  new_room public.rooms;
begin
  -- 匿名ユーザーのロールも authenticated なので、JWT の is_anonymous で見分ける
  if (select auth.uid()) is null
    or coalesce((select auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'login required' using errcode = '42501';
  end if;

  loop
    bytes := extensions.gen_random_bytes(8);
    select string_agg(substr(alphabet, get_byte(bytes, i) % 32 + 1, 1), '')
      into new_code
      from generate_series(0, 7) as i;

    insert into public.rooms (code, title, host_id, closes_at)
      values (
        new_code,
        btrim(create_room.title),
        (select auth.uid()),
        coalesce(create_room.closes_at, now() + interval '24 hours')
      )
      on conflict (code) do nothing
      returning * into new_room;
    exit when found;
  end loop;

  insert into public.room_members (room_id, user_id)
    values (new_room.id, new_room.host_id);

  return new_room;
end;
$$;
