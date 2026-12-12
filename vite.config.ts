import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { devLogPlugin } from './scripts/dev-log-plugin'

// The transcription worker only needs the WebAssembly backend at runtime.
// Pointing the WebGPU entry point at the WASM build removes the JSEP bundle
// (~27 MB) and keeps the packaged app smaller. The worker is configured to
// fetch the pinned, locally-bundled ORT WASM assets, never a CDN copy.
export default defineConfig({
  // Dev only: the glasses WebView streams its console to the terminal.
  plugins: [react(), devLogPlugin()],
  server: {
    host: true,
    port: 5173,
  },
  worker: {
    format: 'es',
  },
  resolve: {
    alias: [
      { find: /^onnxruntime-web\/webgpu$/, replacement: 'onnxruntime-web/wasm' },
      { find: '@', replacement: '/src' },
    ],
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
  },
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2048,
  },
})
