begin;
create extension if not exists pgtap with schema extensions;
select plan(92);

-- 開発用の設定があっても、テスト中は Edge Function を呼ばない
delete from vault.secrets where name in ('embed_function_url', 'embed_function_key');
-- 開発中の呼び出しが残っていても数えないように、テスト前の最後の ID を控える
create temp table before_test as select coalesce(max(id), 0) as request_id from net.http_request_queue;

-- 準備: 主催者 a(ログイン済み) / 参加者 b(匿名) / 部外者 c(匿名)
insert into auth.users (id, is_anonymous) values
  ('00000000-0000-0000-0000-00000000000a', false),
  ('00000000-0000-0000-0000-00000000000b', true),
  ('00000000-0000-0000-0000-00000000000c', true);

create function pg_temp.login(suffix text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-00000000000' || suffix, 'role', 'authenticated',
    'is_anonymous', suffix <> 'a')::text, true);
$$;
create temp table ctx (room_id uuid, code text, question_id uuid);
grant all on ctx to authenticated;

-- 未ログイン
set local role anon;
select throws_ok($$ select public.create_room('x') $$, '42501', null, 'anon はルームを作れない');
select throws_ok($$ select * from public.rooms $$, '42501', null, 'anon はルームを読めない');

-- 主催者
set local role authenticated;
select pg_temp.login('a');
insert into ctx (room_id, code) select id, code from public.create_room('  勉強会  ');
select matches((select code from ctx), '^[A-HJ-NP-Z2-9]{8}$', '参加コードは8文字');
select is((select title from public.rooms), '勉強会', '作成者は自分のルームを読める');
select throws_ok($$ select public.create_room('   ') $$, '23514', null, '空のタイトルは不可');
with q as (
  insert into public.questions (room_id, body) select room_id, '質問1' from ctx returning id
) update ctx set question_id = (select id from q);
select is((select count(*)::int from public.questions), 1, '参加者は質問できる');
select throws_ok(
  $$ insert into public.questions (room_id, body) select room_id, '' from ctx $$,
  '23514', null, '空の質問は不可');
select throws_ok(
  $$ insert into public.questions (room_id, body, vote_count) select room_id, 'x', 99 from ctx $$,
  '42501', null, '票数を指定して投稿できない');
select throws_ok(
  $$ insert into public.questions (room_id, body, author_id)
     select room_id, 'x', '00000000-0000-0000-0000-00000000000b' from ctx $$,
  '42501', null, '他人になりすまして投稿できない');
select throws_ok($$ select author_id from public.questions $$, '42501', null, '投稿者IDは読めない');
select throws_ok($$ update public.questions set vote_count = 99 $$, '42501', null, '票数を書き換えられない');
insert into public.votes (question_id) select question_id from ctx;

-- 部外者
select pg_temp.login('c');
select throws_ok($$ select public.create_room('x') $$, '42501', 'login required', '匿名ユーザーはルームを作れない');
select is_empty($$ select id from public.rooms $$, '部外者にルームは見えない');
select is_empty($$ select id from public.questions $$, '部外者に質問は見えない');
select throws_ok(
  $$ insert into public.questions (room_id, body) select room_id, 'x' from ctx $$,
  '42501', null, '部外者は質問できない');
select throws_ok(
  $$ insert into public.votes (question_id) select question_id from ctx $$,
  '42501', null, '部外者は投票できない');
select throws_ok(
  $$ insert into public.room_members select room_id from ctx $$,
  '42501', null, 'コードなしで参加者になれない');
select is_empty($$ select * from public.join_room('ZZZZZZ') $$, '存在しないコードは0行');

-- 参加者
select pg_temp.login('b');
select is(
  (select id from public.join_room((select ' ' || lower(code) from ctx))),
  (select room_id from ctx), 'コードで参加できる(小文字・空白は許容)');
select lives_ok($$ select * from public.join_room((select code from ctx)) $$, '再参加してもエラーにならない');
select is_empty($$ select * from public.votes $$, '他人の票は見えない');
insert into public.votes (question_id) select question_id from ctx;
select is((select vote_count from public.questions), 2, '投票が集計される');
select throws_ok(
  $$ insert into public.votes (question_id) select question_id from ctx $$,
  '23505', null, '1人1票');
delete from public.votes;
select is((select vote_count from public.questions), 1, '取り消せるのは自分の票だけ');

-- 配信
reset role;
select results_eq(
  $$ select count(*)::int, bool_and(m.private), bool_or(m.payload ? 'author_id')
     from realtime.messages m, ctx where m.topic = 'room:' || ctx.room_id $$,
  $$ values (4, true, false) $$,
  '投稿1回と票の増減3回が、投稿者IDを含まず private で配信される');

