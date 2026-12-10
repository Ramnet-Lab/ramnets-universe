// Shared performance suite ( perf-cpu and perf-gpu ): a Vite dev server plus headless Chrome ( WebGPU ) at 1440x900. Each view loads
// a fresh page with ?perf=1, is set up by script, settles, then is measured for MEASURE_MS while a scripted move runs.
// Per view it reports: frame interval median / p95 ( fps ), CPU ms per frame by system ( the App's per-frame calls, timed by
// wrapping them ), the whole _frame, uploads to the GPU per second ( count and bytes, by source size ), Chrome's own
// ScriptDuration / TaskDuration per frame and heap growth, and, when perf-gpu's profiler is present ( window.__gpuPerf ),
// GPU ms by pass.
// Usage: PERF_PORT=5260 node test/perf-suite.mjs [view ...]       views: seated walk table station flight explore browser
//   MEASURE_MS ( default 6000 ), SETTLE_MS ( default 4000 ), QS ( extra query, appended ), OUT=file.json ( full JSON ),
//   EVAL='js' runs in the page after a view's setup ( for A/B experiments ),
//   TRACE=1 records a Chrome trace of the window and reports each process thread's busy ms per frame ( the GPU process's
//   main thread carries canvas 2D raster, image copies and WebGPU command execution ),
//   REPORT='js expression' is evaluated after the window and printed as JSON,
//   ALLOC=1 samples allocations over the window ( CDP HeapProfiler, includes garbage ) and prints the top allocating functions,
//   SHOTS=dir saves a screenshot of each view after its window ( dir/<view>.png ), for before / after comparisons,
//   PROFILE=1 also records a CDP CPU profile per view and prints the top self-time functions.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.PERF_PORT || process.env.TEST_PORT || 5260 );
const MEASURE = Number( process.env.MEASURE_MS || 6000 ), SETTLE = Number( process.env.SETTLE_MS || 4000 );
const QS = process.env.QS || '';
const ALL = [ 'seated', 'walk', 'table', 'station', 'flight', 'explore', 'browser' ];
const views = process.argv.slice( 2 ).length ? process.argv.slice( 2 ) : ALL;

// the App's per-frame calls to time: [ owner path on __app ( '' = the app ), method ]
const SYSTEMS = [
	[ '', '_orbitFrame' ], [ '', '_navFrame' ], [ '', '_throttleFrame' ], [ '', '_warpFrame' ], [ '', '_orbitSteer' ], [ '', '_flightStep' ],
	[ '', '_travelStep' ], [ '', '_tideFrame' ], [ '', '_audioFrame' ], [ '', '_cockpitFeed' ], [ '', '_scienceFrame' ], [ '', '_holoTableFrame' ],
	[ '', '_cameraFrame' ], [ '', '_envProbeFrame' ], [ '', '_hoverStep' ], [ '', '_hudFrame' ], [ '', '_holoFrame' ], [ '', '_tagFrame' ], [ '', '_trackGpu' ],
	[ 'fly', 'update' ], [ 'shipControl', 'update' ], [ 'cockpit', 'walkStep' ], [ 'cockpit', 'update' ], [ 'holoBrowser', 'frame' ],
	[ 'shipCamera', 'update' ], [ 'cabinLights', 'update' ], [ 'world', 'update' ], [ 'post', 'beginFrame' ], [ 'post', 'renderTrace' ],
	[ 'shipRenderer', 'render' ], [ 'tagPass', 'record' ], [ 'hud', 'draw' ], [ 'holo', 'frame' ], [ 'post', 'render' ], [ 'post', 'endFrame' ],
];

const E = ( [ x, y, z ] ) => [ x, y - 0.71, z + 3.4 ]; // hull metres to the eye frame ( ShipGeometry SEAT )

