// Tracer tests, run in headless Chrome by test/run.mjs (node test/run.mjs trace). The Trace kernel is
// built exactly as the app builds it; only the sky is swapped for stubs with a known value (white,
// black, or white on one hemisphere) so captured, escaped and lit pixels can be told apart.
import { GPU } from '../src/engine/gpu/GPU.js';
import { ShaderModule } from '../src/engine/gpu/Shader.js';
import { Texture } from '../src/engine/gpu/Texture.js';
import { readTexture } from '../src/engine/gpu/Readback.js';
import { setFrameCamera } from '../src/engine/render/Frame.js';
import { PerspectiveCamera } from '../src/engine/scene/Camera.js';
import { fromHalfFloat } from '../src/engine/math/DataUtils.js';
import { setSpin, kerrParams } from '../src/physics/kerr.js';
import { Blackbody, blackbodyRGB } from '../src/render/Blackbody.js';
import { Trace } from '../src/render/Trace.js';
import { Starfield } from '../src/render/Starfield.js';
import { World } from '../src/world/World.js';
import { indexGraph } from '../src/data/galaxy.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const fmt = ( v, d = 5 ) => Number( v ).toPrecision( d );

const stubSky = ( name, body ) => ( { module: new ShaderModule( { name, code: `fn starsSample( dir: vec3f, lod: f32 ) -> vec3f { ${ body } }` } ) } );
const WHITE = stubSky( 'sky white', 'return vec3f( 1.0 );' );
const BLACK = stubSky( 'sky black', 'return vec3f( 0.0 );' );
const FRONT = stubSky( 'sky front', 'return vec3f( select( 0.0, 1.0, dir.x > 0.0 ) );' );

// one tracer with its own textures at a fixed size
function makeRig( sky, W, H, blackbody ) {

	const color = new Texture( { label: 'test color', width: W, height: H, format: 'rgba16float', usage: [ 'sample', 'storage', 'copySrc' ] } );
	const velocity = new Texture( { label: 'test velocity', width: W, height: H, format: 'rgba16float', usage: [ 'sample', 'storage' ] } );
	const depth = new Texture( { label: 'test depth', width: W, height: H, format: 'depth32float', usage: [ 'sample', 'render', 'copySrc' ] } );
	return { trace: new Trace( { starfield: sky, blackbody, color, velocity, depth } ), color, W, H };

}

function point( rig, pos, look, fov ) {

	const cam = new PerspectiveCamera( fov, rig.W / rig.H, 0.05, 5000 );
	cam.position.set( ...pos );
	cam.lookAt( ...look );
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
	setFrameCamera( cam, rig.W, rig.H );

}

// one frame; returns the rgba float32 pixels of the color target
async function shoot( rig, pos, look, fov, before = () => {} ) {

	point( rig, pos, look, fov );
	GPU.beginFrame();
	before();
	rig.trace.render( rig.W, rig.H );
	GPU.submit();
	const { data } = await readTexture( rig.color );
	const u = new Uint16Array( data );
	const out = new Float32Array( u.length );
	for ( let i = 0; i < u.length; i ++ ) out[ i ] = fromHalfFloat( u[ i ] );
	return out;

}

const lum = ( px, i ) => 0.2126 * px[ i * 4 ] + 0.7152 * px[ i * 4 + 1 ] + 0.0722 * px[ i * 4 + 2 ];
const nonFinite = ( px ) => px.reduce( ( n, v ) => n + ( Number.isFinite( v ) ? 0 : 1 ), 0 );

// black run through the centre of row y: [ first, last ] captured pixel
function blackRun( px, W, y ) {

	const dark = ( x ) => lum( px, y * W + x ) < 1e-3;
	let a = W >> 1, b = W >> 1;
	while ( a > 0 && dark( a - 1 ) ) a --;
	while ( b < W - 1 && dark( b + 1 ) ) b ++;
	return [ a, b ];

}

// Bardeen critical equatorial impact parameters (see physics.js): the shadow edge of an equatorial observer
function bardeen( a ) {

	const xi = ( r ) => - ( r ** 3 - 3 * r * r + a * a * r + a * a ) / ( a * ( r - 1 ) );
	return [ xi( 2 * ( 1 + Math.cos( 2 / 3 * Math.acos( - a ) ) ) ), xi( 2 * ( 1 + Math.cos( 2 / 3 * Math.acos( a ) ) ) ) ];

}

