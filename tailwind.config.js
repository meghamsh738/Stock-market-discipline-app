/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      boxShadow: {
        panel: '0 12px 30px -18px rgba(15, 29, 40, 0.36)',
      },
      colors: {
        ink: '#13232f',
        slate: '#4f6372',
        calm: '#edf3f7',
        mint: '#b7efe4',
        amber: '#ffdc8f',
        coral: '#ffc8b8',
      },
    },
  },
  plugins: [],
}
