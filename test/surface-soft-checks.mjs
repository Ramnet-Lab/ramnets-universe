// In-page checks for the soft and console surface modules, run on the stand-alone harness ( test/surface-harness-soft.mjs ).
// Used by test/surface-soft.html ( node test/run.mjs surface-soft ) and by test/surface-soft.js ( checks plus review shots ).
import { RUG, visitUpholstery } from '../src/ship/interior/soft.js';
import { seatingBevel } from '../src/ship/interior/seating.js';
import { QUARTERS_FIXTURES as fixtures } from './surface-harness-soft.mjs';

export const SOFT = 'soft:0,soft:4,soft:5,soft:6';
export const CONSOLE = 'console:0,console:1,console:2,console:4,console:5,console:6';
const swatch = { wall: 'soft:8', dist: 0.30, target: '0.065,0.105,0.50', pitch: 26, yaw: 8, light: '-0.28,0.59,0.85' };
const rugZ = RUG.hz + 0.18;
const rug = { wall: 'soft:8', objs: 'soft:10', target: `0,-0.175,${ rugZ }`, radius: 0.002, pitch: 67,
	dist: 2.45, light: `-0.55,1.9,${ rugZ + 0.7 }`, power: 5 };
const roomView = { wall: 'soft:8', room: 8, zone: 4, light: '-0.68,1.3,0.94', power: 3.0 };
const top = ( fixture, dist ) => ( { ...roomView, fixture, target: `0,${ fixtures[ fixture ].h[ 1 ] },0`, dist, pitch: 68, yaw: 16 } );
const front = ( fixture, dist ) => ( { ...roomView, fixture, target: `${ -fixtures[ fixture ].h[ 0 ] },0,0`, dist, yaw: -90, pitch: 0 } );
export const SCENES = {
	soft_wall: { wall: 'soft:8', objs: SOFT, dist: 1.6, t: 0.3 },
	soft_near: { wall: 'soft:8', objs: SOFT, dist: 0.5, target: '-0.31,0.05,0.52', t: 0.15 },
	soft_lounge: { wall: 'soft:8', objs: SOFT, dist: 0.35, target: '-0.93,0.12,0.45', pitch: 25, t: 0.1, light: '-0.6,0.7,0.9' },
	soft_pilot: { wall: 'soft:8', objs: SOFT, dist: 0.35, target: '-0.31,0.12,0.45', pitch: 25, t: 0.1, light: '-0.2,0.7,0.9' },
	soft_graze: { wall: 'soft:8', objs: SOFT, dist: 1.1, yaw: 70, t: 0.45 },
	quilt_near: { wall: 'soft:8', objs: '', dist: 0.5, target: '0,0,0', t: 0.2, light: '0.5,0.4,0.6' },
	quilt_graze: { wall: 'soft:8', objs: '', dist: 1.0, yaw: 78, target: '0,0,0', light: '-0.2,0.6,0.3' },
	quilt_far: { wall: 'soft:8', objs: '', dist: 4.0, target: '0,0,0', t: 0.2, light: '0.5,0.4,1.2', power: 4 },
	furniture_row: { wall: 'soft:8', objs: 'soft:1,soft:2,soft:3,soft:7,soft:9', dist: 2.25, pitch: 15, t: 0.3, power: 2.4, zone: 4 },
	blanket_near: { ...swatch, objs: 'soft:1', tilt: -0.08 },
	linen_near: { ...swatch, objs: 'soft:2', tilt: 0.12 },
	veneer_near: { ...swatch, objs: 'soft:3', radius: 0.012, zone: 4 },
	counter_near: { ...swatch, objs: 'soft:7', radius: 0.015 },
	vinyl_near: { ...swatch, objs: 'soft:9', radius: 0.034, tilt: 0.14 },
	rug_full: rug,
	rug_edge: { ...rug, target: `${ RUG.hx - 0.08 },-0.175,${ rugZ + RUG.hz - 0.10 }`, dist: 0.31, pitch: 48 },
	bean_near: { ...swatch, objs: 'soft:11', target: '0.20,0.09,1.00', yaw: 28, pitch: 15, tilt: 0.22, light: '-0.42,0.68,1.63' },
	bean_full: { objs: 'soft:11', wall: 'soft:8', target: '0,0,0.65', dist: 1.40, yaw: 26, pitch: 19, tilt: 0.22, light: '-0.5,0.9,1.64' },
	plastic_white: { ...swatch, objs: 'soft:12', radius: 0.022 },
	plastic_black: { ...swatch, objs: 'soft:13', radius: 0.022, yaw: 50, pitch: 12, light: '-0.47,0.38,1.02' },
	quarters_bunk: top( 'bunk', 1.60 ),
	quarters_cuff: top( 'cuff', 0.60 ),
	quarters_pillow: top( 'pillow', 0.74 ),
	quarters_mattress: fixtures.mattress.h[ 2 ] > fixtures.mattress.h[ 0 ] ? front( 'mattress', 0.72 )
		: { ...roomView, fixture: 'mattress', target: `0,0,${ fixtures.mattress.h[ 2 ] }`, dist: 0.72 },
	quarters_media_top: top( 'media', 1.25 ),
	quarters_media_front: { ...front( 'media', 1.28 ), light: '-1.4,0.8,0.6' },
	quarters_rug: { ...top( 'rug', 2.6 ), power: 4.6 },
	quarters_bean: { ...roomView, fixture: 'bean', target: '0,0,0', dist: 1.45, yaw: 27, pitch: 22 },
	quarters_white: { ...roomView, fixture: 'white', target: '0,0,0', dist: 1.0, yaw: 12, pitch: 5 },
	veneer_unregistered: front( 'unregistered', 0.60 ),
	console_row: { wall: 'console:5', objs: CONSOLE, dist: 2.2, t: 0.3, radius: 0.02 },
	console_near: { wall: 'console:5', objs: CONSOLE, dist: 0.5, target: '-0.93,0.1,0.52', pitch: 20, t: 0.12, radius: 0.02, light: '-0.6,0.8,0.9' },
	console_trim: { wall: 'console:5', objs: CONSOLE, dist: 0.45, target: '-0.31,0.1,0.52', pitch: 20, t: 0.12, radius: 0.02, light: '-0.2,0.8,0.9' },
	console_metal: { wall: 'console:5', objs: CONSOLE, dist: 0.45, target: '1.55,0.1,0.52', pitch: 20, radius: 0.02, light: '1.2,0.8,0.9' },
};

