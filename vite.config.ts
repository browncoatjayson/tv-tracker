import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  // Base public path.
  //  - Local dev / preview: '/'
  //  - GitHub Pages project site: '/<repo-name>/'
  // The deploy workflow sets VITE_BASE automatically from the repo name,
  // so you never have to hardcode it here.
  base: process.env.VITE_BASE ?? '/',
  // Build timestamp, surfaced in feedback reports (see data/support.ts) so a bug
  // report says which build the reporter is on. JSON.stringify makes it a string
  // literal in the bundle.
  define: {
    __APP_BUILD__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    rollupOptions: {
      output: {
        // Keep the React runtime in its own chunk so app-code edits don't bust it
        // for returning visitors (Dexie, react-query and jszip already split out
        // automatically). Route views are split via React.lazy in App.tsx.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react'
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      // Prompt the user to reload when a new build is available (see UpdatePrompt).
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'app-icon.svg', 'apple-touch-icon.png'],
      // Pull the notificationclick handler into the generated service worker, and
      // precache the bundled woff2 fonts (not in the default glob) so the custom
      // font options keep working offline.
      workbox: {
        importScripts: ['notify-sw.js'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
      },
      manifest: {
        name: 'TV Tracker',
        short_name: 'TV Tracker',
        description:
          'Track the shows and movies you watch, rate them, and see what is coming up.',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        // PNG icons for Android/installability; SVG kept as a scalable extra.
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'app-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
})