async function checkShadow( blackbody ) {

	const W = 1280, H = 720, FOV = 1.0;
	const rig = makeRig( WHITE, W, H, blackbody );
	rig.trace.params.set( 'diskBrightness', 0 );
	rig.trace.params.set( 'maxSteps', 1500 );
	// b per screen pixel: the camera is 1000 M out, so b = 1000 tan( angle )
	const bPix = 1000 * 2 * Math.tan( FOV * Math.PI / 360 ) / H;
	// the centre of the pixel grid sits between rows H/2 - 1 and H/2: average the two runs
	const run = async ( a ) => {

		setSpin( a );
		const px = await shoot( rig, [ 1000, 0, 0 ], [ 0, 0, 0 ], FOV );
		const r0 = blackRun( px, W, H / 2 - 1 ), r1 = blackRun( px, W, H / 2 );
		return { left: ( W / 2 - ( r0[ 0 ] + r1[ 0 ] ) / 2 ) * bPix, right: ( ( r0[ 1 ] + r1[ 1 ] ) / 2 + 1 - W / 2 ) * bPix, nan: nonFinite( px ) };

	};

	const s0 = await run( 0 );
	const target = 3 * Math.sqrt( 3 );
	const err0 = Math.max( Math.abs( s0.left - target ), Math.abs( s0.right - target ) ) / target;
	check( 'shadow a = 0', err0 < 0.01 && s0.nan === 0, `b = ${ fmt( s0.left ) } / ${ fmt( s0.right ) } vs 3 sqrt 3 = ${ fmt( target ) } (err ${ ( 100 * err0 ).toFixed( 2 ) } %, ${ fmt( bPix, 3 ) } b per pixel)` );

	const a = 0.94;
	const [ pro, retro ] = bardeen( a );
	const s1 = await run( a );
	const ep = Math.abs( s1.left - pro ) / pro, er = Math.abs( s1.right + retro ) / Math.abs( retro );
	check( 'shadow a = 0.94 shifted to the prograde side', ep < 0.02 && er < 0.02 && s1.nan === 0, `prograde (left) edge ${ fmt( s1.left ) } vs ${ fmt( pro ) } (err ${ ( 100 * ep ).toFixed( 2 ) } %), retrograde (right) edge ${ fmt( s1.right ) } vs ${ fmt( - retro ) } (err ${ ( 100 * er ).toFixed( 2 ) } %), centre offset ${ fmt( ( s1.right - s1.left ) / 2, 4 ) } b` );

}

async function checkDisk( blackbody ) {

	const W = 1280, H = 720;
	const rig = makeRig( BLACK, W, H, blackbody );
	setSpin( 0.94 );
	kerrParams.set( 'timeM', 0 );
	const px = await shoot( rig, [ 45, 1.5, 0 ], [ 0, 0, 0 ], 40 );
	const sum = { l: [ 0, 0, 0 ], r: [ 0, 0, 0 ] };
	let max = 0, at = [ 0, 0 ];
	for ( let y = 0; y < H; y ++ ) for ( let x = 0; x < W; x ++ ) {

		const i = y * W + x, s = sum[ x < W / 2 ? 'l' : 'r' ];
		for ( let c = 0; c < 3; c ++ ) s[ c ] += px[ i * 4 + c ];
		const m = Math.max( px[ i * 4 ], px[ i * 4 + 1 ], px[ i * 4 + 2 ] );
		if ( m > max ) { max = m; at = [ x, y ]; }

	}

	const L = ( s ) => 0.2126 * s[ 0 ] + 0.7152 * s[ 1 ] + 0.0722 * s[ 2 ];
	const ratio = L( sum.l ) / L( sum.r );
	const br = ( s ) => s[ 2 ] / s[ 0 ];
	check( 'disk Doppler asymmetry', ratio > 3 && br( sum.l ) > br( sum.r ), `approaching (left) / receding (right) luminance ${ fmt( ratio, 4 ) } (> 3), b/r ${ fmt( br( sum.l ), 4 ) } vs ${ fmt( br( sum.r ), 4 ) } (left bluer)` );
	check( 'disk peak brightness', max > 25 && max < 100, `brightest channel ${ fmt( max, 4 ) } linear at ${ at } (target 30 to 80 before exposure)` );
	check( 'no NaN, edge-on disk', nonFinite( px ) === 0, `${ nonFinite( px ) } non-finite values` );

}

