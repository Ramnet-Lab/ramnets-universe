// Actual renderer submissions, presentation cadence and floating-origin uploads on the local GPU.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
const port = Number( process.env.TEST_PORT || 5383 );
const server = await createServer( { logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu' ] } );
try {
	const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
	const errors = [];
	page.on( 'pageerror', e => errors.push( e.message ) );
	await page.goto( `http://127.0.0.1:${ port }/?prologue=0&mode=cockpit&scale=1` );
	await page.waitForFunction( () => window.__app?.cockpit && __app.engine.frame > 100, null, { timeout: 90000 } );
	await page.evaluate( () => {
		const a = __app, r = a.shipRenderer, original = r.render.bind( r );
		a.flight.update = () => {};
		r.render = ( ...args ) => {
			const m = a.engine.meshRenderer; m._beginFrame();
			const before = { ...m.stats }; original( ...args );
			window.__shipDraws = { draws: m.stats.draws - before.draws, triangles: m.stats.triangles - before.triangles };
		};
	} );
	const result = {};
	for ( const mode of [ 'cockpit', 'chase' ] ) for ( const radius of [ 40, 1500 ] ) {
		await page.evaluate( ( { mode, radius } ) => {
			const a = __app;
			a.setMode( mode ); a.flight.setPose( { world: [ 0, 0, radius ], observer: 'static' } );
			a.ship.quaternion.set( 0, 0, 0, 1 ); a.shipControl.forced = { throttle: 0.3 };
		}, { mode, radius } );
		await page.waitForTimeout( 1800 );
		const sample = await page.evaluate( async mode => {
			const intervals = [], draws = [], matrix = [], a = __app;
			let last = performance.now();
			for ( let i = 0; i < 100; i ++ ) {
				await new Promise( requestAnimationFrame );
				const now = performance.now();
				if ( i > 10 ) { intervals.push( now - last ); draws.push( { ...window.__shipDraws } ); }
				last = now;
				const part = a.ship.parts[ mode === 'cockpit' ? 'cockpit_dash' : 'hull' ];
				const o = part.__draw.slot * 64;
				matrix.push( Array.from( a.engine.meshRenderer.drawData.slice( o, o + 16 ) ) );
			}
			const sorted = intervals.sort( ( x, y ) => x - y );
			const median = sorted[ sorted.length >> 1 ];
			return { medianFrameMs: +median.toFixed( 2 ), fps: +( 1000 / median ).toFixed( 1 ), scale: a.renderScale,
				draws: [ Math.min( ...draws.map( d => d.draws ) ), Math.max( ...draws.map( d => d.draws ) ) ],
				triangles: [ Math.min( ...draws.map( d => d.triangles ) ), Math.max( ...draws.map( d => d.triangles ) ) ],
				matrix: matrix.at( -1 ), maxTranslation: Math.max( ...matrix.flatMap( m => m.slice( 12, 15 ).map( Math.abs ) ) ),
				matrixDrift: Math.max( ...matrix.flatMap( m => m.map( ( v, j ) => Math.abs( v - matrix[ 0 ][ j ] ) ) ) ) };
		}, mode );
		assert( sample.maxTranslation < 0.2, `${ mode } ${ radius }: model upload is origin-relative` );
		assert( sample.matrixDrift < 1e-7, `${ mode } ${ radius }: static geometry does not jitter` );
		result[ `${ mode }_${ radius }` ] = sample;
	}
	for ( const mode of [ 'cockpit', 'chase' ] ) {
		const near = result[ `${ mode }_40` ].matrix, far = result[ `${ mode }_1500` ].matrix;
		assert( near.every( ( v, i ) => Math.abs( v - far[ i ] ) < 1e-7 ), `${ mode }: near/far uploads agree` );
	}
	assert.deepEqual( errors, [] );
	for ( const v of Object.values( result ) ) delete v.matrix;
	console.log( JSON.stringify( result, null, 2 ) );
	console.log( 'PASS: finite origin-relative uploads; no static matrix drift at 40 M or 1500 M' );
} finally {
	await browser.close(); await server.close();
}
