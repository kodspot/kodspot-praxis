import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Each release's own number: names its service-worker cache (main.tsx), and precache.json carries it
// so an open app can tell a newer release is on the server (release.ts).
const BUILD_ID = Date.now().toString(36);

/** Lists the built shell files for the service worker to cache (public/sw.js), and the release. */
function precacheManifest(): Plugin {
  return {
    name: 'praxis-precache',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle)
        // Fonts: only the Latin files; other subsets load on demand through unicode-range.
        // The grammar checker's WebAssembly (about 8 MB compressed) loads only when a student asks.
        .filter(
          (file) =>
            !file.endsWith('.map') &&
            !file.endsWith('.wasm') &&
            (!file.endsWith('.woff2') || file.includes('-latin-wght')),
        )
        .map((file) => `/${file}`);
      this.emitFile({
        type: 'asset',
        fileName: 'precache.json',
        source: JSON.stringify({ build: BUILD_ID, assets }),
      });
    },
  };
}

const api = { target: 'http://127.0.0.1:3000', changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss(), precacheManifest()],
  define: { PRAXIS_BUILD_ID: JSON.stringify(BUILD_ID) },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Each college is its own host: demo.localhost, demo-b.localhost.
    allowedHosts: ['.localhost'],
    // The Host header stays as the browser sent it, so the API finds the college.
    proxy: { '/api': api, '/manifest.webmanifest': api, '/healthz': api },
  },
  build: {
    target: 'es2023',
    // Maps are written for the error tracker but not linked from the files, and the image drops them.
    sourcemap: 'hidden',
    // Fonts stay files: inlined they become data: URLs, which the CSP's font-src 'self' refuses.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
    rolldownOptions: {
      output: {
        // React gets its own chunk. Otherwise it can land in the animation engine's chunk, and that
        // lazily loaded engine is then downloaded up front with it.
        codeSplitting: {
          groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
});
