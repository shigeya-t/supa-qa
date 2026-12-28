// docs/book を1つの PDF にまとめる
//   npm run book:pdf -- [出力先]
// Chrome 131 以降が必要。標準の場所になければ、環境変数 CHROME_PATH で実行ファイルを指定する
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Marked } from 'marked'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { chromium } from 'playwright-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const BOOK = join(ROOT, 'docs/book')
// 本の外のファイルへのリンクは、GitHub 上のファイルに向ける
const REPOSITORY = 'https://github.com/shigeya-t/supa-qa/blob/main/'
// npm run はリポジトリの直下で動くので、相対パスは利用者がいた場所から解決する
const output = resolve(process.env.INIT_CWD ?? '.', process.argv[2] ?? join(ROOT, 'supa-qa-book.pdf'))

const read = (file) => readFileSync(join(BOOK, file), 'utf8')
const escape = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// --- 章の一覧。README.md の目次が元になる ---

const [preface, afterToc] = read('README.md').split('## 目次\n')
const [toc, ...sections] = afterToc.split(/^(?=## )/m)
const parts = toc.split(/^### /m).slice(1).map((part) => ({
  title: part.split('\n')[0],
  files: [...part.matchAll(/\]\(([\w-]+\.md)\)/g)].map((m) => m[1]),
}))
const chapters = ['README.md', ...parts.flatMap((p) => p.files)].map((file) => {
  const markdown = file === 'README.md' ? preface.replace(/^# .+/, '# はじめに') + sections.join('') : read(file)
  return { file, id: file.replace('.md', ''), markdown, title: markdown.match(/^# (.+)/)[1].replaceAll('`', '') }
})
const idOf = new Map(chapters.map((c) => [c.file, c.id]))

// --- Markdown を HTML にする ---

/** GitHub が見出しに付けるのと同じ名前 */
const slug = (text) =>
  text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replaceAll(' ', '-')

/** PDF の中の名前は127バイトまでなので、日本語の見出しは番号に置き換える */
const anchors = new Map()
function anchor(chapterId, name) {
  const key = `${chapterId}#${name}`
  if (!anchors.has(key)) anchors.set(key, `${chapterId}--${anchors.size}`)
  return anchors.get(key)
}

function resolveLink(chapter, href) {
  if (/^https?:/.test(href)) return href
  const [path, name] = decodeURIComponent(href).split('#')
  if (path === 'README.md' && name === '目次') return '#toc'
  const target = path ? idOf.get(path) : chapter.id
  if (target) return `#${name ? anchor(target, name) : target}`
  return REPOSITORY + posix.join('docs/book', path) + (name ? `#${name}` : '')
}

function toHtml(chapter) {
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const id = depth === 1 ? chapter.id : anchor(chapter.id, slug(text))
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
      link({ href, tokens }) {
        return `<a href="${escape(resolveLink(chapter, href))}">${this.parser.parseInline(tokens)}</a>`
      },
      image({ href, text }) {
        return `<img src="${pathToFileURL(join(BOOK, href))}" alt="${escape(text)}">`
      },
      code({ text, lang }) {
        return lang === 'mermaid'
          ? `<pre class="mermaid">${escape(text)}</pre>\n`
          : `<pre><code>${escape(text)}</code></pre>\n`
      },
      blockquote({ tokens }) {
        const body = this.parser.parse(tokens)
        const mark = body.match(/^<p>((?:⚠️)+)/)?.[1]
        if (!mark) return `<blockquote>${body}</blockquote>\n`
        const level = mark === '⚠️' ? 'bend' : 'bend sharp'
        return `<blockquote class="${level}">${body.replace(mark, `<span class="mark">${mark}</span>`)}</blockquote>\n`
      },
    },
  })
  const html = marked.parse(chapter.markdown.replace(/<!--.*?-->\n/g, ''))
  // 日本語の文の途中の改行は、そのままだと空白として表示される
  return html
    .split(/(<pre.*?<\/pre>)/s)
    .map((s) => (s.startsWith('<pre') ? s : s.replace(/([^\x00-\x7f])\n|\n(?=[^\x00-\x7f])/g, '$1')))
    .join('')
}

// --- 1つの HTML に組み立てる ---

