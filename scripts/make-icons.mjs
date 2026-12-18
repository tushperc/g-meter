// Renders public/icon.svg into the PNG sizes the manifest and iOS need. Uses Playwright's Chromium.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Use a local playwright if installed, else a global one (NODE_PATH=$(npm root -g)).
const { chromium } = await import('playwright').catch(() => createRequire(import.meta.url)('playwright'));

const svg = readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
const out = (f) => new URL(`../public/${f}`, import.meta.url).pathname;
const browser = await chromium.launch();
const page = await browser.newPage();
const shots = [
  ['icon-192.png', 192, 0],
  ['icon-512.png', 512, 0],
  ['apple-touch-icon.png', 180, 0],
  ['icon-maskable-512.png', 512, 0.12], // safe-zone padding, square background
];
for (const [file, size, pad] of shots) {
  await page.setViewportSize({ width: size, height: size });
  const inner = pad ? svg.replace('rx="112"', 'rx="0"') : svg;
  await page.setContent(`<html><body style="margin:0;background:#05070a">
    <div style="width:${size}px;height:${size}px;display:grid;place-items:center">
      <div style="width:${size * (1 - 2 * pad)}px;height:${size * (1 - 2 * pad)}px">${inner.replace('<svg ', '<svg width="100%" height="100%" ')}</div>
    </div></body></html>`);
  await page.screenshot({ path: out(file), omitBackground: false });
}
await browser.close();
console.log('icons written');
