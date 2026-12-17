import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:3001' } },
  build: { rolldownOptions: { output: { codeSplitting: { groups: [
    { name: 'charts', test: /node_modules\/(recharts|d3-|victory-|@reduxjs|react-redux)/ },
  ] } } } },
});
