/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0A0D12',
        surface: '#131821',
        raised: '#1B2230',
        line: '#252D3C',
        text: '#E6E9F0',
        muted: '#7E8AA0',
        // The one accent. Deliberately not green — green is spoken for.
        ember: { DEFAULT: '#FF8A3D', dim: '#B85F26', wash: 'rgba(255,138,61,0.12)' },
        // Semantic price direction. These two colours mean one thing only.
        up: { DEFAULT: '#2EE6A8', wash: 'rgba(46,230,168,0.12)' },
        down: { DEFAULT: '#FF4D6D', wash: 'rgba(255,77,109,0.12)' },
      },
      fontFamily: {
        display: ['Archivo', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.04em' }],
      },
      keyframes: {
        // Price cells wash with colour on change, then fade. This is how a
        // trader sees movement without reading numbers.
        flashUp: {
          '0%': { backgroundColor: 'rgba(46,230,168,0.22)' },
          '100%': { backgroundColor: 'transparent' },
        },
        flashDown: {
          '0%': { backgroundColor: 'rgba(255,77,109,0.22)' },
          '100%': { backgroundColor: 'transparent' },
        },
        tape: {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
        pulse2: {
          '0%,100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
      },
      animation: {
        'flash-up': 'flashUp 600ms ease-out',
        'flash-down': 'flashDown 600ms ease-out',
        tape: 'tape 60s linear infinite',
        'pulse2': 'pulse2 2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