function buildHtml(pages) {
  const entry = (file) => {
    const { id, title } = chapters.find((c) => c.file === file)
    return `<li><a href="#${id}">${escape(title)}<i></i>${pages.get(id) ?? ''}</a></li>`
  }
  const list = (files) => `<ul>${files.map(entry).join('')}</ul>`
  const version = execFileSync('git', ['log', '-1', '--format=%cs(%h)', '--', 'docs/book'], { cwd: ROOT, encoding: 'utf8' })
  const asset = (path) => pathToFileURL(join(HERE, path))
  const fonts = ['noto-sans-jp/400', 'noto-sans-jp/700', 'noto-sans-mono/400']
    .map((font) => `<link rel="stylesheet" href="${asset(`node_modules/@fontsource/${font}.css`)}">`)
  // 右上に章の題名を出す。ページの種類を章ごとに分ける
  const headers = chapters.map(({ id, title }) =>
    `@page ch-${id} { @top-right { content: ${JSON.stringify(title)}; font: 8pt "Noto Sans JP"; color: #666 } } #s-${id} { page: ch-${id} }`)
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>supa-qa の本</title>
${fonts.join('\n')}
<link rel="stylesheet" href="${asset('book.css')}">
<style>${headers.join('\n')}</style></head><body>
<section class="cover"><h1>supa-qa の本</h1><p>ライブQ&amp;Aアプリの、使い方から SQL の1行の理由まで</p><p class="version">原稿: ${escape(version.trim())}</p></section>
<section class="toc" id="toc"><h1>目次</h1>${list(['README.md'])}${parts.map((p) => `<h2>${escape(p.title)}</h2>${list(p.files)}`).join('')}</section>
${chapters.map((c) => `<section class="chapter" id="s-${c.id}">${toHtml(c)}</section>`).join('\n')}
<script src="${asset('node_modules/mermaid/dist/mermaid.min.js')}"></script></body></html>`
}

// --- PDF にする ---

async function print(browser, html) {
  const file = join(HERE, 'book.tmp.html')
  writeFileSync(file, html)
  const page = await browser.newPage()
  try {
    await page.goto(pathToFileURL(file).href)
    const problems = await page.evaluate(async () => {
      const { mermaid } = globalThis
      mermaid.initialize({ startOnLoad: false, theme: 'neutral', fontFamily: '"Noto Sans JP"' })
      // 図の文字の幅を測る前に、フォントを読み込んでおく
      const text = [...document.querySelectorAll('pre.mermaid')].map((e) => e.textContent).join('')
      await document.fonts.load('16px "Noto Sans JP"', text)
      await mermaid.run({ querySelector: 'pre.mermaid' })
      await document.fonts.ready
      return [
        ...[...document.querySelectorAll('a[href^="#"]')]
          .filter((a) => !document.getElementById(a.getAttribute('href').slice(1)))
          .map((a) => `リンク先がありません: 「${a.textContent}」`),
        ...[...document.images].filter((i) => !i.naturalWidth).map((i) => `画像がありません: ${i.src}`),
      ]
    })
    if (problems.length > 0) throw new Error(problems.join('\n'))
    return await page.pdf({ preferCSSPageSize: true, printBackground: true, outline: true, tagged: true })
  } finally {
    await page.close()
    rmSync(file)
  }
}

async function findPages(pdf) {
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0 })
  const doc = await task.promise
  const destinations = await doc.getDestinations()
  const pages = new Map()
  for (const { id } of chapters) {
    const destination = destinations.get(id)
    if (!destination) throw new Error(`PDF に章の位置がありません: ${id}`)
    pages.set(id, (await doc.getPageIndex(destination[0])) + 1)
  }
  const count = doc.numPages
  await task.destroy()
  return { pages, count }
}

const executablePath = process.env.CHROME_PATH
if (executablePath && !existsSync(executablePath)) throw new Error(`CHROME_PATH がありません: ${executablePath}`)
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
try {
  // 目次のページ番号は、一度 PDF にしないとわからない。番号を入れて、もう一度作る
  const { pages } = await findPages(await print(browser, buildHtml(new Map())))
  const pdf = await print(browser, buildHtml(pages))
  const final = await findPages(pdf)
  for (const [id, number] of pages) {
    if (final.pages.get(id) !== number) throw new Error(`目次のページ番号がずれました: ${id}`)
  }
  writeFileSync(output, pdf)
  console.log(`${output} (${final.count}ページ)`)
} finally {
  await browser.close()
}
