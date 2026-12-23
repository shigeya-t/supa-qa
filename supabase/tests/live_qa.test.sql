begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- 準備: 主催者 / 参加者 / 部外者
insert into auth.users (id, is_anonymous) values
  ('00000000-0000-0000-0000-00000000000a', true),
  ('00000000-0000-0000-0000-00000000000b', true),
  ('00000000-0000-0000-0000-00000000000c', true);

create function pg_temp.login(suffix text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-00000000000' || suffix, 'role', 'authenticated')::text, true);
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
select matches((select code from ctx), '^[A-HJ-NP-Z2-9]{6}$', '参加コードは6文字');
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

select * from finish();
rollback;
