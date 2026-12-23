-- 主催者ログイン、参加者数の表示、質問の管理(回答済み・非表示)
--
-- 方針
--   * ルームを作れるのはメールでログインしたユーザーだけ。参加者は匿名のまま。
--   * 非表示の質問は RLS で主催者以外から隠し、配信にも本文を載せない。

alter table public.questions
  add column is_answered boolean not null default false,
  add column is_hidden   boolean not null default false;

-- ---------------------------------------------------------------------------
-- 権限と RLS
-- ---------------------------------------------------------------------------

grant select (is_answered, is_hidden) on public.questions to authenticated;
-- 主催者でも本文や票数は変えられない
grant update (is_answered, is_hidden) on public.questions to authenticated;

create function private.is_room_host(target_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.rooms r
    where r.id = target_room_id and r.host_id = (select auth.uid())
  );
$$;
revoke execute on function private.is_room_host(uuid) from public;
grant execute on function private.is_room_host(uuid) to authenticated;

drop policy "参加者は質問を読める" on public.questions;
create policy "参加者は質問を読める(非表示は主催者だけ)" on public.questions
  for select to authenticated
  using (
    private.is_room_member(room_id)
    and (not is_hidden or private.is_room_host(room_id))
  );

create policy "主催者は質問を管理できる" on public.questions
  for update to authenticated
  using (private.is_room_host(room_id))
  with check (private.is_room_host(room_id));

-- 非表示の質問には投票できない
create or replace function private.can_vote_on(target_question_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.questions q
    join public.room_members m on m.room_id = q.room_id
    where q.id = target_question_id
      and not q.is_hidden
      and m.user_id = (select auth.uid())
  );
$$;

-- ---------------------------------------------------------------------------
-- ルームの作成はログインした主催者だけ
-- ---------------------------------------------------------------------------

create or replace function public.create_room(title text)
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

    insert into public.rooms (code, title, host_id)
      values (new_code, btrim(create_room.title), (select auth.uid()))
      on conflict (code) do nothing
      returning * into new_room;
    exit when found;
  end loop;

  insert into public.room_members (room_id, user_id)
    values (new_room.id, new_room.host_id);

  return new_room;
end;
$$;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

-- チャンネルには主催者以外もいるので、非表示の質問は ID だけを知らせる
create or replace function private.broadcast_question()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.is_hidden then
    perform realtime.send(
      jsonb_build_object('id', new.id),
      'question_hidden',
      'room:' || new.room_id,
      true
    );
  else
    perform realtime.send(
      jsonb_build_object(
        'id', new.id,
        'room_id', new.room_id,
        'author_name', new.author_name,
        'body', new.body,
        'vote_count', new.vote_count,
        'created_at', new.created_at,
        'is_answered', new.is_answered,
        'is_hidden', new.is_hidden
      ),
      'question',
      'room:' || new.room_id,
      true
    );
  end if;
  return null;
end;
$$;

drop policy "参加者はルームの配信を受信できる" on realtime.messages;
create policy "参加者はルームの配信と在席状況を受信できる" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and exists (
      select 1 from public.rooms r
      where 'room:' || r.id = (select realtime.topic())
    )
  );

-- 送信できるのは自分の在席状況(presence)だけ。broadcast は許可しない
create policy "参加者は自分の在席を知らせられる" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and exists (
      select 1 from public.rooms r
      where 'room:' || r.id = (select realtime.topic())
    )
  );
