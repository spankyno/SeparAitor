import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Copia el cargador .mjs de ONNX Runtime a dist/ort/ para que los hilos
 * WASM lo carguen desde el mismo origen. El .wasm (unos 29 MB) no se copia
 * por defecto porque supera el límite de 25 MiB por archivo de Cloudflare
 * Pages: se sirve desde jsDelivr (ver separator.worker.ts). Si defines
 * VITE_ORT_WASM_URL con una ruta local, también se copia el .wasm.
 */
function ortRuntimePlugin(): Plugin {
  const files = ['ort-wasm-simd-threaded.asyncify.mjs'];
  if (process.env.VITE_ORT_WASM_URL?.startsWith('/')) {
    files.push('ort-wasm-simd-threaded.asyncify.wasm');
  }
  const read = (file: string) =>
    readFileSync(resolve(import.meta.dirname, 'node_modules/onnxruntime-web/dist', file));
  return {
    name: 'ort-runtime',
    configureServer(server) {
      server.middlewares.use('/ort', (req, res, next) => {
        const file = (req.url ?? '').replace(/^\//, '');
        if (!files.includes(file)) return next();
        res.setHeader(
          'Content-Type',
          file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        );
        res.end(read(file));
      });
    },
    generateBundle() {
      for (const file of files) {
        this.emitFile({
          type: 'asset',
          fileName: `ort/${file}`,
          source: read(file),
        });
      }
    },
  };
}

// Cabeceras para aislamiento cross-origin: sin ellas el navegador no da
// SharedArrayBuffer y el WASM de reserva cae a un solo hilo.
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  plugins: [react(), ortRuntimePlugin()],
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  resolve: {
    // Usar la variante de ONNX Runtime con el .wasm externo: sin esto,
    // Vite copiaría el .wasm de 29 MB al despliegue y Cloudflare Pages
    // lo rechazaría por superar su límite de 25 MiB por archivo.
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  worker: {
    format: 'es',
  },
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        'acerca-de': resolve(import.meta.dirname, 'acerca-de/index.html'),
        privacidad: resolve(import.meta.dirname, 'privacidad/index.html'),
        licencia: resolve(import.meta.dirname, 'licencia/index.html'),
      },
    },
  },
});