const VIEWS = {
	seated: { mode: 'cockpit', async setup( p ) { await p.evaluate( () => __app.ui.setKeys( false, false ) ); },
		move: () => { const c = __app.cockpit; const t = performance.now() / 1000; c.yaw = c.yawT = 0.35 * Math.sin( t * 0.7 ); c.pitch = c.pitchT = - 0.05; } },
	walk: { mode: 'cockpit', async setup( p ) { await p.evaluate( ( [ f ] ) => { __app.ui.setKeys( false, false ); __app.setWalking( true ); __app.cockpit.feet.set( f[ 0 ], - 1.66, f[ 2 ] ); }, [ E( [ 0, 0, 1.0 ] ) ] ); },
		move: () => { const c = __app.cockpit; const t = performance.now() / 1000; c.walkYaw = Math.PI + 1.4 * Math.sin( t * 0.5 ); c.walkPitch = - 0.05; } },
	table: { mode: 'cockpit', async setup( p ) {

		await p.evaluate( () => {

			const a = __app, ck = a.cockpit, ht = a.holoTable, T = ht.table;
			a.ui.setKeys( false, false ); if ( ! ck.walking ) a.setWalking( true );
			const v = ck.feet.clone(), f = ht.tableToShip( v.set( T.w / 2 + T.rail + 0.9, 0, 0 ) );
			ck.feet.set( f.x, ck._walk.floor, f.z );
			const L = ht.tableToShip( v.set( 0, 0.6, 0 ) ), e = ck.feet.clone(); e.y += ck._walk.eye; const d = L.sub( e );
			ck.walkYaw = Math.atan2( - d.x, - d.z ); ck.walkPitch = Math.asin( d.y / d.length() ); window.__baseYaw = ck.walkYaw;

		} );

	}, move: () => { const c = __app.cockpit; c.walkYaw = window.__baseYaw + 0.25 * Math.sin( performance.now() / 1000 * 0.6 ); } },
	station: { mode: 'cockpit', async setup( p ) { await p.evaluate( () => { __app.ui.setKeys( false, false ); __app.setWalking( true ); __app.setWalking( false, 'crew:eng' ); } ); }, move: null },
	browser: { mode: 'cockpit', async setup( p ) { await p.evaluate( () => { __app.ui.setKeys( false, false ); __app.setWalking( true ); __app.setWalking( false, 'browser' ); } ); }, move: null },
	flight: { mode: 'chase', key: 'KeyW', move: null },
	explore: { mode: 'explore', key: 'KeyW', move: null },
};

const pct = ( a, p ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s.length ? s[ Math.min( s.length - 1, Math.floor( p * s.length ) ) ] : 0; };
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu', '--enable-dawn-features=allow_unsafe_apis', '--disable-dawn-features=timestamp_quantization' ] } );
const results = [];