-- 質問の管理
create function pg_temp.set_flag(col text, val boolean) returns int language plpgsql as $$
declare n int;
begin
  execute format('update public.questions set %I = $1', col) using val;
  get diagnostics n = row_count;
  return n;
end;
$$;

set local role authenticated;
select pg_temp.login('b');
select is(pg_temp.set_flag('is_hidden', true), 0, '参加者は質問を非表示にできない');
select is(pg_temp.set_flag('is_answered', true), 0, '参加者は質問を回答済みにできない');

select pg_temp.login('a');
select is(pg_temp.set_flag('is_answered', true), 1, '主催者は回答済みにできる');
select throws_ok($$ update public.questions set body = 'x' $$, '42501', null, '主催者でも本文は変えられない');
select is(pg_temp.set_flag('is_hidden', true), 1, '主催者は非表示にできる');
select is((select count(*)::int from public.questions), 1, '非表示の質問も主催者には見える');
select throws_ok(
  $$ insert into public.votes (question_id) select question_id from ctx $$,
  '42501', null, '非表示の質問には投票できない');

select pg_temp.login('b');
select ok((select is_member and not visible from (
  select exists (select 1 from public.rooms) as is_member,
         exists (select 1 from public.questions) as visible) t), '非表示の質問は参加者に見えない');

select pg_temp.login('a');
select is(pg_temp.set_flag('is_hidden', false), 1, '主催者は再表示できる');
select pg_temp.login('b');
select is((select is_answered from public.questions), true, '再表示すると参加者にも見える');

reset role;
select results_eq(
  $$ select m.payload - 'id' from realtime.messages m, ctx
     where m.topic = 'room:' || ctx.room_id and m.event = 'question_hidden' $$,
  $$ values ('{}'::jsonb) $$,
  '非表示の配信は ID だけで、本文を含まない');

-- 購読の可否。Realtime は、利用者のロールで realtime.messages を読み書きできるかで判断する
select set_config('realtime.topic', 'room:' || room_id, true) from ctx;
set local role authenticated;
select pg_temp.login('b');
select isnt_empty($$ select 1 from realtime.messages $$, '参加者は配信を受信できる');
select throws_ok(
  $$ insert into realtime.messages (topic, extension) select 'room:' || room_id, 'broadcast' from ctx $$,
  '42501', null, '参加者でも配信はできない');
select lives_ok(
  $$ insert into realtime.messages (topic, extension) select 'room:' || room_id, 'presence' from ctx $$,
  '参加者は自分の在席を知らせられる');
select pg_temp.login('c');
select is_empty($$ select 1 from realtime.messages $$, '部外者は配信を受信できない');
select throws_ok(
  $$ insert into realtime.messages (topic, extension) select 'room:' || room_id, 'presence' from ctx $$,
  '42501', null, '部外者は在席を知らせられない');
reset role;
select is(
  (select count(*)::int from realtime.messages m, ctx
   where m.topic = 'room:' || ctx.room_id and m.event = 'question'),
  6, '回答済みと再表示は通常の質問として配信される');

-- 締め切り
create function pg_temp.set_deadline(val timestamptz) returns int language plpgsql as $$
declare n int;
begin
  update public.rooms set closes_at = val;
  get diagnostics n = row_count;
  return n;
end;
$$;

select is(
  (select closes_at from public.rooms r join ctx on r.id = ctx.room_id),
  now() + interval '24 hours', '締め切りの初期値は24時間後');

set local role authenticated;
select pg_temp.login('b');
select is(pg_temp.set_deadline(now()), 0, '参加者は締め切り日時を変えられない');

select pg_temp.login('a');
select is(
  (select closes_at from public.create_room('別のルーム', now() + interval '1 hour')),
  now() + interval '1 hour', '作成時に締め切り日時を指定できる');
select throws_ok($$ update public.rooms set closed_at = now() $$, '42501', null, '締め切り状態は直接書けない');
select throws_ok($$ update public.rooms set title = 'x' $$, '42501', null, '締め切り日時以外は変えられない');

-- 期限切れなのに未処理、という Cron 実行直前の状態を作る(トリガーを通すと即時に締め切られるため)
reset role;
alter table public.rooms disable trigger apply_deadline;
update public.rooms set closes_at = now() - interval '1 minute' where id = (select room_id from ctx);
alter table public.rooms enable trigger apply_deadline;
select lives_ok($$ select private.close_expired_rooms() $$, '自動締め切りを実行できる');
select results_eq(
  $$ select title, closed_at is not null from public.rooms where host_id = '00000000-0000-0000-0000-00000000000a' order by title $$,
  $$ values ('別のルーム', false), ('勉強会', true) $$,
  '期限を過ぎたルームだけが締め切られる');