// observer boost: sky white on the static front hemisphere, observer moving along +x at beta = 0.5, 4000 M out facing away (so gravity bends the rays by well under a pixel)
async function checkAberration( blackbody ) {

	const W = 1280, H = 720, beta = 0.5;
	const rig = makeRig( FRONT, W, H, blackbody );
	rig.trace.params.set( 'diskBrightness', 0 );
	rig.trace.params.set( 'obsBeta', [ beta, 0, 0 ] );
	setSpin( 0.94 );
	const px = await shoot( rig, [ 4000, 0, 0 ], [ 8000, 0, 0 ], 120 );
	const y = H / 2;
	let lit = 0;
	for ( let x = 0; x < W; x ++ ) if ( lum( px, y * W + x ) > 1e-3 ) lit ++;
	// the static front hemisphere is the cone cos th_o > beta around the heading: 60 degrees, tan = tan( fov / 2 ) = H / 2 pixels
	const expectLit = 2 * Math.tan( Math.acos( beta ) ) / ( 2 * Math.tan( 60 * Math.PI / 180 ) ) * H;
	// Doppler at the centre: D = sqrt( ( 1 + beta ) / ( 1 - beta ) ), camera factor 1 / sqrt( 1 - 2 / r ), intensity gD^4, tinted
	const gD = Math.sqrt( ( 1 + beta ) / ( 1 - beta ) ) / Math.sqrt( 1 - 2 / 4000 );
	const c = blackbodyRGB( 6500 * gD ), n = blackbodyRGB( 6500 );
	const ci = ( y * W + W / 2 ) * 4;
	const exp = c.map( ( v, k ) => v / n[ k ] * gD ** 4 );
	const err = Math.max( ...exp.map( ( v, k ) => Math.abs( px[ ci + k ] / v - 1 ) ) );
	check( 'observer aberration crowds the sky ahead', Math.abs( lit - expectLit ) < 4, `lit width on the centre row ${ lit } px vs ${ fmt( expectLit, 4 ) } (static front hemisphere squeezed into 60 degrees)` );
	check( 'observer Doppler', err < 0.04, `centre pixel ${ [ 0, 1, 2 ].map( ( k ) => fmt( px[ ci + k ], 4 ) ).join( ' ' ) } vs ${ exp.map( ( v ) => fmt( v, 4 ) ).join( ' ' ) } (max rel err ${ ( 100 * err ).toFixed( 2 ) } %)` );

}

async function loadWorldData() {

	const snap = await ( await fetch( '/data/home.json' ) ).json();
	const repos = snap.repos.map( ( r ) => ( { ...r, kind: r.fork ? 'fork' : 'planet' } ) );
	const galaxy = indexGraph( await ( await fetch( '/data/graph.json' ) ).json() );
	return { home: { account: snap.account, repos }, galaxy };

}

