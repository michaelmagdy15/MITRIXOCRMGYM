import { execSync } from 'child_process';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  let gitCommit = (env['VITE_BUILD_COMMIT'] || '').trim();
  if (!gitCommit) {
    try {
      gitCommit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    } catch {
      gitCommit = 'local';
    }
  }
  const builtAtIso = new Date().toISOString();
  const buildId = mode === 'development' ? 'dev' : `${gitCommit}-${Date.now().toString(36)}`;
  const lastUpdated = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Africa/Cairo',
  }).format(new Date());

  return {
    plugins: [
      {
        name: 'emit-version-json',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify(
              {
                buildId,
                commit: gitCommit,
                systemVersion: '12.5',
                lastUpdated,
                builtAt: builtAtIso,
              },
              null,
              2
            ),
          });
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'pwa-icon.png',
          'favicon.png',
          'strikelogo.png',
          'inzan-pwa-icon.png',
          'inzan-favicon.png',
          'inzanlogo.png',
          'inzanlogo_white.png',
          'sw-push.js',
        ],
        manifest: {
          name: 'Strike Boxing Club',
          short_name: 'STRIKE',
          description: 'Strike Boxing Club — Member & Staff Portal',
          theme_color: '#000000',
          background_color: '#000000',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-icon.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-icon.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-icon.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          mode: 'production',
          skipWaiting: true,
          clientsClaim: true,
          importScripts: ['/sw-push.js'],
          // Raise precache limit so core shell chunks are accepted
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallback: null,
          navigateFallbackDenylist: [/^\/assets\//, /\.[a-z0-9]+$/i],
          globPatterns: [
            'assets/index-*.{js,css}',
            'assets/vendor-react-*.js',
            'assets/firebase-core-*.js',
            'assets/firebase-auth-*.js',
            'favicon.png',
            'inzan-favicon.png',
            'inzanlogo.png',
            'inzanlogo_white.png',
            'strikelogo_white.png',
          ],
          ignoreURLParametersMatching: [/^cb$/, /^sw_reloaded$/],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ request }) => request.mode === 'navigate',
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/version\.json(?:\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https?:\/\/[^/]+\/.*\.(?:png|jpg|jpeg|webp|svg|ico)$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'gym-local-images',
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/(firebasestorage\.googleapis\.com|lh3\.googleusercontent\.com|images\.unsplash\.com)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gym-media-cache',
                expiration: {
                  maxEntries: 500,
                  maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
      }),
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env['GEMINI_API_KEY']),
      __APP_BUILD_ID__: JSON.stringify(buildId),
      __APP_BUILD_COMMIT__: JSON.stringify(gitCommit),
      __APP_BUILD_DATE__: JSON.stringify(lastUpdated),
      __APP_BUILT_AT__: JSON.stringify(builtAtIso),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        ...((process.env.VITE_DB_BACKEND || env['VITE_DB_BACKEND']) === 'd1'
          ? { 'firebase/firestore': path.resolve(__dirname, 'src/lib/d1FirestoreAdapter.ts') }
          : {}),
      },
    },
    build: {
      // Silence the large-chunk warning (we've already raised the workbox limit)
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name]-r3-[hash].js',
          chunkFileNames: 'assets/[name]-r3-[hash].js',
          assetFileNames: 'assets/[name]-r3-[hash][extname]',
          manualChunks: (id) => {
            const normalizedId = id.replace(/\\/g, '/');
            // Virtual Rollup/Vite helpers & React/UI runtime BEFORE vendor-export / vendor-charts
            // so neither preload-helper nor reselect/use-sync-external-store traps heavy libs on boot
            if (
              id.includes('commonjsHelpers') ||
              id.includes('vite/preload-helper') ||
              normalizedId.includes('node_modules/react/') ||
              normalizedId.includes('node_modules/react-dom/') ||
              normalizedId.includes('node_modules/scheduler/') ||
              normalizedId.includes('node_modules/react-is/') ||
              normalizedId.includes('node_modules/use-sync-external-store/') ||
              normalizedId.includes('node_modules/reselect/') ||
              normalizedId.includes('node_modules/@base-ui/') ||
              normalizedId.includes('node_modules/@floating-ui/') ||
              normalizedId.includes('node_modules/@radix-ui/') ||
              normalizedId.includes('node_modules/lucide-react/') ||
              normalizedId.includes('node_modules/clsx/') ||
              normalizedId.includes('node_modules/tailwind-merge/') ||
              normalizedId.includes('node_modules/class-variance-authority/') ||
              normalizedId.includes('node_modules/tslib/')
            ) {
              return 'vendor-react';
            }
            // Firebase SDK → separate cacheable chunk
            if (normalizedId.includes('node_modules/firebase')) {
              if (normalizedId.includes('firestore')) return 'firebase-firestore';
              if (normalizedId.includes('auth'))      return 'firebase-auth';
              if (normalizedId.includes('storage'))   return 'firebase-storage';
              return 'firebase-core';
            }
            // Date utilities
            if (normalizedId.includes('node_modules/date-fns')) return 'vendor-dates';
            // Motion / animation runtime
            if (normalizedId.includes('node_modules/motion/') ||
                normalizedId.includes('node_modules/framer-motion/')) {
              return 'vendor-motion';
            }
            // IndexedDB / Dexie local cache
            if (normalizedId.includes('node_modules/dexie/')) {
              return 'vendor-dexie';
            }
            // Router & toast notifications
            if (normalizedId.includes('node_modules/react-router') ||
                normalizedId.includes('node_modules/@remix-run/') ||
                normalizedId.includes('node_modules/sonner/')) {
              return 'vendor-router';
            }
            // Chart / heavy libs
            if (normalizedId.includes('node_modules/recharts') ||
                normalizedId.includes('node_modules/d3')) {
              return 'vendor-charts';
            }
            // Export tools
            if (normalizedId.includes('node_modules/xlsx')) return 'vendor-xlsx';
            if (normalizedId.includes('node_modules/jspdf') ||
                normalizedId.includes('node_modules/html2canvas') ||
                normalizedId.includes('node_modules/pdf-lib') ||
                normalizedId.includes('node_modules/jspdf-autotable')) {
              return 'vendor-export';
            }
            // Heavy static workout / exercise catalog (keeps ExerciseLibraryHub / CoachFloorMode lean & deduplicated)
            if (normalizedId.includes('/src/data/exerciseLibraryData') ||
                normalizedId.includes('/src/data/workoutTemplatesData')) {
              return 'data-workout-catalog';
            }
            return;
          },
        },
      },
    },
    server: {
      allowedHosts: true,
      proxy: {
        '/api': {
          target: `http://localhost:${env['PORT'] || 8080}`,
          changeOrigin: true,
        }
      },
      watch: {
        ignored: ['**/scratch/**', '**/handover_docs/**', '**/.git/**']
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env['DISABLE_HMR'] !== 'true',
    },
  };
});