select is(
  (select schedule || ' ' || command from cron.job where jobname = 'close-expired-rooms' and active),
  '* * * * * select private.close_expired_rooms()', '毎分の Cron に登録されている');

set local role authenticated;
select pg_temp.login('b');
select is((select count(*)::int from public.questions), 1, '締め切り後も質問は読める');
select throws_ok(
  $$ insert into public.questions (room_id, body) select room_id, 'x' from ctx $$,
  '42501', null, '締め切り後は質問できない');
select throws_ok(
  $$ insert into public.votes (question_id) select question_id from ctx $$,
  '42501', null, '締め切り後は投票できない');

select pg_temp.login('a');
delete from public.votes;
select is((select count(*)::int from public.votes), 1, '締め切り後は票を取り消せない');
select is(pg_temp.set_flag('is_answered', false), 1, '締め切り後も主催者は質問を管理できる');
select throws_ok($$ select private.close_expired_rooms() $$, '42501', null, '自動締め切りの関数は利用者から呼べない');

select is(pg_temp.set_deadline(now() + interval '1 hour'), 2, '主催者は締め切りを未来に変えられる');
select pg_temp.login('b');
select lives_ok($$ insert into public.votes (question_id) select question_id from ctx $$, '再開すると投票できる');

select pg_temp.login('a');
update public.rooms set closes_at = 'now' where id = (select room_id from ctx);
select isnt((select closed_at from public.rooms where id = (select room_id from ctx)), null, '現在の日時にすると即時に締め切られる');

reset role;
select is(
  (select count(*)::int from realtime.messages m, ctx
   where m.topic = 'room:' || ctx.room_id and m.event = 'room' and m.private),
  4, '締め切りの変化が配信される');

-- 似た質問をまとめる
-- 埋め込みの代わりに、先頭2次元だけを使った単位ベクトルを使う(角度が近いほど似ている)
create function pg_temp.vec(degrees double precision) returns jsonb language sql as $$
  select jsonb_agg(case i when 1 then cosd(degrees) when 2 then sind(degrees) else 0 end order by i)
  from generate_series(1, 1536) i;
$$;
create temp table sim (name text primary key, id uuid default gen_random_uuid(), room_id uuid);
insert into sim (name) values ('A'), ('A2'), ('A3'), ('B'), ('ほか');
grant all on sim to authenticated, service_role;
create function pg_temp.save(n text, degrees double precision) returns void language sql as $$
  select public.save_question_embeddings(
    jsonb_build_array(jsonb_build_object('id', (select id from sim where name = n), 'embedding', pg_temp.vec(degrees))));
$$;
create function pg_temp.parent(n text) returns text language sql as $$
  select p.name from sim s join public.questions q on q.id = s.id left join sim p on p.id = q.similar_to where s.name = n;
$$;

update public.rooms set closes_at = now() + interval '1 hour';
delete from public.questions;
update sim set room_id = (select room_id from ctx);
update sim set room_id = (select id from public.rooms where title = '別のルーム') where name = 'ほか';
select lives_ok($$
  insert into public.questions (id, room_id, body, author_id, created_at)
  select id, room_id, name, '00000000-0000-0000-0000-00000000000b', now() from sim $$,
  'Vault が未設定でも質問できる');

set local role authenticated;
select pg_temp.login('a');
select throws_ok($$ select * from public.get_pending_questions() $$, '42501', null, '利用者は未処理の質問を取得できない');
select throws_ok($$ select public.save_question_embeddings('[]') $$, '42501', null, '利用者は埋め込みを保存できない');
select throws_ok($$ update public.questions set similar_to = null $$, '42501', null, 'まとめ先は直接書けない');

set local role service_role;
select is((select count(*)::int from public.get_pending_questions()), 5, '埋め込みのない質問が未処理になる');
select is((select count(*)::int from public.get_pending_questions()), 0, '処理中の質問は、重ねて渡さない');
reset role;
update private.embedding_attempts set retry_at = now();
set local role service_role;
select is((select count(*)::int from public.get_pending_questions()), 5, '保存されないまま時間がたつと、もう一度渡す');
reset role;
select results_eq(
  $$ select distinct attempts, retry_at - now() from private.embedding_attempts $$,
  $$ values (2, interval '2 minutes') $$, '失敗すると、再試行までの間隔を延ばす');
update private.embedding_attempts set retry_at = now(), attempts = 100;
set local role service_role;
select lives_ok($$ select * from public.get_pending_questions() $$, '失敗が続いても再試行できる');
reset role;
select results_eq(
  $$ select distinct retry_at - now() from private.embedding_attempts $$,
  $$ values (interval '10 minutes') $$, '再試行の間隔は10分より延びない');