async function checkWorld( blackbody ) {

	const { home, galaxy } = await loadWorldData();
	const starfield = new Starfield( { seed: 1, size: 1024, base: '/sky/' } );
	await starfield.bake();
	const W = 1280, H = 720;
	const rig = makeRig( starfield, W, H, blackbody );
	const world = new World( { trace: rig.trace, starfield, home, galaxy } );
	await GPU.pipelinesReady();

	const planets = world.bodies.filter( ( b ) => b.kind === 'planet' ).length;
	const forks = world.bodies.filter( ( b ) => b.kind === 'fork' ).length;
	const worms = world.bodies.filter( ( b ) => b.kind === 'wormhole' ).length;
	check( 'world bodies', planets === 15 && forks === 15 && worms > 0, `${ planets } planets, ${ forks } forks, ${ worms } wormholes, ${ world.bodies.length } bodies` );

	// default view: no NaN, brightest disk pixel, frame time
	setSpin( 0.94 );
	const frame = () => {

		world.update( 1 / 60, 123.4 );

	};

	const px = await shoot( rig, [ 0, 6, 38 ], [ 0, 0, 0 ], 60, frame );
	let max = 0;
	for ( let i = 0; i < px.length; i += 4 ) max = Math.max( max, px[ i ], px[ i + 1 ], px[ i + 2 ] );
	check( 'no NaN, default view', nonFinite( px ) === 0, `${ nonFinite( px ) } non-finite values, brightest ${ fmt( max, 4 ) } linear` );

	const N = 30;
	point( rig, [ 0, 6, 38 ], [ 0, 0, 0 ], 60 );
	await GPU.queue.onSubmittedWorkDone();
	const times = [];
	for ( let i = 0; i < N; i ++ ) {

		const t0 = performance.now();
		GPU.beginFrame();
		world.update( 1 / 60, 123.4 + i );
		rig.trace.render( W, H );
		GPU.submit();
		await GPU.queue.onSubmittedWorkDone();
		times.push( performance.now() - t0 );

	}

	times.sort( ( a, b ) => a - b );
	check( 'frame time 1280 x 720', true, `median ${ times[ N >> 1 ].toFixed( 2 ) } ms, min ${ times[ 0 ].toFixed( 2 ) }, max ${ times[ N - 1 ].toFixed( 2 ) } over ${ N } frames (trace only, ${ world.bodies.length } bodies)` );

	// picking: stand 8 units out from a planet and from a wormhole, look at it, read the id under the centre pixel
	const small = makeRig( starfield, 640, 360, blackbody );
	const world2 = new World( { trace: small.trace, starfield, home, galaxy } );
	small.trace.setCursor( 320, 180 );
	const results = [];
	for ( const index of [ 3, world2.bodies.findIndex( ( b ) => b.kind === 'wormhole' ) ] ) {

		world2.update( 0, 50 );
		const b = world2.bodies[ index ];
		const out = b.position.clone().normalize();
		const cam = b.position.clone().addScaledVector( out, 9 ).toArray();
		const waiting = small.trace.pick();
		await shoot( small, cam, b.position.toArray(), 50, () => world2.update( 0, 50 ) );
		results.push( { index, got: await waiting, kind: b.kind } );

	}

	// rings: the broad phase bound covers the ring's outer radius, and a ray through the ring ( off the sphere ) picks its planet
	{

		const ri = world2.bodies.findIndex( ( b ) => b.params.ring );
		world2.update( 0, 50 );
		const rb = world2.bodies[ ri ];
		const hi = small.trace.params.get( 'bodyRMax' );
		check( 'ring bounds in the broad phase', ri >= 0 && hi >= rb.position.length() + rb.params.reach, `bodyRMax ${ fmt( hi, 5 ) } vs ${ fmt( rb.position.length() + rb.params.reach, 5 ) }` );
		const cam = rb.position.clone().add( { x: 0, y: 7, z: 0.6 } ).toArray();
		const pxPerUnit = 180 / ( 7 * Math.tan( 25 * Math.PI / 180 ) );
		let got = null;

		for ( let k = 0; k < 24 && got !== ri; k ++ ) {

			const rr = rb.radius * ( 1.5 + 1.0 * ( k % 8 ) / 8 ) * pxPerUnit, a = k < 12 ? 0 : Math.PI;
			small.trace.setCursor( Math.round( 320 + rr * Math.cos( a ) ), Math.round( 180 + rr * Math.sin( a ) * 0.0 ) );
			const waiting = small.trace.pick();
			await shoot( small, cam, rb.position.toArray(), 50, () => world2.update( 0, 50 ) );
			got = await waiting;

		}

		check( 'ring picks its planet', got === ri, `ring planet ${ ri } -> ${ got }` );

	}

	check( 'picking', results.every( ( r ) => r.got === r.index ), results.map( ( r ) => `${ r.kind } ${ r.index } -> ${ r.got }` ).join( ', ' ) );

}

