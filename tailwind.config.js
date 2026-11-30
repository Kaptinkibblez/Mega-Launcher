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
          300: '#f3d68b',
          400: '#e7c062',
          500: '#d4a53c',
          600: '#a97f25',
          700: '#7a5b1a',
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
        glow: '0 0 0 1px rgba(212,165,60,0.25), 0 0 24px -4px rgba(212,165,60,0.25)',
      },
    },
  },
  plugins: [],
};
