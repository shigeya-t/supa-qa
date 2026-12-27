-- 質問の連投の制限を、ルームごとから、すべてのルームの合計に変える。
-- ルームごとだと、ルームをたくさん作れば制限なしに投稿でき、埋め込みの費用も増えてしまう

create or replace function private.limit_questions()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- 同時に送られても数え漏らさないよう、同じ人の投稿を順番に処理する
  perform pg_advisory_xact_lock(hashtextextended('limit_questions' || new.author_id::text, 0));

  if (
    select count(*) from public.questions q
    where q.author_id = new.author_id
      and q.created_at > now() - interval '1 minute'
  ) >= 5 then
    -- PostgREST は PTxyz を HTTP ステータス xyz として返す
    raise exception 'too many questions' using errcode = 'PT429';
  end if;
  return new;
end;
$$;