// A star system ( World centre 'star' ): the star kernel. The star fills the centre of the view, no NaN anywhere, the planets are
// lit from the star, a bigger following gives a bigger disc, more deployments a brighter one, and the frame costs no more than
// the hole's. The home system keeps its hole.
async function checkStar( blackbody ) {

	const { home, galaxy } = await loadWorldData();
	const starfield = new Starfield( { seed: 1, size: 1024, base: '/sky/' } );
	await starfield.bake();
	const W = 640, H = 360;
	const rig = makeRig( starfield, W, H, blackbody );
	const world = new World( { trace: rig.trace, starfield, home, galaxy } );
	check( 'home keeps its hole', world.center.kind === 'hole' && rig.trace.params.get( 'starMode' ) === 0, world.center.kind );
	const stars = [ ...galaxy.accounts.values() ].filter( ( a ) => a.login !== 'Ramnet-Lab' && galaxy.system( a.login ) && galaxy.system( a.login ).planets.length >= 3 );
	stars.sort( ( a, b ) => ( b.fw || 0 ) - ( a.fw || 0 ) );
	const big = stars.find( ( a ) => { world.setSystem( a.login ); return world.center.kind === 'star'; } );
	const small = [ ...stars ].reverse().find( ( a ) => { world.setSystem( a.login ); return world.center.kind === 'star'; } );
	const view = async ( login, dp ) => {

		galaxy.accounts.get( login ).dp = dp;
		world.setSystem( login );
		await GPU.pipelinesReady();
		const px = await shoot( rig, [ 0, 6, 38 ], [ 0, 0, 0 ], 60, () => world.update( 1 / 60, 50 ) );
		// the star's disc: bright pixels on the centre row
		const y = Math.round( H / 2 - ( 6 / 38 ) * 0 );
		let run = 0, peak = 0;
		for ( let x = 0; x < W; x ++ ) { const l = lum( px, y * W + x ); if ( l > 3 ) run ++; peak = Math.max( peak, l ); }
		return { px, run, peak, R: world.center.radius, lum: world.center.lum };

	};

	const A = await view( big.login, 40 );
	const B = await view( small.login, 0 );
	check( 'star system renders', nonFinite( A.px ) === 0 && nonFinite( B.px ) === 0 && rig.trace.params.get( 'starMode' ) === 1, `${ big.login } R ${ fmt( A.R, 3 ) } lum ${ fmt( A.lum, 3 ) }, ${ small.login } R ${ fmt( B.R, 3 ) } lum ${ fmt( B.lum, 3 ) }` );
	check( 'more followers, bigger star; more deployments, brighter', A.run > B.run && A.peak > B.peak, `disc width ${ A.run } vs ${ B.run } px, peak ${ fmt( A.peak, 4 ) } vs ${ fmt( B.peak, 4 ) } linear` );

	// a planet seen from beside it, the star behind the camera: its sunlit face is lit
	world.setSystem( big.login );
	world.update( 1 / 60, 50 );
	const pl = world.bodies.find( ( b ) => b.kind === 'planet' );
	const toStar = pl.position.clone().negate().normalize();
	const cam = pl.position.clone().addScaledVector( toStar, 6 * pl.radius );
	const pp = await shoot( rig, cam.toArray(), pl.position.toArray(), 40, () => world.update( 0, 50 ) );
	check( 'planet lit by the star', lum( pp, ( H >> 1 ) * W + ( W >> 1 ) ) > 0.02 && nonFinite( pp ) === 0, `centre ${ fmt( lum( pp, ( H >> 1 ) * W + ( W >> 1 ) ), 4 ) } linear` );

	// cost: the star kernel against the hole's, same size and view
	const time = async ( login ) => {

		world.setSystem( login );
		await GPU.pipelinesReady();
		point( rig, [ 0, 6, 38 ], [ 0, 0, 0 ], 60 );
		const t = [];
		for ( let i = 0; i < 20; i ++ ) {

			const t0 = performance.now();
			GPU.beginFrame();
			world.update( 1 / 60, 60 + i );
			rig.trace.render( W, H );
			GPU.submit();
			await GPU.queue.onSubmittedWorkDone();
			t.push( performance.now() - t0 );

		}

		t.sort( ( a, b ) => a - b );
		return t[ 10 ];

	};

	const tHole = await time( 'Ramnet-Lab' ), tStar = await time( big.login );
	check( 'star frame no slower than the hole', tStar <= tHole * 1.1 + 0.5, `star ${ tStar.toFixed( 2 ) } ms, hole ${ tHole.toFixed( 2 ) } ms ( ${ W } x ${ H } )` );
	world.setSystem( 'Ramnet-Lab' );

}

try {

	await GPU.init( { canvas: document.createElement( 'canvas' ) } );
	const blackbody = new Blackbody();
	await checkShadow( blackbody );
	await checkDisk( blackbody );
	await checkAberration( blackbody );
	await checkWorld( blackbody );
	await checkStar( blackbody );
	window.__result = { checks };

} catch ( e ) {

	console.error( e && e.stack || String( e ) );
	window.__result = { checks, error: String( e && e.stack || e ) };

}