try {

	for ( const name of views ) {

		const v = VIEWS[ name ];
		if ( ! v ) { console.error( `unknown view ${ name }` ); continue; }
		const page = await browser.newPage( { viewport: { width: 1440, height: 900 } } );
		page.on( 'pageerror', ( e ) => console.error( `[${ name } exception] ${ e.message }` ) );
		page.on( 'console', ( m ) => { if ( m.type() === 'error' ) console.error( `[${ name } error] ${ m.text().slice( 0, 200 ) }` ); } );
		await page.addInitScript( () => {

			// GPU uploads: count and bytes per call kind, keyed by source size
			const u = window.__up = { on: false, calls: {}, bytes: {} };
			const add = ( k, b ) => { u.calls[ k ] = ( u.calls[ k ] || 0 ) + 1; u.bytes[ k ] = ( u.bytes[ k ] || 0 ) + b; };
			const Q = window.GPUQueue && GPUQueue.prototype;
			if ( Q ) {

				const ce = Q.copyExternalImageToTexture;
				Q.copyExternalImageToTexture = function ( src, dst, size ) {

					if ( u.on ) { const w = size.width ?? size[ 0 ], h = size.height ?? size[ 1 ] ?? 1; add( `copyExt ${ w }x${ h }`, w * h * 4 ); }
					return ce.call( this, src, dst, size );

				};
				const wt = Q.writeTexture;
				Q.writeTexture = function ( dst, data, layout, size ) {

					if ( u.on ) { const w = size.width ?? size[ 0 ], h = size.height ?? size[ 1 ] ?? 1; add( `writeTex ${ w }x${ h }`, data.byteLength ?? 0 ); }
					return wt.call( this, dst, data, layout, size );

				};
				const wb = Q.writeBuffer;
				Q.writeBuffer = function ( buf, off, data, dOff, size ) {

					if ( u.on ) { const b = size !== undefined ? size * ( data.BYTES_PER_ELEMENT || 1 ) : ( data.byteLength ?? 0 ) - ( dOff || 0 ) * ( data.BYTES_PER_ELEMENT || 1 ); add( b >= 65536 ? 'writeBuffer >=64K' : b >= 4096 ? 'writeBuffer 4K-64K' : 'writeBuffer <4K', b ); }
					return wb.call( this, buf, off, data, dOff, size );

				};

			}

		} );
		const cdp = await page.context().newCDPSession( page );
		await cdp.send( 'Performance.enable' );
		await page.goto( `http://127.0.0.1:${ PORT }/?prologue=0&perf=1&mode=${ v.mode }${ QS }` );
		await page.waitForFunction( () => window.__app && window.__app.revealed && window.__app.engine.frame > 60, null, { timeout: 180000 } );
		if ( v.setup ) await v.setup( page );
		if ( process.env.EVAL ) await page.evaluate( process.env.EVAL );
		await page.evaluate( ( [ systems, move ] ) => {

			const app = window.__app, T = window.__t = { on: false, frames: 0, sys: {}, frame: [], iv: [] };
			const timeIt = ( obj, m, label ) => {

				if ( ! obj || typeof obj[ m ] !== 'function' ) return;
				const f = obj[ m ];
				const acc = T.sys[ label ] = { ms: 0, n: 0 };
				obj[ m ] = function ( ...a ) { if ( ! T.on ) return f.apply( this, a ); const t0 = performance.now(); try { return f.apply( this, a ); } finally { acc.ms += performance.now() - t0; acc.n ++; } };

			};
			for ( const [ path, m ] of systems ) timeIt( path ? app[ path ] : app, m, path ? `${ path }.${ m }` : m );
			const mv = move ? new Function( `return (${ move })` )() : null;
			const fr = app._frame;
			app._frame = function ( dt ) {

				if ( mv ) mv();
				if ( ! T.on ) return fr.call( this, dt );
				const t0 = performance.now(); try { return fr.call( this, dt ); } finally { T.frame.push( performance.now() - t0 ); T.frames ++; }

			};
			let last = performance.now();
			const tick = ( t ) => { if ( T.on ) T.iv.push( t - last ); last = t; requestAnimationFrame( tick ); };
			requestAnimationFrame( tick );

		}, [ SYSTEMS, v.move ? v.move.toString() : null ] );
		if ( v.key ) await page.keyboard.down( v.key );
		await page.waitForTimeout( SETTLE );
		if ( process.env.PROFILE ) { await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 200 } ); await cdp.send( 'Profiler.start' ); }
		const traceEv = [];
		if ( process.env.TRACE ) {

			cdp.on( 'Tracing.dataCollected', ( e ) => { for ( const x of e.value ) traceEv.push( x ); } );
			await cdp.send( 'Tracing.start', { traceConfig: { recordMode: 'recordContinuously', includedCategories: [ 'toplevel', 'gpu', 'viz', '__metadata', 'disabled-by-default-devtools.timeline' ] }, transferMode: 'ReportEvents' } );

		}
		if ( process.env.ALLOC ) { await cdp.send( 'HeapProfiler.enable' ); await cdp.send( 'HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } ); }
		const m0 = Object.fromEntries( ( await cdp.send( 'Performance.getMetrics' ) ).metrics.map( ( x ) => [ x.name, x.value ] ) );
		await page.evaluate( () => { window.__t.on = true; window.__up.on = true; if ( window.__gpuPerf ) window.__gpuPerf.reset(); } );
		await page.waitForTimeout( MEASURE );
		const r = await page.evaluate( () => { const T = window.__t; T.on = false; window.__up.on = false; return { T, up: window.__up, appGpuMs: window.__app.gpuMs, gpu: window.__gpuPerf ? window.__gpuPerf.report() : null }; } );
		if ( process.env.REPORT ) console.log( `[${ name } report] ` + JSON.stringify( await page.evaluate( process.env.REPORT ) ) );
		const m1 = Object.fromEntries( ( await cdp.send( 'Performance.getMetrics' ) ).metrics.map( ( x ) => [ x.name, x.value ] ) );
		let threads = null;
		if ( process.env.TRACE ) {

			const done = new Promise( ( ok ) => cdp.once( 'Tracing.tracingComplete', ok ) );
			await cdp.send( 'Tracing.end' ); await done;
			// busy time per thread: the union of top-level ( 'toplevel' category, depth 0 ) complete events
			const names = new Map(), pnames = new Map(), busy = new Map();
			for ( const e of traceEv ) {

				if ( e.ph === 'M' && e.name === 'thread_name' ) names.set( `${ e.pid }:${ e.tid }`, e.args.name );
				if ( e.ph === 'M' && e.name === 'process_name' ) pnames.set( e.pid, e.args.name );

			}
			const spans = new Map();
			for ( const e of traceEv ) if ( e.ph === 'X' && e.cat && e.cat.includes( 'toplevel' ) && e.dur ) { const k = `${ e.pid }:${ e.tid }`; ( spans.get( k ) || spans.set( k, [] ).get( k ) ).push( [ e.ts, e.ts + e.dur ] ); }
			for ( const [ k, sp ] of spans ) {

				sp.sort( ( a, b ) => a[ 0 ] - b[ 0 ] ); let tot = 0, end = - Infinity;
				for ( const [ a, b ] of sp ) { if ( b <= end ) continue; tot += b - Math.max( a, end ); end = b; }
				busy.set( k, tot / 1000 );

			}
			threads = [ ...busy ].map( ( [ k, ms ] ) => ( { thread: `${ pnames.get( + k.split( ':' )[ 0 ] ) || '?' }/${ names.get( k ) || k }`, msPerFrame: + ( ms / Math.max( 1, r.T.frames ) ).toFixed( 2 ) } ) ).filter( ( t ) => t.msPerFrame >= 0.1 ).sort( ( a, b ) => b.msPerFrame - a.msPerFrame );

		}
		let alloc = null, allocTotal = null;
		if ( process.env.ALLOC ) {

			const { profile } = await cdp.send( 'HeapProfiler.stopSampling' );
			const self = new Map();
			const walk = ( n ) => { const cf = n.callFrame, k = `${ cf.functionName || '(anon)' } ${ cf.url.split( '/' ).slice( - 2 ).join( '/' ).replace( /\?.*/, '' ) }:${ cf.lineNumber + 1 }`; self.set( k, ( self.get( k ) || 0 ) + n.selfSize ); for ( const c of n.children ) walk( c ); };
			walk( profile.head );
			const total = [ ...self.values() ].reduce( ( a, b ) => a + b, 0 );
			allocTotal = + ( total / 1024 / Math.max( 1, r.T.frames ) ).toFixed( 1 );
			alloc = [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 25 ).map( ( [ fn, b ] ) => ( { fn, KBperFrame: + ( b / 1024 / Math.max( 1, r.T.frames ) ).toFixed( 2 ) } ) );

		}
		let top = null;
		if ( process.env.PROFILE ) {

			const { profile } = await cdp.send( 'Profiler.stop' );
			const self = new Map(), dts = profile.timeDeltas, byId = new Map( profile.nodes.map( ( n ) => [ n.id, n ] ) );
			for ( let i = 0; i < profile.samples.length; i ++ ) {

				const n = byId.get( profile.samples[ i ] ), cf = n.callFrame;
				const k = `${ cf.functionName || '(anon)' } ${ cf.url.split( '/' ).slice( - 2 ).join( '/' ).replace( /\?.*/, '' ) }:${ cf.lineNumber + 1 }`;
				self.set( k, ( self.get( k ) || 0 ) + ( dts[ i ] || 0 ) / 1000 );

			}
			top = [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 25 ).map( ( [ k, ms ] ) => ( { fn: k, msPerFrame: + ( ms / Math.max( 1, r.T.frames ) ).toFixed( 3 ) } ) );

		}
		if ( process.env.SHOTS ) await page.screenshot( { path: `${ process.env.SHOTS }/${ name }.png` } );
		if ( v.key ) await page.keyboard.up( v.key );
		const T = r.T, n = Math.max( 1, T.frames ), secs = MEASURE / 1000;
		const sys = Object.entries( T.sys ).filter( ( [ , a ] ) => a.n ).map( ( [ k, a ] ) => [ k, + ( a.ms / n ).toFixed( 3 ) ] ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] );
		const up = Object.keys( r.up.calls ).map( ( k ) => ( { kind: k, perS: + ( r.up.calls[ k ] / secs ).toFixed( 1 ), KBperS: + ( r.up.bytes[ k ] / secs / 1024 ).toFixed( 1 ) } ) ).sort( ( a, b ) => b.KBperS - a.KBperS );
		const med = pct( T.iv, 0.5 ), p95 = pct( T.iv, 0.95 );
		const res = {
			view: name, frames: T.frames, appGpuMs: r.appGpuMs === undefined ? null : + r.appGpuMs.toFixed( 2 ), fpsMedian: + ( 1000 / med ).toFixed( 1 ), intervalMedian: + med.toFixed( 2 ), intervalP95: + p95.toFixed( 2 ),
			frameCpuMedian: + pct( T.frame, 0.5 ).toFixed( 2 ), frameCpuP95: + pct( T.frame, 0.95 ).toFixed( 2 ),
			scriptMsPerFrame: + ( ( m1.ScriptDuration - m0.ScriptDuration ) * 1000 / n ).toFixed( 2 ), taskMsPerFrame: + ( ( m1.TaskDuration - m0.TaskDuration ) * 1000 / n ).toFixed( 2 ),
			layoutMsPerFrame: + ( ( ( m1.LayoutDuration - m0.LayoutDuration ) + ( m1.RecalcStyleDuration - m0.RecalcStyleDuration ) ) * 1000 / n ).toFixed( 2 ),
			heapMB: + ( m1.JSHeapUsedSize / 1048576 ).toFixed( 1 ), heapDeltaMB: + ( ( m1.JSHeapUsedSize - m0.JSHeapUsedSize ) / 1048576 ).toFixed( 1 ),
			systems: sys, uploads: up, gpu: r.gpu, threads, allocTotal, alloc, top,
		};
		results.push( res );
		console.log( `\n== ${ name }: ${ res.fpsMedian } fps ( interval median ${ res.intervalMedian } p95 ${ res.intervalP95 } ms ), _frame CPU median ${ res.frameCpuMedian } p95 ${ res.frameCpuP95 } ms, script ${ res.scriptMsPerFrame } task ${ res.taskMsPerFrame } layout ${ res.layoutMsPerFrame } ms/frame, app gpu ${ res.appGpuMs } ms, heap ${ res.heapMB } MB ( ${ res.heapDeltaMB >= 0 ? '+' : '' }${ res.heapDeltaMB } )` );
		console.log( '  cpu ms/frame: ' + sys.filter( ( [ , ms ] ) => ms >= 0.05 ).map( ( [ k, ms ] ) => `${ k } ${ ms }` ).join( ', ' ) );
		console.log( '  uploads/s: ' + up.slice( 0, 10 ).map( ( u ) => `${ u.kind } ${ u.perS }/s ${ u.KBperS } KB/s` ).join( ', ' ) );
		if ( r.gpu && r.gpu.quiet ) console.log( `  gpu quiet ms ( cheapest 30% of frames ): total ${ r.gpu.quiet.totalMs } | ` + Object.entries( r.gpu.quiet.passes ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 12 ).map( ( [ k, v ] ) => `${ k } ${ v }` ).join( ', ' ) );
		if ( r.gpu ) console.log( `  gpu ms: total ${ r.gpu.totalMs && r.gpu.totalMs.median } | ` + ( r.gpu.passes || [] ).slice( 0, 12 ).map( ( p ) => `${ p.label } ${ p.median.toFixed ? p.median.toFixed( 2 ) : p.median }` ).join( ', ' ) );
		if ( threads ) console.log( '  thread busy ms/frame: ' + threads.slice( 0, 8 ).map( ( t ) => `${ t.thread } ${ t.msPerFrame }` ).join( ', ' ) );
		if ( alloc ) console.log( `  alloc KB/frame ( total ${ allocTotal } ): ` + alloc.slice( 0, 15 ).map( ( t ) => `${ t.fn } ${ t.KBperFrame }` ).join( '\n    ' ) );
		if ( top ) console.log( '  top self ms/frame: ' + top.slice( 0, 15 ).map( ( t ) => `${ t.fn } ${ t.msPerFrame }` ).join( '\n    ' ) );
		await page.close();

	}

} finally {

	await browser.close();
	await server.close();

}

if ( process.env.OUT ) await writeFile( process.env.OUT, JSON.stringify( results, null, 1 ) );
