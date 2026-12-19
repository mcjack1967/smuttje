import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'
import pkg from './package.json' with { type: 'json' }

export default defineConfig({
  // Relative base so the build works on any static host and inside Capacitor.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // registered in main.tsx, except in the desktop app (app:// can't use service workers)
      injectRegister: false,
      includeAssets: ['favicon.png', 'logo.png', 'logo-dark.png'],
      manifest: {
        id: './',
        name: 'Smuttje',
        short_name: 'Smuttje',
        description: 'Markdown-Rezepte, Wochenplan und Einkaufsliste',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        scope: './',
        start_url: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/__/],
        globPatterns: ['**/*.{js,wasm,css,html,svg,png,woff2}'],
      },
    }),
  ],
  test: {
    css: { include: [/\/src\/(?:index|styles\/[^/]+)\.css/] },
    setupFiles: ['test/sqliteSetup.ts'],
    include: ['src/**/*.test.ts'],
  },
})
