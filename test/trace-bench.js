// Trace kernel timing for shading work ( node test/run.mjs trace-bench ): the real sky and world, 1280 x 720, many frames.
// The GPU is often shared, so the 10th percentile of 300 frames is the figure to compare; the median is printed too.
// A / B: test/trace-bench.html?a=<dir>&b=<dir> loads Trace.js from two directories ( copies of src/render/Trace.js and
// bodies.wgsl.js with their '../' imports made '/src/', e.g. under test/.shots/ ) and alternates their frames, so
// whatever else uses the GPU slows both alike. The pixels must be identical, or with &tol=1 ( for a change exact in its logic
// that the shader compiler may round differently ) within rounding: see time().
// Views: the home default view ( as the trace suite ), and a hero view far out: the first gas planet made a radius 50
// ringed giant at r about 1500 beside a radius 14 portal home, lit by one far light, the camera 80 M from the giant.
import { GPU } from '../src/engine/gpu/GPU.js';
import { Texture } from '../src/engine/gpu/Texture.js';
import { readTexture } from '../src/engine/gpu/Readback.js';
import { setFrameCamera } from '../src/engine/render/Frame.js';
import { PerspectiveCamera } from '../src/engine/scene/Camera.js';
import { setSpin } from '../src/physics/kerr.js';
import { Blackbody } from '../src/render/Blackbody.js';
import { Starfield } from '../src/render/Starfield.js';
import { World } from '../src/world/World.js';
import { indexGraph } from '../src/data/galaxy.js';

const checks = [];
const W = 1280, H = 720, N = 300;

function point( pos, look ) {

	const cam = new PerspectiveCamera( 60, W / H, 0.05, 5000 );
	cam.position.set( ...pos );
	cam.lookAt( ...look );
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
	setFrameCamera( cam, W, H );

}

function f16( h ) {

	const e = ( h >> 10 ) & 31, m = h & 1023, s = h >> 15 ? - 1 : 1;
	return e === 0 ? s * m * 2 ** - 24 : e === 31 ? ( m ? NaN : s * Infinity ) : s * ( 1 + m / 1024 ) * 2 ** ( e - 15 );

}

async function time( rigs, name ) {

	const times = rigs.map( () => [] );
	for ( let i = 0; i < N + 10; i ++ ) {

		for ( let r = 0; r < rigs.length; r ++ ) {

			const t0 = performance.now();
			GPU.beginFrame();
			rigs[ r ].world.update( 1 / 60, 123.4 + i * 0.01 );
			rigs[ r ].trace.render( W, H );
			GPU.submit();
			await GPU.queue.onSubmittedWorkDone();
			if ( i >= 10 ) times[ r ].push( performance.now() - t0 );

		}

	}

	if ( rigs.length === 2 ) {

		// the same frame from both: the difference must be zero for a change meant to be exact
		const px = [];
		for ( const rig of rigs ) {

			GPU.beginFrame();
			rig.world.update( 1 / 60, 123.4 );
			rig.trace.render( W, H );
			GPU.submit();
			px.push( await readTexture( rig.trace.color ) );

		}
		const a = new Uint16Array( px[ 0 ].data ), b = new Uint16Array( px[ 1 ].data );
		let diff = 0, maxd = 0;
		for ( let k = 0; k < a.length; k ++ ) if ( a[ k ] !== b[ k ] ) { diff ++; maxd = Math.max( maxd, Math.abs( f16( a[ k ] ) - f16( b[ k ] ) ) ); }
		if ( new URLSearchParams( location.search ).get( 'stats' ) ) {

			const m = [ 0, 0, 0 ], mx = [ 0, 0, 0 ];
			for ( let k = 0; k < b.length; k += 4 ) for ( let c = 0; c < 3; c ++ ) { const v = f16( b[ k + c ] ); m[ c ] += v; mx[ c ] = Math.max( mx[ c ], v ); }
			checks.push( { name: `stats ${ name }`, pass: true, detail: `mean steps ${ ( m[ 0 ] / ( b.length / 4 ) ).toFixed( 1 ) } body steps ${ ( m[ 1 ] / ( b.length / 4 ) ).toFixed( 1 ) } candidates ${ ( m[ 2 ] / ( b.length / 4 ) ).toFixed( 1 ) } max ${ mx.join( ' ' ) }` } );

		}
		if ( new URLSearchParams( location.search ).get( 'tol' ) ) {

			// ?tol=1, for a change exact in its logic whose arithmetic the shader compiler may round differently: at most 1e-4
			// apart, under 0.01 % of the channels, and in an 8 bit picture ( clamped, gamma 2.2 ) at most one level off in at
			// most 16 pixels
			let px8 = 0, lv8 = 0;
			const q = ( h ) => Math.round( 255 * Math.min( Math.max( f16( h ), 0 ), 1 ) ** ( 1 / 2.2 ) );
			for ( let k = 0; k < a.length; k += 4 ) {

				let d = 0;
				for ( let c = 0; c < 3; c ++ ) d = Math.max( d, Math.abs( q( a[ k + c ] ) - q( b[ k + c ] ) ) );
				if ( d > 0 ) px8 ++;
				lv8 = Math.max( lv8, d );

			}
			const pass = maxd <= 1e-4 && diff < a.length * 1e-4 && lv8 <= 1 && px8 <= 16;
			checks.push( { name: `pixels within rounding ${ name }`, pass, detail: `${ diff } of ${ a.length } channels differ, max ${ maxd.toExponential( 2 ) }; 8 bit: ${ px8 } pixels differ, by up to ${ lv8 } levels` } );

		} else checks.push( { name: `pixels identical ${ name }`, pass: diff === 0, detail: `${ diff } of ${ a.length } channels differ, max ${ maxd.toExponential( 2 ) }` } );

	}

	rigs.forEach( ( rig, r ) => {

		const t = times[ r ].sort( ( a, b ) => a - b );
		checks.push( { name: `frame time ${ name }${ rig.label }`, pass: true, detail: `p10 ${ t[ N / 10 | 0 ].toFixed( 2 ) } ms, median ${ t[ N >> 1 ].toFixed( 2 ) } ms over ${ N } frames` } );

	} );

}

