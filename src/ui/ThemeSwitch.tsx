import { type ReactElement, useLayoutEffect } from 'react'
import { Icon } from './Icon.tsx'
import { useRemembered } from './useRemembered.ts'

type Theme = { name: string; next: string; scheme: string; icon: string }

const AUTO: Theme = {
  name: 'automatic',
  next: 'light',
  // The stylesheet follows the device, or the page that this tool is shown in.
  scheme: '',
  icon: 'M3 4h18v12H3zM8 20h8M12 16v4',
}
const THEMES: Partial<Record<string, Theme>> = {
  light: {
    name: 'light',
    next: 'dark',
    scheme: 'light',
    icon: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  },
  dark: {
    name: 'dark',
    next: 'auto',
    scheme: 'dark',
    icon: 'M20.5 14.5A9 9 0 0 1 9.5 3.5a9 9 0 1 0 11 11z',
  },
}

/** Light, dark, or what the device has. */
export const ThemeSwitch = (): ReactElement => {
  const [theme, setTheme] = useRemembered('theme', 'auto')
  const { name, next, scheme, icon } = THEMES[theme] ?? AUTO
  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = scheme
  }, [scheme])
  const label = `Colors: ${name}. Change to ${THEMES[next]?.name ?? AUTO.name}.`
  return (
    <button
      type="button"
      className="theme"
      aria-label={label}
      title={label}
      onClick={() => {
        setTheme(next)
      }}
    >
      <Icon lines={icon} />
    </button>
  )
}
