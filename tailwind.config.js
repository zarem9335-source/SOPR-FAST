/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#080A0F',
        panel: '#0F141F',
        accent: '#00E5FF',
        neonPurple: '#7C3AED'
      },
      boxShadow: {
        neon: '0 0 28px rgba(0, 229, 255, 0.35)',
        neonStrong: '0 0 45px rgba(0, 229, 255, 0.6)'
      }
    }
  },
  plugins: []
};
