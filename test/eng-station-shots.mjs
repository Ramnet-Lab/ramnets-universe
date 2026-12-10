// Flat review picture of the engineering station's three holo surfaces over a dark field ( screen blend, like the additive overlay ),
// against a mocked app: node test/eng-station-shots.mjs OUT.png
import { chromium } from 'playwright';
import { createServer } from 'vite';
const root = new URL( '..', import.meta.url ).pathname, out = process.argv[2] || '/tmp/eng-flat.png', PORT = 5611;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true } );
const page = await browser.newPage( { viewport: { width: 2300, height: 1300 } } );
page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
await page.route( /__eng\.html/, ( r ) => r.fulfill( { contentType: 'text/html', body: '<html><body style="margin:0;background:#05080c"></body></html>' } ) );
await page.goto( `http://127.0.0.1:${ PORT }/__eng.html` );
await page.addScriptTag( { type: 'module', content: `
const { EngineeringStation } = await import( 'http://127.0.0.1:${ PORT }/src/cockpit/stations/EngineeringScreen.js' );
const { ready } = await import( 'http://127.0.0.1:${ PORT }/src/cockpit/screens/theme.js' );
await ready;
const app = { fps: 54, gpuMs: 11.3, renderScale: 0.85, autoWarp: true, holoOn: true, labels: false, warp: 10, warpLevel: 10,
 flight: { dtdtau: 1.0042 }, cabinLights: { active: 7, max: 12 }, ship: { doors: { open: [ 0, 1, 0, 0.4, 0 ] } }, orbit: { view: { autopilot: { kind: 'orbit' } } },
 cockpit: { keys: [ 'nav','helm','worlds','sci_a','crew_eng','crew_nav' ], scienceNear: false, crew: { isNear: ( k ) => k === 'eng' } },
 _ckFeed: { flightQ: { speedC: 0.1234, radiusM: 30, rHorizon: 3, tideGPerM: 0.0213, hull: 'OK', spin: 0.6, proximity: 0.32, status: 'AUTOPILOT', target: 'Kepler-22b', targetDist: 12.4, throttle: 0.5, firing: true } },
 setHolo( on ) { this.holoOn = on; }, setLabels( on ) { this.labels = on; }, timeWarp: { set( x ) { app.warpLevel = x; } } };
const st = new EngineeringStation( { app } ); st.setActive( true );
for ( let i = 0; i < 120; i ++ ) { app.fps = 50 + 10 * Math.sin( i / 7 ) + Math.random() * 3; app._ckFeed.flightQ.speedC = 0.1 + i * 0.0003; st.screens.main.update( 0.5 ); }
st.model.trend = 0; st.screens.pad.light( 'KeyQ' ); st.screens.pad.hoverId = 'Digit3';
const place = ( s, x, y, w ) => { s.dirty = true; s.draw(); const c = s.canvas; c.style.cssText = 'position:absolute;left:'+x+'px;top:'+y+'px;width:'+w+'px;mix-blend-mode:screen'; document.body.appendChild( c ); };
place( st.screens.main, 10, 10, 1536 ); place( st.screens.bus, 1560, 10, 640 ); place( st.screens.pad, 10, 830, 1120 );
window.done = true;` } );
await page.waitForFunction( () => window.done, null, { timeout: 30000 } );
await page.waitForTimeout( 500 );
await page.screenshot( { path: out } );
await browser.close(); await server.close();
