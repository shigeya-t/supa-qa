-- 日本語の質問 約100件を text-embedding-3-small で測って決めた値。
-- 埋め込みに付ける説明文(supabase/functions/embed-questions/index.ts の toInput)と組で調整してある。
-- 0.64 より下げると、言い回しが似ているだけの質問が急に混ざり始める。
create or replace function private.similarity_threshold()
returns double precision
language sql immutable set search_path = ''
as $$ select 0.66::double precision $$;
