import { useSyncExternalStore } from 'react'

type Theme = 'light' | 'dark'

/** index.html でも、描画前に同じキーを読んで反映している */
const STORAGE_KEY = 'supa-qa-theme'

const root = document.documentElement
const osDark = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

const osTheme = (): Theme => (osDark.matches ? 'dark' : 'light')

/** 選んだ配色は html 要素の data-theme に入っている。空なら OS の設定に従う */
export function getTheme(): Theme {
  const chosen = root.dataset.theme
  return chosen === 'light' || chosen === 'dark' ? chosen : osTheme()
}

function apply(chosen: Theme | null) {
  root.dataset.theme = chosen ?? ''
  listeners.forEach((listener) => listener())
}

/** OS と同じ配色に戻したら保存を消し、また OS の設定に従う */
export function setTheme(theme: Theme) {
  const chosen = theme === osTheme() ? null : theme
  apply(chosen)
  try {
    if (chosen) localStorage.setItem(STORAGE_KEY, chosen)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 保存できない設定のブラウザでは、開いている間だけ有効
  }
}

osDark.addEventListener('change', () => listeners.forEach((listener) => listener()))
// 別タブでの切り替えに追従する。key が null なのは全消去のとき
addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY || e.key === null) apply(e.newValue as Theme | null)
})

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme)
}
