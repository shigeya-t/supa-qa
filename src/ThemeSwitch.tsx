import { setTheme, useTheme } from './theme.ts'

export function ThemeSwitch() {
  const dark = useTheme() === 'dark'
  return (
    <button
      type="button"
      role="switch"
      className="theme-switch"
      aria-checked={dark}
      aria-label="ダークモード"
      title={dark ? 'ライトモードにする' : 'ダークモードにする'}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
    >
      <span className="thumb">
        <svg viewBox="0 0 24 24" aria-hidden>
          {dark ? (
            <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" fill="currentColor" />
          ) : (
            <>
              <circle cx="12" cy="12" r="4.5" fill="currentColor" />
              <path
                d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round"
              />
            </>
          )}
        </svg>
      </span>
    </button>
  )
}
