-- 質問の連投を制限し、同じ質問の埋め込みを重複して作らないようにする

-- ---------------------------------------------------------------------------
-- 連投の制限: 1つのルームに、1人1分5件まで
-- ---------------------------------------------------------------------------

create function private.limit_questions()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- 同時に送られても数え漏らさないよう、同じ人の投稿を順番に処理する
  perform pg_advisory_xact_lock(hashtextextended(new.room_id::text || new.author_id::text, 0));

  if (
    select count(*) from public.questions q
    where q.room_id = new.room_id
      and q.author_id = new.author_id
      and q.created_at > now() - interval '1 minute'
  ) >= 5 then
    -- PostgREST は PTxyz を HTTP ステータス xyz として返す
    raise exception 'too many questions' using errcode = 'PT429';
  end if;
  return new;
end;
$$;
revoke execute on function private.limit_questions() from public;

create trigger limit_questions
  before insert on public.questions
  for each row execute function private.limit_questions();

-- ---------------------------------------------------------------------------
-- 埋め込みの重複防止と、失敗したときの再試行の間隔
-- ---------------------------------------------------------------------------

-- Edge Function に渡した質問は、retry_at まで未処理から外す。
-- questions に列を足すと、更新のたびに参加者へ配信されるので分けている
create table private.embedding_attempts (
  question_id uuid primary key references public.questions (id) on delete cascade,
  attempts    integer not null default 1,
  retry_at    timestamptz not null
);

create or replace view private.pending_questions as
  select q.id, q.body, q.created_at
  from public.questions q
  where q.created_at > now() - interval '1 day'
    and not exists (
      select 1 from private.question_embeddings e where e.question_id = q.id
    )
    and not exists (
      select 1 from private.embedding_attempts a
      where a.question_id = q.id and a.retry_at > now()
    );

create or replace function public.get_pending_questions()
returns table (id uuid, body text)
language plpgsql volatile security definer set search_path = ''
as $$
begin
  -- 同時に呼ばれたら順番に処理し、別々の質問を渡す
  perform pg_advisory_xact_lock(hashtext('get_pending_questions'));

  return query
  with picked as (
    select p.id, p.body, p.created_at from private.pending_questions p
    order by p.created_at, p.id
    limit 50
  ), claimed as (
    -- 失敗が続くほど間隔を空ける(1、2、4、8分、以降は10分)。
    -- 最初の1分は、Edge Function が処理を終えるのに十分な長さ
    insert into private.embedding_attempts as a (question_id, retry_at)
    select p.id, now() + interval '1 minute' from picked p
    on conflict (question_id) do update set
      attempts = a.attempts + 1,
      retry_at = now() + interval '1 minute' * least(10, 2 ^ least(a.attempts, 4))
    returning a.question_id
  )
  select p.id, p.body from picked p
  join claimed c on c.question_id = p.id
  order by p.created_at, p.id;
end;
$$;
