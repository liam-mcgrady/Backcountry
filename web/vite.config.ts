import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// BASE_PATH lets the same build work at a domain root (Vercel/Cloudflare) or under
// /backcountry/ (GitHub Pages).
const base = process.env.BASE_PATH ?? '/'

export default defineConfig({
  base,
  worker: { format: 'es' },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Backcountry — Wasatch Ski Touring Planner',
        short_name: 'Backcountry',
        description: 'Slope angle, aspect, conditions and route planning for the Wasatch.',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'any',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // "Open in Backcountry" for track files (src/lib/openWith.ts). Chrome/Edge desktop use
        // file_handlers (launchQueue); Android uses share_target, handled by share-target-sw.js.
        // Safari on iOS supports neither; the native iOS app registers the types in Info.plist.
        file_handlers: [{
          action: './',
          accept: {
            'application/gpx+xml': ['.gpx'],
            'application/vnd.ant.fit': ['.fit'],
            'application/zip': ['.zip'],
          },
        }],
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            files: [{ name: 'track', accept: ['.gpx', '.fit', '.zip', 'application/gpx+xml', 'application/vnd.ant.fit', 'application/zip', 'application/octet-stream'] }],
          },
        },
        launch_handler: { client_mode: 'focus-existing' },
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,geojson,pbf}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Runs before Workbox's own handlers so it can take the share_target POST.
        importScripts: ['share-target-sw.js'],
        // Cache names must match src/lib/offline.ts so downloaded zones are served offline.
        runtimeCaching: [
          {
            // Avalanche records etc.: fresh when online, cached copy when offline.
            urlPattern: ({ url }) => url.pathname.includes('/data/') && url.pathname.endsWith('.json'),
            handler: 'NetworkFirst',
            options: { cacheName: 'app-data', networkTimeoutSeconds: 5 },
          },
          {
            urlPattern: /^https:\/\/basemap\.nationalmap\.gov\/.*\/tile\//,
            handler: 'CacheFirst',
            options: { cacheName: 'tiles-basemap', cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: /^https:\/\/elevation-tiles-prod\.s3\.amazonaws\.com\//,
            handler: 'CacheFirst',
            options: { cacheName: 'tiles-dem', cacheableResponse: { statuses: [200] } },
          },
          {
            // Land ownership: the saved copy at once, and a newer one for next time.
            urlPattern: /^https:\/\/gis\.blm\.gov\/.*\/tile\//,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'tiles-land', cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: /^https:\/\/tile\.opentopomap\.org\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'tiles-opentopo',
              expiration: { maxEntries: 2000, maxAgeSeconds: 30 * 24 * 3600 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
})
