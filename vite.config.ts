import { defineConfig, type Plugin } from 'vite';
import { execSync } from 'node:child_process';
import { sri } from 'vite-plugin-sri3';
import { VitePWA } from 'vite-plugin-pwa';

/** Non-precached build.json (timestamp + short commit) so About can show
 *  what is actually deployed. */
function buildInfo(): Plugin {
  const builtAt = new Date().toISOString();
  let commit = process.env.CF_PAGES_COMMIT_SHA ?? '';
  if (!commit) {
    try {
      commit = execSync('git rev-parse --short HEAD').toString().trim();
    } catch {
      /* no git */
    }
  }
  return {
    name: 'build-info',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ builtAt, commit: commit.slice(0, 7) }) });
    },
  };
}

export default defineConfig({
  server: { port: 5173, host: '127.0.0.1' },
  build: { sourcemap: 'hidden' },
  worker: { format: 'es' },
  plugins: [
    buildInfo(),
    sri(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      manifest: {
        id: '/',
        name: 'Shared Klondike',
        short_name: 'Klondike',
        description: 'Draw-one Klondike. One deal a day, one scoreboard per link.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b0d10',
        theme_color: '#0b0d10',
        categories: ['games'],
        icons: [
          { src: '/icon-192-v1.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512-v1.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512-maskable-v1.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
});
