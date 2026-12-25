-- 似た質問をまとめる(OpenAI の埋め込み + pgvector)
--
-- 流れ
--   1. 質問が投稿されると、トリガーが pg_net で Edge Function(embed-questions)を呼ぶ
--   2. Edge Function が未処理の質問をまとめて埋め込みに変え、save_question_embeddings で保存する
--   3. 保存時に、同じルームの似た質問を探して similar_to でまとめる
--   失敗した分は「埋め込みのない質問」として残り、毎分の Cron が拾い直す
--
-- Vault に embed_function_url と embed_function_key がなければ何もしない。
-- その場合も、質問や投票はこれまでどおり使える。

create extension if not exists vector with schema extensions;
create extension if not exists pg_net with schema extensions;

-- まとめ先。まとめ先自身は null なので、入れ子は1段だけになる
alter table public.questions
  add column similar_to uuid references public.questions (id) on delete set null
    check (similar_to <> id);
create index on public.questions (similar_to);
grant select (similar_to) on public.questions to authenticated;

-- 比べるのは同じルームの質問だけで件数が少ないため、ベクトル用の索引は置かない
create table private.question_embeddings (
  question_id uuid primary key references public.questions (id) on delete cascade,
  embedding   extensions.vector(1536) not null,
  created_at  timestamptz not null default now()
);

-- 古い質問や、失敗し続ける質問を送り続けないよう、1日以内のものに限る
create view private.pending_questions as
  select q.id, q.body, q.created_at
  from public.questions q
  where q.created_at > now() - interval '1 day'
    and not exists (
      select 1 from private.question_embeddings e where e.question_id = q.id
    );

-- コサイン類似度がこの値以上なら「似た質問」とみなす。上げると厳しく、下げると緩くなる
create function private.similarity_threshold()
returns double precision
language sql immutable set search_path = ''
as $$ select 0.6::double precision $$;

-- ---------------------------------------------------------------------------
-- Edge Function の呼び出し
-- ---------------------------------------------------------------------------

create function private.request_embeddings()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  function_url text;
  function_key text;
begin
  if not exists (select 1 from private.pending_questions) then
    return;
  end if;

  select decrypted_secret into function_url
    from vault.decrypted_secrets where name = 'embed_function_url';
  select decrypted_secret into function_key
    from vault.decrypted_secrets where name = 'embed_function_key';
  if function_url is null or function_key is null then
    return;
  end if;

  -- 送信はコミット後に裏で行われるので、投稿を待たせない
  perform net.http_post(
    url := function_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', function_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end;
$$;

create function private.on_question_asked()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.request_embeddings();
  return null;
exception when others then
  -- まとめる処理の不調で、質問の投稿まで失敗させない
  raise warning 'request_embeddings failed: %', sqlerrm;
  return null;
end;
$$;

create trigger on_question_asked
  after insert on public.questions
  for each statement execute function private.on_question_asked();

select cron.schedule(
  'retry-embeddings', '* * * * *',
  'select private.request_embeddings()'
);

-- ---------------------------------------------------------------------------
-- Edge Function 用の RPC(secret key でだけ呼べる)
-- ---------------------------------------------------------------------------

create function public.get_pending_questions()
returns table (id uuid, body text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.body from private.pending_questions p
  order by p.created_at, p.id
  limit 50;
$$;

-- items: [{"id": "<質問ID>", "embedding": [0.1, ...]}, ...]
create function public.save_question_embeddings(items jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  item   record;
  target public.questions;
  best   uuid;
begin
  -- 同時に届いた似た質問が、互いを見つけられずに別々のまとめ先になるのを防ぐ
  perform pg_advisory_xact_lock(hashtext('save_question_embeddings'));

  for item in
    select (e.value ->> 'id')::uuid as id,
           (e.value ->> 'embedding')::extensions.vector(1536) as embedding
    from jsonb_array_elements(items) with ordinality as e (value, position)
    order by e.position
  loop
    select * into target from public.questions q where q.id = item.id;
    continue when not found; -- 処理中に削除された

    insert into private.question_embeddings (question_id, embedding)
      values (item.id, item.embedding)
      on conflict do nothing;
    continue when not found; -- 重複して呼ばれ、すでに処理済み

    continue when target.is_hidden or target.is_answered;

    -- まとめ先どうしとだけ比べる。まとめられた質問とも比べると、
    -- 少しずつ違う質問が数珠つなぎに集まってしまう。
    -- 回答済みにはまとめない(新しい質問が埋もれるため)
    select q.id into best
    from public.questions q
    join private.question_embeddings e on e.question_id = q.id
    where q.room_id = target.room_id
      and q.id <> target.id
      and q.similar_to is null
      and not q.is_hidden
      and not q.is_answered
      and 1 - (e.embedding operator(extensions.<=>) item.embedding)
          >= private.similarity_threshold()
    order by e.embedding operator(extensions.<=>) item.embedding
    limit 1;

    if best is not null then
      update public.questions set similar_to = best where id = target.id;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 主催者がまとめを外す(判定が外れたとき用)
-- ---------------------------------------------------------------------------

create function public.separate_question(question_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.questions q set similar_to = null
  where q.id = separate_question.question_id and private.is_room_host(q.room_id);
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function
  private.similarity_threshold(), private.request_embeddings(), private.on_question_asked()
  from public;
revoke execute on function
  public.get_pending_questions(), public.save_question_embeddings(jsonb),
  public.separate_question(uuid)
  from public, anon, authenticated;
grant execute on function
  public.get_pending_questions(), public.save_question_embeddings(jsonb)
  to service_role;
grant execute on function public.separate_question(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 配信に similar_to を加える
-- ---------------------------------------------------------------------------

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
        'is_hidden', new.is_hidden,
        'similar_to', new.similar_to
      ),
      'question',
      'room:' || new.room_id,
      true
    );
  end if;
  return null;
end;
$$;