set local role service_role;
select lives_ok($$ select pg_temp.save('A', 0) $$, 'Edge Function から保存できる');

reset role;
select pg_temp.save('ほか', 0);
select is(pg_temp.parent('ほか'), null, '別のルームの質問とはまとめない');
select pg_temp.save('A2', 40);
select is(pg_temp.parent('A2'), 'A', '似た質問はまとめられる');
select pg_temp.save('A3', 80);
select is(pg_temp.parent('A3'), null, 'A2 に似ていても A に似ていなければ、数珠つなぎにしない');
select pg_temp.save('B', 180);
select is(pg_temp.parent('B'), null, '似ていない質問はまとめない');
update private.embedding_attempts set retry_at = now();
select is((select count(*)::int from public.get_pending_questions()), 0, '処理済みは未処理に残らない');
select lives_ok($$ select pg_temp.save('A2', 180) $$, '重複して呼ばれてもエラーにならない');
select is(pg_temp.parent('A2'), 'A', '重複した呼び出しでは結果が変わらない');

set local role authenticated;
select pg_temp.login('b');
select throws_ok($$ select public.separate_question((select id from sim where name = 'A2')) $$, '42501', null, '参加者はまとめを外せない');
select pg_temp.login('a');
select lives_ok($$ select public.separate_question((select id from sim where name = 'A2')) $$, '主催者はまとめを外せる');
reset role;
select is(pg_temp.parent('A2'), null, 'まとめが外れる');

-- 埋め込みの作り直し: B を A2 にまとめたあと、A2 が A に似ていると判定される状況を作る
update public.questions set similar_to = (select id from sim where name = 'A2') where id = (select id from sim where name = 'B');
delete from private.question_embeddings where question_id = (select id from sim where name = 'A2');
select pg_temp.save('A2', 0);
select is(pg_temp.parent('A2'), null, 'まとめ先になっている質問は、作り直しても動かない');
select is(pg_temp.parent('B'), 'A2', '既存のまとまりは残る');
update public.questions set similar_to = null where id = (select id from sim where name = 'B');

-- 回答済み・非表示の質問にはまとめない
update public.questions set is_answered = true where id in (select id from sim where name in ('A', 'A2'));
update public.questions set is_hidden = true where id = (select id from sim where name = 'A3');
delete from private.question_embeddings where question_id = (select id from sim where name = 'B');
select pg_temp.save('B', 40);
select is(pg_temp.parent('B'), null, '回答済みと非表示の質問にはまとめない');

-- 呼び出し
select is((select count(*)::int from net.http_request_queue where id > (select request_id from before_test)), 0, 'Vault が未設定なら Edge Function を呼ばない');
select vault.create_secret('http://127.0.0.1:9/', 'embed_function_url'), vault.create_secret('k', 'embed_function_key');
insert into public.questions (room_id, body, author_id)
  select room_id, 'x', '00000000-0000-0000-0000-00000000000a' from ctx;
select is((select count(*)::int from net.http_request_queue where url = 'http://127.0.0.1:9/'), 1, '設定すると投稿時に Edge Function を呼ぶ');

-- 連投の制限。ここまでに b は、ctx のルームに4件、別のルームに1件投稿している(テスト中は now() が進まない)
set local role authenticated;
select pg_temp.login('b');
select throws_ok(
  $$ insert into public.questions (room_id, body) select room_id, 'x' from ctx $$,
  'PT429', null, 'ルームを分けても、1分で6件目は投稿できない');
select pg_temp.login('a');
select throws_ok(
  $$ insert into public.questions (room_id, body) select room_id, 'x' from ctx, generate_series(1, 6) $$,
  'PT429', null, 'まとめて送っても制限される');
select lives_ok(
  $$ insert into public.questions (room_id, body) select room_id, 'x' from ctx $$,
  'ほかの人の投稿は制限に影響しない');
reset role;
update public.questions set created_at = now() - interval '1 minute';
set local role authenticated;
select pg_temp.login('b');
select lives_ok(
  $$ insert into public.questions (room_id, body) select room_id, 'x' from ctx $$,
  '1分たてばまた投稿できる');
reset role;

-- 以前の6文字のコード
insert into public.rooms (code, title, host_id) values ('ABC234', '以前のルーム', '00000000-0000-0000-0000-00000000000a');
select throws_ok(
  $$ insert into public.rooms (code, title, host_id) values ('ABC2345', 'x', '00000000-0000-0000-0000-00000000000a') $$,
  '23514', null, '6文字と8文字以外のコードは作れない');
set local role authenticated;
select pg_temp.login('c');
select is((select title from public.join_room('abc234')), '以前のルーム', '以前の6文字のコードでも参加できる');
reset role;

select * from finish();
rollback;
