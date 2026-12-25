import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], publicDir: 'static', build: { outDir: '../public', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0 } });
