export type Theme = 'light' | 'dark'

/** index.html sets the starting theme before the page is drawn, so it never flashes. */
export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

export function saveTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--plastic').trim())
  try {
    localStorage.setItem('theme', theme)
  } catch {
    // Storage blocked: the theme still changes, it just won't be remembered.
  }
}