try {

	await GPU.init( { canvas: document.createElement( 'canvas' ) } );
	const blackbody = new Blackbody();
	const snap = await ( await fetch( '/data/home.json' ) ).json();
	const repos = snap.repos.map( ( r ) => ( { ...r, kind: r.fork ? 'fork' : 'planet' } ) );
	const galaxy = indexGraph( await ( await fetch( '/data/graph.json' ) ).json() );
	const starfield = new Starfield( { seed: 1, size: 1024, base: '/sky/' } );
	await starfield.bake();
	const mk = ( label, extra ) => new Texture( { label, width: W, height: H, ...extra } );
	const q = new URLSearchParams( location.search );
	const dirs = q.get( 'a' ) ? [ [ ' ( a )', q.get( 'a' ) ], [ ' ( b )', q.get( 'b' ) ] ] : [ [ '', '/src/render/' ] ];
	const rigs = [];
	for ( const [ label, dir ] of dirs ) {

		const { Trace } = await import( /* @vite-ignore */ dir + 'Trace.js' );
		const trace = new Trace( { starfield, blackbody, color: mk( 'c', { format: 'rgba16float', usage: [ 'sample', 'storage', 'copySrc' ] } ), velocity: mk( 'v', { format: 'rgba16float', usage: [ 'sample', 'storage' ] } ), depth: mk( 'd', { format: 'depth32float', usage: [ 'sample', 'render', 'copySrc' ] } ) } );
		const world = new World( { trace, starfield, home: { account: snap.account, repos }, galaxy } );
		rigs.push( { label, trace, world } );

	}
	await GPU.pipelinesReady();
	setSpin( 0.94 );

	point( [ 0, 6, 38 ], [ 0, 0, 0 ] );
	await time( rigs, 'home view' );

	const gp = [ 1250, 520, 260 ], hp = [ 1180, 490, 300 ];
	for ( const { trace, world } of rigs ) {

		const g = world.bodies.find( ( b ) => b.kind === 'planet' && b.params.archetype === 'gas' ) || world.bodies.find( ( b ) => b.kind === 'planet' );
		const h = world.bodies.find( ( b ) => b.kind === 'wormhole' );
		g.radius = 50; g.reach = 130; g.surface = 1; g.params.flags = 809; g.params.hue = 0.11;
		h.radius = 14; h.reach = 14; h.params.hue = 0.08; h.params.flags = 8192;
		const place = world._place.bind( world );
		world._place = ( t ) => { place( t ); g.position.set( ...gp ); h.position.set( ...hp ); };
		const lu = world._updateLights.bind( world );
		world._updateLights = ( t ) => {

			lu( t );
			const k = ( 4300 ** 2 ) / 400;
			for ( let i = 0; i < 16; i ++ ) {

				world._lightPos.set( [ - 3000, 900, - 500, 1 ], i * 4 );
				for ( let c = 0; c < 3; c ++ ) world._lightCol[ i * 4 + c ] *= k;

			}
			trace.params.set( 'lightPos', world._lightPos ); trace.params.set( 'lightCol', world._lightCol );

		};

	}
	point( [ gp[ 0 ] - 30, gp[ 1 ] + 25, gp[ 2 ] + 78 ], [ gp[ 0 ] - 25, gp[ 1 ] + 6, gp[ 2 ] ] );
	await time( rigs, 'hero giant close-up' );
	window.__result = { checks };

} catch ( e ) {

	console.error( e && e.stack || String( e ) );
	window.__result = { checks, error: String( e && e.stack || e ) };

}
