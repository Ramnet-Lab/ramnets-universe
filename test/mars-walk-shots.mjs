// TARS on his feet, frame by frame: node test/mars-walk-shots.mjs [outDir] [ONLY=step,turn,door,dock,docked,talk,seat,seatFwd,seatRight] [VIEW=WxH]
//   step: two steps from the side, every 80 ms of his clock   turn: a quarter turn in place, from in front
//   door: through the bridge's aft door into the corridor     dock: backing out of the dock, seen from the pilot seat
//   docked: standing in his dock, from the aisle              talk: the same while a line plays ( speech motion, level meter )
//   seatFwd, seatRight: from the pilot seat, looking ahead ( he docks in that view, right of the helm ) and looking right
//   seat: the default seated view as the page opens. VIEW=WxH sets the viewport ( default 960x600 )
// The app's own clock keeps running ( lights, doors ); Mars' clock is stepped here, so the frames are evenly spaced in his time.
// Each sequence is also saved as one contact sheet ( <name>_sheet.png ) when Python with Pillow is present.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.TEST_PORT || 5352 );
const out = process.argv[ 2 ] || '/tmp/mars-walk';
mkdirSync( out, { recursive: true } );
const VIEW = ( ( [ w, h ] ) => ( { width: w, height: h } ) )( ( process.env.VIEW || '960x600' ).split( 'x' ).map( Number ) );
const ONLY = process.env.ONLY ? process.env.ONLY.split( ',' ) : null;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );

// eye-frame metres: feet on the deck at y -1.66; camera { feet, target }, Mars { x, z, yaw } and what he does, frames x dt seconds
const SEQ = {
	step: { cam: [ [ 1.75, - 1.66, 3.0 ], [ 3.5, - 1.15, 3.0 ] ], mars: [ 3.5, 2.0, 0 ], act: ( m ) => m.gait.walk( 1.8, 1 ), frames: 18, dt: 0.08, skip: 0.7 },
	turn: { cam: [ [ - 3.2, - 1.66, 3.3 ], [ - 3.2, - 1.0, 5.6 ] ], mars: [ - 3.2, 5.6, Math.PI ], act: ( m ) => m.gait.turn( Math.PI / 2 + Math.PI ), frames: 12, dt: 0.1, skip: 0 },
	door: { cam: [ [ 0.2, - 1.66, 11.6 ], [ 0, - 0.9, 5.5 ] ], mars: [ 0, 5.2, 0 ], act: ( m ) => m.command( 'goto', 'systems' ), frames: 16, dt: 0.5, skip: 0 },
	dock: { cam: null, mars: null, act: ( m ) => m.command( 'goto', 'chart' ), frames: 12, dt: 0.5, skip: 0 },
	// docked beside the helm, from the aisle in front of him, and the same while a line plays ( the bars' speech motion, the meter )
	docked: { cam: [ [ - 0.6, - 1.66, - 0.7 ], [ 1.15, - 0.8, - 1.25 ] ], mars: null, act: () => {}, frames: 2, dt: 0.5, skip: 0 },
	// from the pilot seat: looking forward ( he stands right of the helm ), as the page opens, and looking right ( past him )
	seatFwd: { cam: null, look: 0, mars: null, act: () => {}, frames: 1, dt: 0.5, skip: 0 },
	seat: { cam: null, mars: null, act: () => {}, frames: 1, dt: 0.5, skip: 0 },
	seatRight: { cam: null, look: - 95, mars: null, act: () => {}, frames: 1, dt: 0.5, skip: 0 },
	talk: { cam: [ [ 0.75, - 1.66, - 0.4 ], [ 1.15, - 0.2, - 1.25 ] ], mars: null, act: ( m ) => { const s = __app.cockpit.screens.mars; s.chatLine( 'mars', 'Humor is at seventy five percent. That was not a joke.' ); s.beginSpeech(); s.setLevel( 0.7 ); }, frames: 8, dt: 0.4, skip: 0, end: () => __app.cockpit.screens.mars.endSpeech() },
};

