import { withSupabase } from '@supabase/server'

const MODEL = 'text-embedding-3-large'
const DIMENSIONS = 1536 // DB の vector(1536) と揃える。本来の3072次元でも精度はほぼ同じだった

// 短い日本語の質問をそのまま渡すと、意味より「〜ですか」などの言い回しの近さが強く出る。
// 話題を問う説明文を付けると、同じ意図の質問が近づく。
// 変えるときは、DB の private.similarity_threshold() も測り直すこと
const toInput = (body: string) => `What topic is this audience question about? ${body}`

// 未処理の質問をまとめて埋め込みに変え、DB に渡す。似た質問の判定は DB 側で行う。
// 入力は受け取らず、何度呼んでも結果は同じ。DB(pg_net)から secret key で呼ばれる。
export default {
  fetch: withSupabase({ auth: 'secret' }, async (_req, ctx) => {
    const { data: questions, error } = await ctx.supabaseAdmin.rpc('get_pending_questions')
    if (error) return fail('get_pending_questions', error.message)
    if (questions.length === 0) return Response.json({ embedded: 0 })

    const apiKey = Deno.env.get('OPENAI_API_KEY')
    if (!apiKey) return fail('config', 'OPENAI_API_KEY が設定されていません')

    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, dimensions: DIMENSIONS, input: questions.map((q: { body: string }) => toInput(q.body)) }),
      signal: AbortSignal.timeout(20_000),
    }).catch((e: Error) => e)
    if (response instanceof Error) return fail('openai', response.message)
    if (!response.ok) return fail('openai', `${response.status} ${await response.text()}`)

    const result: { data: { index: number; embedding: number[] }[] } = await response.json()
    const { error: saveError } = await ctx.supabaseAdmin.rpc('save_question_embeddings', {
      items: result.data
        .toSorted((a, b) => a.index - b.index)
        .map(({ index, embedding }) => ({ id: questions[index].id, embedding })),
    })
    if (saveError) return fail('save_question_embeddings', saveError.message)
    return Response.json({ embedded: questions.length })
  }),
}

/** 詳細はログにだけ残す。未処理の質問は残るので、次の Cron で再試行される */
function fail(step: string, detail: string): Response {
  console.error(`${step}: ${detail}`)
  return Response.json({ error: step }, { status: 500 })
}
