/** @type {import('tailwindcss').Config} */
module.exports = {
  // Media-based dark mode: `dark:` variants follow the OS / browser
  // prefers-color-scheme setting automatically (light + dark, auto).
  // No JS, no toggle, no flash — the media query applies on first paint.
  darkMode: 'media',
  content: ['./app/**/*.{js,ts,jsx,tsx}', './components/**/*.{js,ts,jsx,tsx}', './lib/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Surface tokens are CSS variables (see app/globals.css): the same
        // class (text-ink, bg-surface, bg-soft, border-line, ...) renders
        // light in a light system and dark in a dark system.
        primary: 'rgb(var(--color-primary) / <alpha-value>)',
        primaryDark: 'rgb(var(--color-primary-dark) / <alpha-value>)',
        // Fixed #1E3A8A button background in BOTH themes (dark-mode
        // primary text is lighter, but buttons keep the dark blue).
        primaryBtn: 'rgb(var(--color-primary-btn) / <alpha-value>)',
        ink: 'rgb(var(--color-ink) / <alpha-value>)',
        muted: 'rgb(var(--color-muted) / <alpha-value>)',
        surface: 'rgb(var(--color-surface) / <alpha-value>)',
        soft: 'rgb(var(--color-soft) / <alpha-value>)',
        line: 'rgb(var(--color-line) / <alpha-value>)',
        success: '#16A34A',
        warn: '#D97706',
        danger: '#DC2626',
      },
      borderRadius: { 'card': '12px', 'card-lg': '16px', 'card-xl': '24px' },
      fontFamily: { sans: ['var(--font-inter)', 'system-ui', 'sans-serif'] },
      boxShadow: { card: '0 1px 3px rgba(15,23,42,.08), 0 4px 16px rgba(15,23,42,.06)' },
    },
  },
  plugins: [],
};