try {

	const ctx = await browser.newContext( { viewport: VIEW, colorScheme: 'dark' } );
	const page = await ctx.newPage();
	page.setDefaultTimeout( 120000 );
	page.on( 'pageerror', ( e ) => console.log( `[exception] ${ e.message }` ) );
	page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.log( `[error] ${ m.text() }` ); } );
	await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&mode=cockpit&noAudio&mars=roam` );
	await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.cockpit && window.__app.engine.frame > 60, null, { timeout: 120000 } );
	const model = await page.evaluate( () => __app.cockpit.tarsReady );
	console.log( model ? 'TARS model loaded' : 'TARS model NOT loaded: the plain bars are shown' );
	await page.evaluate( () => {

		const a = __app, c = a.cockpit, m = c.mars;
		a.adaptive = false;
		a.flight.setPose( { world: [ 0, 4, 40 ], observer: 'static' } );
		a.flight.update = () => {};
		a.setHolo( false );
		a.ui.setKeys?.( false, false );
		// Mars' clock is stepped by hand: the cockpit only places his meshes
		const frame = c._marsFrame, upd = m.update;
		c._marsFrame = function ( dt ) { m.update = () => {}; frame.call( this, dt ); m.update = upd; };
		m.pinned = false;

	} );
	for ( const [ name, s ] of Object.entries( SEQ ) ) {

		if ( ONLY && ! ONLY.includes( name ) ) continue;
		await page.evaluate( ( s ) => {

			const a = __app, c = a.cockpit, m = c.mars;
			// back to the dock, still
			m.mode = 'docked'; m.legs = null; m.face = null; m.gait.stand( m.dockX, m.dockZ, m.dockYaw ); m.rest = 1e9;
			if ( s.mars ) { m.gait.stand( s.mars[ 0 ], s.mars[ 1 ], s.mars[ 2 ] ); m.mode = 'stay'; }
			if ( s.cam ) {

				if ( ! c.walking ) { c.setWalking( true ); a.ui.setWalking?.( true ); }
				const [ f, t ] = s.cam, dd = t.map( ( x, i ) => x - f[ i ] - ( i === 1 ? 1.65 : 0 ) );
				c.feet.set( ...f );
				c.walkYaw = Math.atan2( - dd[ 0 ], - dd[ 2 ] ); c.walkPitch = Math.asin( dd[ 1 ] / Math.hypot( ...dd ) );

			} else if ( c.walking ) { c.setWalking( false ); a.ui.setWalking?.( false ); }
			if ( s.look !== undefined ) { c.yaw = c.yawT = s.look * Math.PI / 180; c.pitch = c.pitchT = - 0.08; }

		}, { mars: s.mars, cam: s.cam, look: s.look } );
		await page.evaluate( `( ${ s.act } )( __app.cockpit.mars )` );
		const step = async ( t ) => page.evaluate( ( t ) => {

			const c = __app.cockpit, m = c.mars;
			for ( let k = 0; k < Math.round( t / ( 1 / 120 ) ); k ++ ) { m.update( 1 / 120, c.walking ? c.feet : null ); c.ship.updateDoors?.( 1 / 120, c.walking ? c.feet : null, m.presence ); }

		}, t );
		if ( s.skip ) await step( s.skip );
		await page.waitForTimeout( 1500 );
		const files = [];
		for ( let i = 0; i < s.frames; i ++ ) {

			await page.waitForTimeout( 120 );
			const file = `${ out }/${ name }_${ String( i ).padStart( 2, '0' ) }.png`;
			await page.screenshot( { path: file } );
			files.push( file );
			await step( s.dt );

		}

		if ( s.end ) await page.evaluate( `( ${ s.end } )()` );
		console.log( 'saved', name, files.length, 'frames' );
		try {

			execFileSync( 'python3', [ '-c', `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f) for f in fs]; w,h=ims[0].size; s=0.4; cols=4; rows=(len(ims)+cols-1)//cols
sheet=Image.new('RGB',(int(w*s)*cols,int(h*s)*rows))
for i,im in enumerate(ims): sheet.paste(im.resize((int(w*s),int(h*s))),((i%cols)*int(w*s),(i//cols)*int(h*s)))
sheet.save(sys.argv[1])`, `${ out }/${ name }_sheet.png`, ...files ] );
			console.log( 'sheet', `${ out }/${ name }_sheet.png` );

		} catch { /* no Pillow: the frames are there */ }

	}

} finally {

	await browser.close();
	await server.close();

}
