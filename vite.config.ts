import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Relative paths so the built site also works from a sub-folder (itch.io, file hosting).
  base: './',
  server: { port: 5173 },
});
