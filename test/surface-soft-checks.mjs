// In-page checks for the soft and console surface modules, run on the stand-alone harness ( test/surface-harness-soft.mjs ).
// Used by test/surface-soft.html ( node test/run.mjs surface-soft ) and by test/surface-soft.js ( checks plus review shots ).

export const SOFT = 'soft:0,soft:4,soft:5,soft:6';
export const CONSOLE = 'console:0,console:1,console:2,console:4,console:5,console:6';
export const SCENES = {
	soft_wall: { wall: 'soft:8', objs: SOFT, dist: 1.6, t: 0.3 },
	soft_near: { wall: 'soft:8', objs: SOFT, dist: 0.5, target: '-0.31,0.05,0.52', t: 0.15 },
	soft_lounge: { wall: 'soft:8', objs: SOFT, dist: 0.35, target: '-0.93,0.12,0.45', pitch: 25, t: 0.1, light: '-0.6,0.7,0.9' },
	soft_pilot: { wall: 'soft:8', objs: SOFT, dist: 0.35, target: '-0.31,0.12,0.45', pitch: 25, t: 0.1, light: '-0.2,0.7,0.9' },
	soft_graze: { wall: 'soft:8', objs: SOFT, dist: 1.1, yaw: 70, t: 0.45 },
	quilt_near: { wall: 'soft:8', objs: '', dist: 0.5, target: '0,0,0', t: 0.2, light: '0.5,0.4,0.6' },
	quilt_graze: { wall: 'soft:8', objs: '', dist: 1.0, yaw: 78, target: '0,0,0', light: '-0.2,0.6,0.3' },
	quilt_far: { wall: 'soft:8', objs: '', dist: 4.0, target: '0,0,0', t: 0.2, light: '0.5,0.4,1.2', power: 4 },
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
	const far = { quilt_far: SCENES.quilt_far, soft_far: { wall: 'soft:8', objs: SOFT, dist: 7.0, t: 0.3, power: 6 }, console_far: { ...SCENES.console_row, dist: 7.0, power: 6 } };
	for ( const [ name, q ] of Object.entries( far ) ) {

		const W = 480, H = 300;
		const a = await h.pixels( q, W, H );
		const b = await h.pixels( { ...q, jitter: q.dist * Math.tan( 25 * Math.PI / 180 ) * 2 / H / 3 }, W, H );
		let d = 0, n = 0;
		for ( let i = 0; i < a.length; i += 4 ) { d += Math.abs( ( a[ i ] - b[ i ] ) * 0.3 + ( a[ i + 1 ] - b[ i + 1 ] ) * 0.59 + ( a[ i + 2 ] - b[ i + 2 ] ) * 0.11 ); n ++; }
		check( `${ name }: stable under a 1/3 pixel shift`, d / n < 1.2, `mean |dL| ${ ( d / n ).toFixed( 3 ) } of 255` );

	}

	check( 'no GPU validation errors', h.errors.length === 0, h.errors.slice( 0, 3 ).join( ' | ' ) );
	return checks;

}
