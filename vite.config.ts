import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import electron from 'vite-plugin-electron/simple';
import path from 'node:path';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              input: {
                main: path.resolve(__dirname, 'electron/main.ts'),
                onnxFaceWorker: path.resolve(
                  __dirname,
                  'electron/services/onnxFaceWorker.ts'
                ),
                ocrWorker: path.resolve(__dirname, 'electron/services/ocrWorker.ts'),
              },
              external: [
                'sql.js',
                'better-sqlite3',
                'sharp',
                'onnxruntime-node',
                'all-the-cities',
                'tesseract.js',
              ],
              output: {
                inlineDynamicImports: false,
                format: 'cjs',
                entryFileNames: '[name].js',
              },
            },
          },
        },
      },
      preload: {
        input: path.join(__dirname, 'electron/preload.ts'),
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              output: {
                format: 'cjs',
                entryFileNames: 'preload.cjs',
              },
            },
          },
        },
      },
      renderer: {},
    }),
  ],
});
