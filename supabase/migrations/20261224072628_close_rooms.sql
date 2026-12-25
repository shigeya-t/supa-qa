-- ルームの締め切り: 期限が来たら Cron が自動で締め切る
--
-- 方針
--   * closes_at は締め切りの予定日時、closed_at は実際に締め切られた日時。
--     受付中かどうかは closed_at だけで決まるので、画面と DB の判断がずれない。
--   * 締め切り後は質問と投票(取り消しを含む)を受け付けない。閲覧と主催者の管理は続けられる。

create extension if not exists pg_cron with schema pg_catalog;

-- 既存のルームには、この変更の適用から24時間の猶予がつく
alter table public.rooms
  add column closes_at timestamptz not null default now() + interval '24 hours',
  add column closed_at timestamptz;
create index on public.rooms (closes_at) where closed_at is null;

-- ---------------------------------------------------------------------------
-- 締め切り日時の変更(主催者)
-- ---------------------------------------------------------------------------

-- closed_at は主催者にも直接は書かせず、下のトリガーと Cron が決める
grant update (closes_at) on public.rooms to authenticated;

create policy "主催者は締め切り日時を変えられる" on public.rooms
  for update to authenticated
  using (host_id = (select auth.uid()))
  with check (host_id = (select auth.uid()));

-- 過去や現在にすれば即時に締め切り、未来にすれば受付中に戻る
create function private.apply_deadline()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.closed_at := case when new.closes_at <= now() then now() end;
  return new;
end;
$$;

create trigger apply_deadline
  before insert or update of closes_at on public.rooms
  for each row execute function private.apply_deadline();

-- ---------------------------------------------------------------------------
-- 自動締め切り(毎分)
-- ---------------------------------------------------------------------------

create function private.close_expired_rooms()
returns void
language sql security definer set search_path = ''
as $$
  update public.rooms set closed_at = now()
  where closed_at is null and closes_at <= now();
$$;

select cron.schedule(
  'close-expired-rooms', '* * * * *',
  'select private.close_expired_rooms()'
);

-- 毎分の実行履歴がたまり続けないよう、7日分だけ残す
select cron.schedule(
  'purge-cron-history', '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);

-- ---------------------------------------------------------------------------
-- 締め切り後は質問と投票を受け付けない
-- ---------------------------------------------------------------------------

create function private.is_room_open(target_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.rooms r where r.id = target_room_id and r.closed_at is null
  );
$$;

drop policy "参加者は質問を投稿できる" on public.questions;
create policy "参加者は受付中に質問を投稿できる" on public.questions
  for insert to authenticated
  with check (private.is_room_member(room_id) and private.is_room_open(room_id));

create or replace function private.can_vote_on(target_question_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.questions q
    join public.rooms r on r.id = q.room_id
    join public.room_members m on m.room_id = q.room_id
    where q.id = target_question_id
      and not q.is_hidden
      and r.closed_at is null
      and m.user_id = (select auth.uid())
  );
$$;

drop policy "自分の票だけ取り消せる" on public.votes;
create policy "自分の票だけ受付中に取り消せる" on public.votes
  for delete to authenticated
  using (user_id = (select auth.uid()) and private.can_vote_on(question_id));

-- ---------------------------------------------------------------------------
-- 締め切りの変化を参加者に配信する
-- ---------------------------------------------------------------------------

create function private.broadcast_room()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('closes_at', new.closes_at, 'closed_at', new.closed_at),
    'room',
    'room:' || new.id,
    true
  );
  return null;
end;
$$;

create trigger broadcast_room
  after update on public.rooms
  for each row
  when ((old.closes_at, old.closed_at) is distinct from (new.closes_at, new.closed_at))
  execute function private.broadcast_room();

revoke execute on function
  private.apply_deadline(), private.close_expired_rooms(),
  private.is_room_open(uuid), private.broadcast_room()
  from public;
grant execute on function private.is_room_open(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 作成時に締め切り日時を指定できるようにする(引数が変わるので作り直す)
-- ---------------------------------------------------------------------------

drop function public.create_room(text);

create function public.create_room(title text, closes_at timestamptz default null)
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
    bytes := extensions.gen_random_bytes(6);
    select string_agg(substr(alphabet, get_byte(bytes, i) % 32 + 1, 1), '')
      into new_code
      from generate_series(0, 5) as i;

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

revoke execute on function public.create_room(text, timestamptz) from public, anon;
grant execute on function public.create_room(text, timestamptz) to authenticated;