// returns [ { name, pass, detail } ]; onCheck sees each as it lands ( a live list for a runner that times out )
export async function runChecks( h, onCheck = () => {} ) {

	const checks = [];
	const check = ( name, pass, detail = '' ) => { const c = { name, pass: !! pass, detail: String( detail ) }; checks.push( c ); onCheck( c ); };
	check( 'compiles and bakes', true, h.maps.map( ( m ) => `${ m.name } ${ m.width }^2 @ ${ m.metres } m` ).join( ', ' ) );
	const mib = h.bytes / 1048576;
	check( 'texture memory within 25 MiB for soft + console', mib <= 25, `${ mib.toFixed( 1 ) } MiB with mips, bake ${ h.bakeMs.toFixed( 0 ) } ms` );
	const softMaps = h.maps.filter( m => m.name.startsWith( 'soft_' ) );
	const softMiB = softMaps.reduce( ( total, m ) => total + m.width ** 2 * 16 / 3, 0 ) / 1048576;
	check( 'soft maps fit the furniture budget', softMiB <= ( h.half ? 6 : 24 ) && softMaps.every( m => m.width <= ( h.half ? 512 : 1024 ) ),
		`${ softMiB.toFixed( 2 ) } MiB with mips (${ h.half ? 'phone' : 'desktop' })` );
	let visited = 0;
	visitUpholstery( ctx => {
		ctx.newFixture().trim.sweep( ctx.V3( 1, 2, 3 ) ).finish();
		const tangents = ctx.uphMesh( 17 ).vertices.tangents;
		tangents.push( 1, 0, 0 );
		tangents.length = 0;
		for ( const part of ctx.newParts ) part.draw();
		if ( tangents.length === 0 ) ctx.uph( 7, { centre: ctx.CAB.floor } );
	}, variant => { visited = variant; } );
	check( 'unknown room meshes and operations leave upholstery collection intact', visited === 7 );

	for ( const m of h.maps ) {

		const diff = await h.rebakeEqual( m.name );
		check( `bake ${ m.name } deterministic`, diff === 0, `${ diff } bytes differ` );
		// the same measure as test/surface-core: rgb steps across the wrap against steps across the middle column and row
		const px = await h.mapPixels( m.name );
		const W = m.width, H = px.length / 4 / W;
		let wrap = 0, inner = 0;
		for ( let y = 0; y < H; y ++ ) for ( let c = 0; c < 3; c ++ ) { wrap += Math.abs( px[ ( y * W + W - 1 ) * 4 + c ] - px[ ( y * W ) * 4 + c ] ); inner += Math.abs( px[ ( y * W + W / 2 ) * 4 + c ] - px[ ( y * W + W / 2 - 1 ) * 4 + c ] ); }
		for ( let x = 0; x < W; x ++ ) for ( let c = 0; c < 3; c ++ ) { wrap += Math.abs( px[ ( ( H - 1 ) * W + x ) * 4 + c ] - px[ x * 4 + c ] ); inner += Math.abs( px[ ( ( H / 2 ) * W + x ) * 4 + c ] - px[ ( ( H / 2 - 1 ) * W + x ) * 4 + c ] ); }
		const n = 2 * ( W + H ) * 3;
		check( `bake ${ m.name } tiles seamlessly`, wrap <= inner * 1.5 + 32, `edge step ${ ( wrap / n ).toFixed( 2 ) } vs inner ${ ( inner / n ).toFixed( 2 ) } ( 8-bit levels )` );

	}

	for ( const [ name, s ] of Object.entries( SCENES ) ) {

		const px = await h.pixels( { ...s, view: 'nan' }, 320, 200 );
		let bad = 0;
		for ( let i = 0; i < px.length; i += 4 ) if ( px[ i ] > 128 && px[ i + 2 ] > 128 ) bad ++;
		check( `${ name }: no NaN or Inf in Surf`, bad === 0, `${ bad } px` );

	}

	// sparkle: shift the camera by a third of a pixel at 4 m and 7 m; the image must barely change
	const far = { quilt_far: SCENES.quilt_far, soft_far: { wall: 'soft:8', objs: SOFT, dist: 7.0, t: 0.3, power: 6 }, console_far: { ...SCENES.console_row, dist: 7.0, power: 6 },
		rug_graze: { ...rug, pitch: 17, yaw: 25, dist: 3.3 }, furniture_far: { ...SCENES.furniture_row, dist: 4.0 },
		bean_far: { ...SCENES.bean_full, dist: 3.4 } };
	for ( const [ name, q ] of Object.entries( far ) ) {

		const W = 480, H = 300;
		const a = await h.pixels( q, W, H );
		const b = await h.pixels( { ...q, jitter: q.dist * Math.tan( 25 * Math.PI / 180 ) * 2 / H / 3 }, W, H );
		let d = 0, n = 0;
		for ( let i = 0; i < a.length; i += 4 ) { d += Math.abs( ( a[ i ] - b[ i ] ) * 0.3 + ( a[ i + 1 ] - b[ i + 1 ] ) * 0.59 + ( a[ i + 2 ] - b[ i + 2 ] ) * 0.11 ); n ++; }
		check( `${ name }: stable under a 1/3 pixel shift`, d / n < 1.2, `mean |dL| ${ ( d / n ).toFixed( 3 ) } of 255` );

	}

	// At two pixels per repeat, move sideways by 1/3 pixel without turning the camera.
	// Compare with the same shift of the first image so ordinary motion of a resolved edge
	// is not mistaken for temporal aliasing. The central region stays on the tested face.
	const transitions = {
		'wool twill': { ...top( 'bunk', 0.93 ), pitch: 89 },
		'hem dashes': { ...top( 'bunk', 0.74 ), pitch: 89, target: `0,${ fixtures.bunk.h[ 1 ] },${ fixtures.bunk.h[ 2 ] - 0.025 }` },
		'rug picks': { ...top( 'rug', 0.40 ), pitch: 89 },
		// Roughness carries the dye variation independently of the medallions' colour boundaries.
		'rug abrash': { ...top( 'rug', 6.18 ), pitch: 89, view: 'material' },
		'mattress ticking': { ...SCENES.quarters_mattress, dist: 3.4 },
	};
	const W = 480, H = 300;
	const luma = ( px, i ) => px[ i ] * 0.3 + px[ i + 1 ] * 0.59 + px[ i + 2 ] * 0.11;
	for ( const [ name, q ] of Object.entries( transitions ) ) {
		const slide = 2 * q.dist * Math.tan( 25 * Math.PI / 180 ) / H / 3;
		const a = await h.pixels( q, W, H ), b = await h.pixels( { ...q, slide }, W, H );
		const channel = q.view === 'material' ? ( px, i ) => px[ i + 3 ] : luma;
		let error = 0, samples = 0;
		for ( let y = H / 2 - 4; y <= H / 2 + 4; y ++ ) for ( let x = W / 2 - 30; x <= W / 2 + 30; x ++ ) {
			const i = 4 * ( y * W + x );
			error += Math.abs( channel( b, i ) - ( 2 * channel( a, i ) + channel( a, i + 4 ) ) / 3 ); samples ++;
		}
		check( `${ name }: stable at its filtering transition`, error / samples < 1.2, `motion-compensated |dL| ${ ( error / samples ).toFixed( 3 ) } of 255` );
	}

	// Hold the position and baked mip fixed while changing only the analytic footprint.
	for ( const [ fixture, pitch, channel ] of [ [ 'bunk', 0.0058, 0 ], [ 'rug', 1 / 26, 3 ] ] ) {
		const scene = { ...top( fixture, 0.27 ), pitch: 88, view: 'material' };
		const [ near, limit, far ] = await Promise.all( [ 0.1, 0.5, 1.0 ].map( scale => h.pixels( { ...scene, footprint: pitch * scale }, 256, 160 ) ) );
		let visible = 0, residual = 0;
		for ( let y = 50; y < 110; y ++ ) for ( let x = 68; x < 188; x ++ ) {
			const i = 4 * ( y * 256 + x ) + channel;
			visible += Math.abs( near[ i ] - far[ i ] ); residual += Math.abs( limit[ i ] - far[ i ] );
		}
		check( `${ fixture }: analytic pattern reaches its mean at half its pitch`, visible > 500 && residual === 0, `${ visible } resolved levels, ${ residual } residual` );
	}

	// Centre samples in linear albedo and roughness identify these finishes even in a dim cabin.
	const patch = async ( q, view ) => {
		const px = await h.pixels( { ...q, view }, 80, 64 );
		const mean = [ 0, 0, 0, 0 ], min = [ 255, 255, 255, 255 ], max = [ 0, 0, 0, 0 ];
		for ( let y = 28; y < 36; y ++ ) for ( let x = 36; x < 44; x ++ ) for ( let k = 0; k < 4; k ++ ) {
			const value = px[ 4 * ( y * 80 + x ) + k ];
			mean[ k ] += value / ( 255 * 64 ); min[ k ] = Math.min( min[ k ], value ); max[ k ] = Math.max( max[ k ], value );
		}
		return { mean, range: max.map( ( value, i ) => value - min[ i ] ) };
	};
	const sample = async ( q, view = 'material' ) => ( await patch( q, view ) ).mean;
	const white = await sample( SCENES.plastic_white ), black = await sample( SCENES.plastic_black );
	check( 'white satin and black gloss have distinct albedo and roughness', white[ 0 ] > 0.62 && black[ 0 ] < 0.045 && white[ 3 ] > black[ 3 ] + 0.09 );
	const rugSample = x => sample( { ...rug, pitch: 88, dist: 0.3, fov: 8, target: `${ x },-0.175,${ rugZ }` } );
	const centre = await rugSample( 0 ), binding = await rugSample( RUG.hx - 0.007 );
	check( 'rug medallion and bound edge register to opposite ends of the hull-space radius', centre[ 1 ] - binding[ 1 ] > 0.29 );
	// The app gives upholstery boxes hull coordinates and recline, with no panel rectangle.
	// A swatch fallback cannot satisfy these checks, even if its diffuse colour looks plausible.
	const probe = scene => ( { ...scene, dist: 0.30, fov: 9 } );
	const { bunk, cuff, pillow, media } = fixtures;
	const longAxis = bunk.h[ 0 ] > bunk.h[ 2 ] ? 0 : 2;
	const alongZ = Number( longAxis === 2 );
	const pillowZ = Number( pillow.h[ 2 ] > pillow.h[ 0 ] );
	const mediaEnd = media.h[ 2 ] - seatingBevel( media );
	for ( const [ name, dye, end, z, acrossY ] of [
		[ 'quarters_bunk', 1, bunk.h[ longAxis ], alongZ, 0 ],
		[ 'quarters_cuff', 1, bunk.h[ longAxis ] - Math.abs( cuff.c[ longAxis ] - bunk.c[ longAxis ] ), alongZ, 0 ],
		[ 'quarters_pillow', 0, Math.max( pillow.h[ 0 ], pillow.h[ 2 ] ) - seatingBevel( pillow ), pillowZ, Math.abs( Math.sin( pillow.a ) ) ],
		[ 'quarters_media_top', 0, mediaEnd, 1, 0 ], [ 'quarters_media_front', 0, mediaEnd, 1, 1 ],
	] ) {
		const scene = probe( SCENES[ name ] );
		const v = await sample( scene, 'placement' );
		check( `${ name }: real box, dye, distance to end and grain axis`,
			Math.abs( v[ 0 ] - ( 0.5 + 0.5 * acrossY ) ) < 0.012 && Math.abs( 2 * v[ 1 ] - dye ) < 0.012 &&
			Math.abs( 2 * v[ 2 ] - end ) < 0.018 && Math.abs( v[ 3 ] - z ) < 0.014,
			`centre ${ fixtures[ scene.fixture ].c.map( n => n.toFixed( 3 ) ) }, end ${ ( 2 * v[ 2 ] ).toFixed( 3 ) } m` );
	}
	const rust = await sample( probe( SCENES.quarters_bunk ) ), hem = await sample( probe( SCENES.quarters_cuff ) );
	const cotton = await sample( probe( SCENES.quarters_pillow ) );
	check( 'upper bunk has rust wool, its flax end stripe continues over the cuff, and its tilted pillow is cotton',
		rust[ 0 ] > 1.7 * rust[ 1 ] && rust[ 3 ] > 0.79 && hem[ 1 ] > rust[ 1 ] + 0.10 && cotton[ 0 ] > 0.62 && cotton[ 1 ] > 0.56 );
	for ( const name of [ 'quarters_media_top', 'quarters_media_front' ] ) {
		const w = await sample( probe( SCENES[ name ] ) );
		check( `${ name }: walnut albedo and satin finish`, w[ 0 ] > w[ 1 ] * 1.25 && w[ 1 ] > w[ 2 ] * 1.20 && w[ 3 ] > 0.23 && w[ 3 ] < 0.61 );
	}
	const roomRug = probe( SCENES.quarters_rug );
	const field = await sample( roomRug ), bound = await sample( { ...roomRug, target: `${ RUG.hx - 0.007 },0.0045,0`, fov: 2 } );
	const loops = await sample( SCENES.quarters_bean );
	check( 'real rug has a flax medallion and dark binding', field[ 1 ] - bound[ 1 ] > 0.29 && field[ 3 ] > 0.75 );
	check( 'real bean bag has golden loop yarn and a soft highlight', loops[ 0 ] > 1.28 * loops[ 1 ] && loops[ 1 ] > 1.35 * loops[ 2 ] && loops[ 3 ] > 0.76 );
	const unregistered = await sample( SCENES.veneer_unregistered, 'placement' );
	const leaves = await h.pixels( { ...SCENES.veneer_unregistered, view: 'veneer' }, 320, 200 );
	let leafPixels = 0, leafError = 0;
	for ( let i = 0; i < leaves.length; i += 4 ) if ( leaves[ i + 1 ] > 128 ) { leafPixels ++; leafError += leaves[ i ]; }
	check( 'unregistered veneer matches 200 mm centred leaves far from the hull origin', unregistered[ 0 ] === 0 && leafPixels > 1000 && leafError / leafPixels < 0.5,
		`${ leafPixels } samples, mean albedo difference ${ ( leafError / leafPixels ).toFixed( 3 ) } of 255` );
	for ( const dist of [ 1, 2 ] ) {
		const panel = { ...SCENES.quarters_white, dist, fov: 20 };
		const satin = await patch( panel, 'material' ), n = await patch( panel, 'normal' );
		const flat = ( 0.5 ** ( 1 / 2.2 ) );
		check( `white console panel stays matte and smooth at ${ dist } m`, satin.mean[ 0 ] > 0.82 && satin.mean[ 3 ] > 0.44 && satin.mean[ 3 ] < 0.50 &&
			Math.abs( n.mean[ 0 ] - flat ) < 0.003 && Math.abs( n.mean[ 1 ] - flat ) < 0.003 && n.mean[ 2 ] > 0.998 &&
			Math.max( ...satin.range, ...n.range ) <= 1 );
	}
	for ( const v of [ -1, 14, 97 ] ) {
		const a = await sample( { ...swatch, objs: `soft:${ v }` } );
		check( `unknown soft variant ${ v } has the neutral fallback`, Math.abs( a[ 0 ] - 0.3 ) < 0.008 && Math.abs( a[ 3 ] - 0.5 ) < 0.008 );
	}
	const seam = await h.pixels( { ...SCENES.bean_full, view: 'projection' }, 480, 300 );
	let covered = 0, error = 0;
	for ( let i = 0; i < seam.length; i += 4 ) if ( seam[ i + 1 ] > 128 ) { covered ++; error += seam[ i ]; }
	check( 'bouclé stays continuous across projection switches on a curved sack', covered > 100 && error / covered < 1.0,
		`${ covered } samples, mean normal/colour difference ${ ( error / covered ).toFixed( 3 ) } of 255` );

	check( 'no GPU validation errors', h.errors.length === 0, h.errors.slice( 0, 3 ).join( ' | ' ) );
	return checks;

}
