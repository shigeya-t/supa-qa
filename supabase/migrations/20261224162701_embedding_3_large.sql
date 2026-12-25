-- 埋め込みのモデルを text-embedding-3-large(1536次元に短縮)に切り替える

-- モデルが違う埋め込みは比べられないので消す。1日以内の質問は Cron が作り直す。
-- すでにできているまとまりは、そのまま残る
delete from private.question_embeddings;

-- 日本語の質問 約100件で測って決めた値。
-- モデルと、埋め込みに付ける説明文(supabase/functions/embed-questions/index.ts)と組で調整してある
create or replace function private.similarity_threshold()
returns double precision
language sql immutable set search_path = ''
as $$ select 0.72::double precision $$;

create or replace function public.save_question_embeddings(items jsonb)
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

    -- 埋め込みの作り直しで、すでにまとまっている質問がもう一度来ることがある。
    -- まとめ先が別のまとまりに入ると2段の入れ子になり、画面に出なくなるので動かさない
    continue when target.similar_to is not null
      or exists (select 1 from public.questions c where c.similar_to = target.id);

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
