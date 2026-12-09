// Manual probe, not part of run.mjs: does the embedded app start its sound and music without a press in the view, under
// Chrome's strict autoplay policy ( --autoplay-policy=user-gesture-required )? Usage: TEST_PORT=5212 node test/autoplay.mjs
// Each case builds a host page that adds the iframe ( allow="autoplay" ) after a click in the parent, or with no click,
// then reads the AudioContext state and the music element after ramnet:ready. The blocked case then clicks in the view.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5196 );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: ! process.env.HEADED, ignoreDefaultArgs: [ '--autoplay-policy=no-user-gesture-required', '--mute-audio' ], args: [ '--enable-unsafe-webgpu', '--autoplay-policy=user-gesture-required' ] } );

// the host page reports everything itself: Playwright's page.evaluate runs with a user gesture, which would hide the policy
const host = ( auto ) => `<!doctype html><base href="/"><style>html,body{margin:0;height:100%;background:#000}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>
<button id="go" style="position:fixed;z-index:5;left:10px;top:10px">Engage</button>
<script>
const report=(tag)=>{const w=document.querySelector('iframe').contentWindow,a=w.__app.audio,el=a._el;
console.log(tag+' '+JSON.stringify({parentActive:navigator.userActivation.hasBeenActive,frameActive:w.navigator.userActivation.hasBeenActive,ctx:a.ctx&&a.ctx.state,musicPlaying:a.musicPlaying,element:el?(el.paused?'paused':'playing'):'none',t:el?+el.currentTime.toFixed(2):0}))};
window.report=report;
addEventListener('message',e=>{if(e.data&&e.data.type==='ramnet:ready')setTimeout(()=>report('READY'),2500)});
const engage=()=>{const f=document.createElement('iframe');f.allow='autoplay';f.src='/index.html?embed=1&mode=explore';document.body.appendChild(f);document.getElementById('go').remove()};
document.getElementById('go').onclick=engage;
${ auto ? 'setTimeout(engage,100);' : '' }
</script>`;

async function run( name, gesture ) {

	const page = await browser.newPage();
	const lines = [];
	page.on( 'console', ( m ) => lines.push( m.text() ) );
	const take = async ( tag, ms ) => { const t = Date.now(); while ( Date.now() - t < ms ) { const l = lines.find( ( x ) => x.startsWith( tag + ' ' ) ); if ( l ) return JSON.parse( l.slice( tag.length + 1 ) ); await new Promise( ( r ) => setTimeout( r, 100 ) ); } return null; };
	await page.route( `http://127.0.0.1:${ PORT }/host-probe.html`, ( r ) => r.fulfill( { contentType: 'text/html', body: host( ! gesture ) } ) );
	await page.goto( `http://127.0.0.1:${ PORT }/host-probe.html` );
	if ( gesture ) await page.click( '#go' );
	const before = await take( 'READY', 90000 );
	console.log( `${ name }: 2.5 s after ready, no press in the view:`, JSON.stringify( before ) );
	if ( before && ( before.ctx !== 'running' || before.element !== 'playing' ) ) {

		await page.mouse.click( 400, 300 ); // a real click in the view: the gesture fallback
		await page.waitForTimeout( 2500 );
		// read through a console-only path: a frame-side timer logs again ( evaluate would add a gesture, but after the click that no longer matters )
		await page.evaluate( () => window.report( 'CLICK' ) );
		console.log( `${ name }: after a click in the view:`, JSON.stringify( await take( 'CLICK', 5000 ) ) );

	}

	await page.close();

}

try {

	await run( 'click in parent first', true );
	await run( 'no click anywhere', false );

} finally {

	await browser.close();
	await server.close();

}
