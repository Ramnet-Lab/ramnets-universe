// Harness screenshots: node test/surface-harness-deck-shots.mjs <outDir> [query ...]  ( e.g. t=1.3  mode=normal&t=1  nan=1 )
import { createServer } from 'vite';
import { chromium } from 'playwright';
const root = new URL( '..', import.meta.url ).pathname;
const PORT = 5343;
const out = process.argv[2]; const qs = process.argv.slice(3);
const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
try {
  for (const q of qs) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('console', m => { if (m.type() === 'error') console.log('[err]', m.text().slice(0, 300)); });
    await page.goto(`http://127.0.0.1:${PORT}/test/surface-harness-deck.html?${q}`);
    await page.waitForFunction(() => window.__result, null, { timeout: 150000 });
    await page.waitForTimeout(800);
    const name = q.replace(/[^a-z0-9]+/gi, '_') || 'lit';
    await page.screenshot({ path: `${out}/h_${name}.png` });
    console.log(`${out}/h_${name}.png`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
