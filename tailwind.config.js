/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [__dirname + '/src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#05070b',
          900: '#0a0e15',
          850: '#0e131c',
          800: '#121925',
          700: '#1b2433',
          600: '#273246',
          500: '#3a4760',
        },
        brass: {
          // Accent palette driven by CSS variables so the launcher can wear the realm's colours.
          200: 'rgb(var(--accent-200) / <alpha-value>)',
          300: 'rgb(var(--accent-300) / <alpha-value>)',
          400: 'rgb(var(--accent-400) / <alpha-value>)',
          500: 'rgb(var(--accent-500) / <alpha-value>)',
          600: 'rgb(var(--accent-600) / <alpha-value>)',
          700: 'rgb(var(--accent-700) / <alpha-value>)',
        },
        signal: {
          green: '#4ade80',
          red: '#f87171',
          amber: '#fbbf24',
          blue: '#60a5fa',
        },
      },
      fontFamily: {
        display: ['"Cinzel"', '"Trajan Pro"', '"EB Garamond"', '"DejaVu Serif"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', '"Fira Code"', '"DejaVu Sans Mono"', 'ui-monospace', 'monospace'],
        sans: ['Inter', '"Noto Sans"', '"DejaVu Sans"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 0 1px rgb(var(--accent-500) / 0.25), 0 0 24px -4px rgb(var(--accent-500) / 0.3)',
      },
    },
  },
  plugins: [],
};
