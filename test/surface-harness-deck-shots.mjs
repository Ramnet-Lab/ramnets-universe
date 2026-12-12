// Harness screenshots: node test/surface-harness-deck-shots.mjs <outDir> [query ...]  ( e.g. t=1.3  mode=normal&t=1  nan=1 )
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const root = new URL( '..', import.meta.url ).pathname;
const PORT = Number(process.env.TEST_PORT || 5343);
const out = process.argv[2] || new URL('.shots/deck-harness/', import.meta.url).pathname; const qs = process.argv.slice(3);
if (!qs.length) qs.push('t=1.3', 'set=close&t=1.3', 'set=graze&t=1.3', 'set=graze&half=1&t=1.3', 'set=controls&t=1.3');
mkdirSync(out, { recursive: true });
const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
try {
  for (const q of qs) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('console', m => { if (m.type() === 'error') console.log('[err]', m.text().slice(0, 300)); });
    await page.goto(`http://127.0.0.1:${PORT}/test/surface-harness-deck.html?${q}`);
    await page.waitForFunction(() => window.__result, null, { timeout: 150000 });
    const result = await page.evaluate(() => window.__result);
    for (const c of result.checks) console.log(c.pass ? 'PASS' : 'FAIL', c.name, c.detail);
    if (result.checks.some(c => !c.pass)) process.exitCode = 1;
    await page.waitForTimeout(800);
    const name = q.replace(/[^a-z0-9]+/gi, '_') || 'lit';
    await page.screenshot({ path: `${out}/h_${name}.png` });
    console.log(`${out}/h_${name}.png`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
