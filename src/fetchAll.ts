/** API が1回に返す上限。supabase/config.jsonc の max_rows と揃える。上限のほうが小さいと、途中で終わってしまう */
const PAGE_SIZE = 1000
const LOWEST_UUID = '00000000-0000-0000-0000-000000000000'

type Page<T> = { data: T[]; error: null } | { data: null; error: Error }

/**
 * 上限を超える行も、分けてすべて取得する。
 * 取得中に行が増減してもずれないよう、件数ではなく直前の ID(UUID)の続きから読む
 */
export async function fetchAll<T>(
  fetchPage: (after: string, limit: number) => PromiseLike<Page<T>>,
  idOf: (row: T) => string,
): Promise<Page<T>> {
  const rows: T[] = []
  for (let after = LOWEST_UUID; ; ) {
    const { data, error } = await fetchPage(after, PAGE_SIZE)
    if (error) return { data: null, error }
    rows.push(...data)
    if (data.length < PAGE_SIZE) return { data: rows, error: null }
    after = idOf(data.at(-1)!)
  }
}
