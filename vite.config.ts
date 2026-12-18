import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

// `npm run dev` serves over HTTPS on your LAN so a phone can reach the motion sensors.
// Set HTTP=1 to turn the self-signed certificate off (e.g. behind your own TLS tunnel).
// DEMO_BUILD=1: a self-contained demo (synthetic sensors, relative paths, no service worker)
// for hosts that sandbox the page and block motion/GPS, e.g. a Claude artifact link.
const demoBuild = !!process.env.DEMO_BUILD;

export default defineConfig({
  // BASE=/g-meter/ for a GitHub Pages project site; the CI workflow sets it.
  base: demoBuild ? './' : process.env.BASE ?? '/',
  define: { __DEMO_BUILD__: JSON.stringify(demoBuild) },
  build: demoBuild ? { outDir: 'dist-demo' } : {},
  plugins: [
    react(),
    ...(process.env.HTTP ? [] : [basicSsl()]),
    ...(demoBuild ? [] : [VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'G Meter',
        short_name: 'G Meter',
        description: 'Turn your phone into a car G-meter.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0a0b0d',
        theme_color: '#0a0b0d',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: 'index.html',
      },
    })]),
  ],
  server: { host: true },
  test: { include: ['src/**/*.test.ts'] },
});
