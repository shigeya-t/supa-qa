-- ライブQ&A・投票: ルーム作成、匿名参加、質問、投票
--
-- 方針
--   * 参加コードを知っている人だけがルームに入れる。判定は room_members に一本化する。
--   * クライアントに許す操作は GRANT(列単位)と RLS で絞り、API サーバーは置かない。
--   * 質問の author_id は参加者に見せない(匿名性のため)。

create schema if not exists private;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------
-- テーブル
-- ---------------------------------------------------------------------------

create table public.rooms (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  title      text not null check (title ~ '[^[:space:]]' and char_length(title) <= 80),
  host_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.rooms (host_id);

create table public.room_members (
  room_id   uuid not null references public.rooms (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index on public.room_members (user_id);

create table public.questions (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.rooms (id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name text check (author_name ~ '[^[:space:]]' and char_length(author_name) <= 30),
  body        text not null check (body ~ '[^[:space:]]' and char_length(body) <= 300),
  vote_count  integer not null default 0 check (vote_count >= 0),
  created_at  timestamptz not null default now()
);
create index on public.questions (room_id);
create index on public.questions (author_id);

-- 主キーが「1人1票」を保証する
create table public.votes (
  question_id uuid not null references public.questions (id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (question_id, user_id)
);
create index on public.votes (user_id);

-- ---------------------------------------------------------------------------
-- 権限: いったん全部外し、必要な列・操作だけ許可する
-- ---------------------------------------------------------------------------

revoke all on public.rooms, public.room_members, public.questions, public.votes
  from anon, authenticated;

grant select on public.rooms to authenticated;

-- author_id は読めず、author_id / vote_count / created_at は書けない
grant select (id, room_id, author_name, body, vote_count, created_at)
  on public.questions to authenticated;
grant insert (room_id, author_name, body) on public.questions to authenticated;

grant select, delete on public.votes to authenticated;
grant insert (question_id) on public.votes to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.rooms        enable row level security;
alter table public.room_members enable row level security; -- ポリシーなし = 直接は触れない
alter table public.questions    enable row level security;
alter table public.votes        enable row level security;

create function private.is_room_member(target_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_members m
    where m.room_id = target_room_id and m.user_id = (select auth.uid())
  );
$$;

create function private.can_vote_on(target_question_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.questions q
    join public.room_members m on m.room_id = q.room_id
    where q.id = target_question_id and m.user_id = (select auth.uid())
  );
$$;

revoke execute on all functions in schema private from public;
grant execute on function private.is_room_member(uuid), private.can_vote_on(uuid)
  to authenticated;

create policy "参加者はルームを読める" on public.rooms
  for select to authenticated using (private.is_room_member(id));

create policy "参加者は質問を読める" on public.questions
  for select to authenticated using (private.is_room_member(room_id));

create policy "参加者は質問を投稿できる" on public.questions
  for insert to authenticated with check (private.is_room_member(room_id));

-- 誰が何に投票したかは本人にしか見えない。集計は questions.vote_count で見せる
create policy "自分の票だけ読める" on public.votes
  for select to authenticated using (user_id = (select auth.uid()));

create policy "参加者は投票できる" on public.votes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_vote_on(question_id));

create policy "自分の票だけ取り消せる" on public.votes
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- RPC: ルームの作成と参加
-- ---------------------------------------------------------------------------

create function public.create_room(title text)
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
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '42501';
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

-- コードが一致すれば参加者に加えてルームを返す。なければ0行
create function public.join_room(room_code text)
returns setof public.rooms
language plpgsql security definer set search_path = ''
as $$
declare
  target public.rooms;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into target from public.rooms r where r.code = upper(btrim(room_code));
  if not found then
    return;
  end if;

  insert into public.room_members (room_id, user_id)
    values (target.id, (select auth.uid()))
    on conflict do nothing;

  return next target;
end;
$$;

revoke execute on function public.create_room(text), public.join_room(text) from public, anon;
grant execute on function public.create_room(text), public.join_room(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 票数の集計と Realtime 配信
-- ---------------------------------------------------------------------------

create function private.sync_vote_count()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.questions set vote_count = vote_count + 1 where id = new.question_id;
  else
    update public.questions set vote_count = vote_count - 1 where id = old.question_id;
  end if;
  return null;
end;
$$;

create trigger sync_vote_count
  after insert or delete on public.votes
  for each row execute function private.sync_vote_count();

-- 行全体を流す realtime.broadcast_changes() だと author_id が漏れるため、
-- 見せてよい列だけを realtime.send() で配信する
create function private.broadcast_question()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'id', new.id,
      'room_id', new.room_id,
      'author_name', new.author_name,
      'body', new.body,
      'vote_count', new.vote_count,
      'created_at', new.created_at
    ),
    'question',
    'room:' || new.room_id,
    true
  );
  return null;
end;
$$;

create trigger broadcast_question
  after insert or update on public.questions
  for each row execute function private.broadcast_question();

revoke execute on function private.sync_vote_count(), private.broadcast_question() from public;

-- private チャンネル room:<room_id> は参加者だけが受信できる。
-- INSERT ポリシーがないので、クライアントからの送信(なりすまし配信)はできない
create policy "参加者はルームの配信を受信できる" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and exists (
      select 1 from public.rooms r
      where 'room:' || r.id = (select realtime.topic())
    )
  );
