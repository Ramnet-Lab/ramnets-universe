// The survey station in node ( node test/survey-unit.mjs ): its holo layout and clearances ( src/cockpit/stations/SurveyScreen.js
// config ), the scan pad's keys and the panes' buttons ( none overlap, all inside their canvas, every one acts ), every real key
// ( survey/model.js KEYMAP ), and every action against a mocked app and a mocked fetch: nothing here touches the network. The
// canvases are a recording stub, so every pane also paints once with and without a target. Exit code 1 on a failure.

// a 2d context that takes every call; measureText from the font's size
const fakeCtx = () => {

	const st = { font: '10px x' };
	return new Proxy( st, {
		get( t, k ) {

			if ( k in t ) return t[ k ];
			if ( k === 'measureText' ) return ( s ) => ( { width: String( s ).length * ( parseFloat( /(\d+(\.\d+)?)px/.exec( t.font )?.[ 1 ] ) || 10 ) * 0.6 } );
			if ( k === 'createRadialGradient' || k === 'createLinearGradient' ) return () => ( { addColorStop() {} } );
			if ( k === 'fillText' ) return ( s ) => { if ( globalThis.__texts ) globalThis.__texts.push( String( s ) ); };
			return () => {};

		},
		set( t, k, v ) { t[ k ] = v; return true; },
	} );

};
globalThis.OffscreenCanvas = class { constructor( w, h ) { this.width = w; this.height = h; } getContext() { return fakeCtx(); } };

const { config, SurveyStation, SurveyScreen } = await import( '../src/cockpit/stations/SurveyScreen.js' );
const { KEYMAP, FILTERS, scanState, toLocal } = await import( '../src/cockpit/stations/survey/model.js' );
const RD = await import( '../src/science/RepoData.js' );

let fails = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ pass ? '' : '  ' + detail }` ); if ( ! pass ) fails ++; };
const DEG = Math.PI / 180;

// ---- layout: the contract's geometry ( stations framework: seated eye 1.66 over the floor, desk front 0.54 ahead, desk top 0.68 below
// the eye, glass top 0.57..1.05 ahead, bulkhead 1.44 ahead, the bay +-1.3 m )
{

	const bad = [];
	const geo = config.panes.map( ( p ) => {

		const h = p.w * p.canvas[ 1 ] / p.canvas[ 0 ], half = Math.atan( p.w / 2 / p.dist ) / DEG;
		const cx = p.dist * Math.cos( p.elev * DEG ) * Math.sin( p.yaw * DEG ), cz = p.dist * Math.cos( p.elev * DEG ) * Math.cos( p.yaw * DEG ), cy = p.dist * Math.sin( p.elev * DEG );
		const ex = Math.abs( cx ) + p.w / 2 * Math.cos( p.yaw * DEG ), far = cz + p.w / 2 * Math.abs( Math.sin( p.yaw * DEG ) );
		const bottom = cy - h / 2 * Math.cos( p.elev * DEG );
		return { p, h, half, ex, far, bottom };

	} );
	for ( const g of geo ) {

		if ( g.ex > 1.3 ) bad.push( `${ g.p.id } out of the bay ${ g.ex.toFixed( 2 ) }` );
		if ( g.far > 1.44 - 0.05 ) bad.push( `${ g.p.id } past the bulkhead ${ g.far.toFixed( 2 ) }` );
		if ( g.bottom < - 0.68 + 0.08 ) bad.push( `${ g.p.id } bottom ${ ( g.bottom + 0.68 ).toFixed( 2 ) } over the desk` );

	}
	check( 'layout: three panes inside the bay, short of the bulkhead, 8 cm or more over the desk top', config.panes.length === 3 && ! bad.length, bad.join( '; ' ) );
	const main = geo.find( ( g ) => g.p.yaw === 0 ), wings = geo.filter( ( g ) => g.p.yaw !== 0 );
	check( 'layout: the wings clear the centre pane as seen from the seat', wings.length === 2 && wings.every( ( g ) => Math.abs( g.p.yaw ) - g.half > main.half + 0.5 ), wings.map( ( g ) => ( Math.abs( g.p.yaw ) - g.half - main.half ).toFixed( 1 ) ).join( ',' ) );
	check( 'layout: the wings mirror each other and sit within the head turn ( 70 degrees )', wings[ 0 ].p.yaw === - wings[ 1 ].p.yaw && wings.every( ( g ) => Math.abs( g.p.yaw ) <= 70 ) );
	// readable from the seat: the smallest lettering ( 12 layout px ) at least 0.11 degrees tall, about a 6 px glyph on a 1080 p view
	const minDeg = Math.min( ...geo.map( ( g ) => Math.atan( 12 * g.p.w / g.p.canvas[ 0 ] / g.p.dist ) / DEG ) );
	check( 'layout: the smallest lettering reads from the seat', minDeg > 0.11, minDeg.toFixed( 3 ) + ' deg' );
	const pd = config.pad.w * config.pad.canvas[ 1 ] / config.pad.canvas[ 0 ];
	check( 'layout: the pad lies on the glass top, within reach', config.pad.reach - pd / 2 >= 0.57 && config.pad.reach + pd / 2 <= 1.05 && Math.abs( config.pad.x ) + config.pad.w / 2 <= 1.3, `${ ( config.pad.reach - pd / 2 ).toFixed( 2 ) }..${ ( config.pad.reach + pd / 2 ).toFixed( 2 ) }` );

}

// ---- a mocked app: a star system of six worlds, a fork and a throat, a ship, anomalies, course calls
RD._resetForTests();
const fetched = [];
RD.setFetch( async ( url ) => { fetched.push( url ); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ( url.includes( '/languages' ) ? { JavaScript: 900, WGSL: 100 } : [ { tag_name: 'v1.0', published_at: '2026-01-01' } ] ), text: async () => '{"dependencies":{"three":"1"}}' }; } );
const V = ( x, y, z ) => ( { x, y, z, distanceTo( o ) { return Math.hypot( x - o.x, y - o.y, z - o.z ); } } );
const bodies = [];
for ( let i = 0; i < 6; i ++ ) bodies.push( { index: i, kind: 'planet', name: 'w' + i, radius: 1, position: V( 20 + i * 15, i % 2 ? 2 : - 1, 5 * i ), params: { orbitRadius: 20 + i * 15 }, repo: { full_name: 'Ramnet-Lab/w' + i, name: 'w' + i, owner: 'Ramnet-Lab', language: 'JavaScript', stars: i * 3, description: 'world ' + i } } );
bodies.push( { index: 6, kind: 'fork', name: 'f0', radius: 1, position: V( - 40, 0, 10 ), params: { orbitRadius: 41 }, repo: { full_name: 'Ramnet-Lab/f0', name: 'f0', owner: 'Ramnet-Lab', fork: true } } );
bodies.push( { index: 7, kind: 'wormhole', name: 'octo', radius: 2, position: V( 0, 8, - 70 ), params: { orbitRadius: 70 } } );
bodies.push( { index: 8, kind: 'moon', name: 'm', position: V( 1, 0, 1 ) } );
const calls = [];
const app = {
	world: { login: 'Ramnet-Lab', center: { kind: 'star' }, bodies, isPrologue: false },
	ship: { position: V( 10, 0, 0 ), quaternion: { x: 0, y: 0, z: 0, w: 1 } },
	selected: - 1, course: null, courseSystem: null,
	_bodyName: ( b ) => b.name,
	selectByName( n ) { this.selected = n ? bodies.findIndex( ( b ) => b.name === n ) : - 1; calls.push( 'select ' + n ); },
	setCourse( n ) { this.course = n; calls.push( 'course ' + n ); },
	setCourseSystem( l ) { this.courseSystem = l; calls.push( 'system ' + l ); },
	anomalies: {
		list: () => [ { kind: 'wormhole', login: 'octo', name: 'octo', size: 0.5, planets: 9, distanceM: 70, index: 7 }, { kind: 'hole', login: 'Ramnet-Lab', name: 'Ramnet-Lab', here: true, home: true, planets: 6, size: 1 }, { kind: 'hole', login: 'torvalds', name: 'torvalds', here: false, planets: 30, size: 0.8 } ],
		target( n ) { calls.push( 'target ' + n ); }, canJump: () => true,
	},
};
const deck = { app };
const st = new SurveyStation( deck );
const m = st.model;

// ---- model
{

	m.refresh();
	check( 'model: contacts are the worlds, forks and throats, nearest first', m.list.length === 8 && m.list.every( ( e, i ) => i === 0 || e.dist >= m.list[ i - 1 ].dist ) && ! m.list.some( ( e ) => e.b.kind === 'moon' ), m.list.map( ( e ) => e.name ).join( ',' ) );
	check( 'model: a throat has no scan, a world starts at GRAPH', scanState( m.list.find( ( e ) => e.cls === 'throat' ).info )[ 0 ] === - 1 && scanState( m.list.find( ( e ) => e.cls === 'world' ).info )[ 1 ] === 'GRAPH' );
	const q = { x: 0, y: Math.sin( Math.PI / 4 ), z: 0, w: Math.cos( Math.PI / 4 ) }; // the ship turned 90 degrees left: its nose along -x
	const l = toLocal( [ - 1, 0, 0 ], q );
	check( 'model: toLocal takes a world direction into the ship frame', Math.abs( l[ 2 ] + 1 ) < 1e-9 && Math.abs( l[ 0 ] ) < 1e-9, l.map( ( v ) => v.toFixed( 3 ) ).join( ',' ) );

}

// ---- every real key does what its pad key does
{

	const seen = {};
	const press = ( code, mods = {} ) => st.key( { code, key: code, ...mods } );
	check( 'keys: an unmapped key and a modified key are left alone', ! press( 'KeyQ' ) && ! press( 'ArrowDown', { ctrlKey: true } ) && ! press( 'Escape' ) );
	app.selected = - 1;
	press( 'ArrowDown' ); seen.next = app.selected === m.list[ 0 ].b.index;
	press( 'ArrowDown' ); seen.next2 = app.selected === m.list[ 1 ].b.index;
	press( 'ArrowUp' ); seen.prev = app.selected === m.list[ 0 ].b.index;
	press( 'ArrowUp' ); seen.wrap = app.selected === m.list[ m.list.length - 1 ].b.index;
	press( 'Digit2' ); seen.f2 = m.filter === 'world' && m.contacts().every( ( e ) => e.cls === 'world' );
	press( 'Digit3' ); seen.f3 = m.filter === 'fork' && m.contacts().length === 1;
	press( 'Digit4' ); seen.f4 = m.filter === 'throat' && m.contacts().length === 1;
	press( 'Digit1' ); seen.f1 = m.filter === 'all' && m.contacts().length === 8;
	press( 'ArrowDown' ); // onto the nearest world
	const before = fetched.length;
	press( 'Space' ); seen.scan = /SCAN · /.test( m.log[ 0 ].text );
	press( 'KeyS' ); seen.sweep = /SWEEP/.test( m.log[ 0 ].text );
	press( 'Enter' ); seen.plot = app.course === m.selected().name;
	press( 'Backspace' ); seen.clear = app.course === null;
	press( 'Equal' ); press( 'Equal' ); seen.zin = m.zoom === 2;
	press( 'Minus' ); seen.zout = m.zoom === 1;
	press( 'Digit0' ); seen.zauto = m.zoom === 0;
	press( 'BracketRight' ); seen.anext = m.acursor === 1;
	press( 'BracketLeft' ); seen.aprev = m.acursor === 0;
	press( 'KeyT' ); seen.atarget = calls.includes( 'target octo' );
	press( 'BracketRight' ); press( 'BracketRight' ); press( 'KeyT' ); seen.ahole = app.courseSystem === 'torvalds';
	press( 'BracketLeft' ); press( 'KeyT' ); seen.here = /in this system/.test( m.log[ 0 ].text );
	m.page = 0; press( 'PageDown' ); seen.pgdn = m.page === 0; // eight contacts fit one page
	press( 'PageUp' ); seen.pgup = m.page === 0;
	const failed = Object.entries( seen ).filter( ( [ , v ] ) => ! v ).map( ( [ k ] ) => k );
	check( `keys: every real key works ( ${ Object.keys( KEYMAP ).length } keys )`, ! failed.length, failed.join( ',' ) );
	await new Promise( ( r ) => setTimeout( r, 50 ) );
	check( 'keys: SCAN and SWEEP queue detail through RepoData, one request at a time', fetched.length > before, fetched.length + ' fetches' );

}

// ---- the pad: every key inside its canvas, none overlapping, every one acts
{

	const pad = st.screens.pad, [ W, H ] = config.pad.canvas;
	const out = pad.keys.filter( ( k ) => k.x < 10 || k.y < 8 || k.x + k.w > W - 10 || k.y + k.h > H - 8 );
	const over = [];
	for ( let i = 0; i < pad.keys.length; i ++ ) for ( let j = i + 1; j < pad.keys.length; j ++ ) {

		const a = pad.keys[ i ], b = pad.keys[ j ];
		if ( a.x < b.x + b.w + 4 && b.x < a.x + a.w + 4 && a.y < b.y + b.h + 4 && b.y < a.y + a.h + 4 ) over.push( a.id + '/' + b.id );

	}
	check( 'pad: every key inside the projection, none overlapping', ! out.length && ! over.length, out.map( ( k ) => k.id ).concat( over ).join( ',' ) );
	check( 'pad: every pad key has its real key, every real key a pad key', pad.keys.every( ( k ) => KEYMAP[ k.code ] === k.id ) && Object.values( KEYMAP ).every( ( id ) => pad.keys.some( ( k ) => k.id === id ) ) );
	const dead = [];
	for ( const k of pad.keys ) {

		const cx = ( k.round ? k.cx : k.x + k.w / 2 ) / W, cy = ( k.round ? k.cy : k.y + k.h / 2 ) / H;
		const a = pad.hit( cx, cy );
		if ( ! a || a.key !== k.id || ! a.op ) dead.push( k.id );

	}
	check( 'pad: a tap on every key works it', ! dead.length, dead.join( ',' ) );
	check( 'pad: a tap between keys answers without acting ( never zooms )', ( ( a ) => a && a.survey && ! a.op )( pad.hit( 0.005, 0.5 ) ) );
	pad.light( 'Space' );
	check( 'pad: a real key lights its pad key', pad.lit.has( 'scan' ) );

}

// ---- the panes: buttons inside and apart, each acts; rows pick; every pane paints with and without a target
{

	const bad = [];
	for ( const id of [ 'scan', 'target', 'anomalies' ] ) {

		const s = st.screens[ id ];
		for ( const b of s.buttons ) if ( b.x < 8 || b.y < 60 || b.x + b.w > s.width - 8 || b.y + b.h > s.height - 8 ) bad.push( id + ':' + b.id + ' out' );
		for ( let i = 0; i < s.buttons.length; i ++ ) for ( let j = i + 1; j < s.buttons.length; j ++ ) {

			const a = s.buttons[ i ], b = s.buttons[ j ];
			if ( a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h ) bad.push( id + ':' + a.id + '/' + b.id );

		}

	}
	check( 'panes: buttons inside their pane, none overlapping', ! bad.length, bad.join( ',' ) );

	st.setActive( true, true );
	app.selected = - 1; m.refresh();
	const paintAll = () => { for ( const s of Object.values( st.screens ) ) { s.dirty = true; s.draw(); if ( s.error ) throw new Error( s.error ); } };
	let err = '';
	try { paintAll(); app.selected = 0; m.refresh(); paintAll(); app.selected = 7; m.refresh(); paintAll(); app.world.center.kind = 'hole'; paintAll(); app.world.center.kind = 'star'; } catch ( e ) { err = e.stack; }
	check( 'panes: all four paint with no target, a world, a throat, round a hole', ! err, err );

	const sp = st.screens.scan;
	m.setFilter( 'all' ); m.zoomAuto(); m.page = 0;
	app.selected = 0; m.refresh(); sp.dirty = true; sp.draw();
	const row = sp.rows.find( ( r ) => r.id === 'b:3' ), dot = sp.rows.find( ( r ) => r.id === 'p:5' );
	const a1 = row && sp.hit( ( row.x + row.w / 2 ) / sp.width, ( row.y + row.h / 2 ) / sp.height );
	const a2 = dot && sp.hit( ( dot.x + dot.w / 2 ) / sp.width, ( dot.y + dot.h / 2 ) / sp.height );
	check( 'scan pane: a contact row and a body on the plot select it', a1 && a1.op === 'select' && a1.name === 'w3' && a2 && a2.name === 'w5' && app.selected === 5, JSON.stringify( [ a1, a2 ] ) );
	const dead = [];
	for ( const id of [ 'scan', 'target', 'anomalies' ] ) {

		const s = st.screens[ id ];
		app.selected = 0; m.acursor = 2; m.refresh(); s.dirty = true; s.draw();
		for ( const b of s.buttons ) { if ( b.disabled ) continue; const a = s.hit( ( b.x + b.w / 2 ) / s.width, ( b.y + b.h / 2 ) / s.height ); if ( ! a || ! a.op ) dead.push( id + ':' + b.id ); }

	}
	check( 'panes: every enabled button acts', ! dead.length, dead.join( ',' ) );
	const ap = st.screens.anomalies;
	ap.dirty = true; ap.draw();
	const ar = ap.rows.find( ( r ) => r.id === 'a:0' );
	const a3 = ar && ap.hit( ( ar.x + 40 ) / ap.width, ( ar.y + 20 ) / ap.height );
	check( 'anomaly pane: a row targets it', a3 && a3.op === 'target' && a3.name === 'octo' );
	check( 'panes: a click on empty field answers null ( the cockpit zooms )', st.screens.target.hit( 0.5, 0.02 ) === null );

}

// ---- repaint only when active, and only on change ( the plot's sweep turns only while seated )
{

	for ( let i = 0; i < 100 && fetched.length && m.list.some( ( e ) => { const s = scanState( e.info )[ 0 ]; return s === 1 || s === 2; } ); i ++ ) { await new Promise( ( r ) => setTimeout( r, 20 ) ); m.refresh(); }
	const tick = ( st, dt ) => { st.update( dt ); for ( const s of Object.values( st.screens ) ) s.update( dt ); }; // as the cockpit runs them
	app.cockpit = { walking: true, station: 'pilot' }; // on foot near the station
	const fresh = new SurveyStation( { app } );
	for ( const s of Object.values( fresh.screens ) ) { s.dirty = true; s.draw(); }
	for ( let i = 0; i < 30; i ++ ) tick( fresh, 0.1 );
	const idle = Object.values( fresh.screens ).filter( ( s ) => s.dirty ).length;
	fresh.setActive( true );
	for ( const s of Object.values( fresh.screens ) ) { s.dirty = false; }
	for ( let i = 0; i < 4; i ++ ) tick( fresh, 0.3 );
	for ( const s of Object.values( fresh.screens ) ) { s.dirty = false; }
	let paints = 0;
	for ( let i = 0; i < 30; i ++ ) { tick( fresh, 0.1 ); for ( const s of Object.values( fresh.screens ) ) if ( s.dirty ) { paints ++; s.dirty = false; } }
	app.cockpit = { walking: false, station: 'crew:survey' }; // seated: the station reads it from the cockpit
	let seatedIdle = 0, seated = 0;
	for ( let i = 0; i < 30; i ++ ) { tick( fresh, 0.1 ); if ( fresh.screens.scan.dirty ) { seatedIdle ++; fresh.screens.scan.dirty = false; } }
	fresh.model.busy = () => true; // scans running: the sweep turns
	for ( let i = 0; i < 30; i ++ ) { tick( fresh, 0.1 ); if ( fresh.screens.scan.dirty ) { seated ++; fresh.screens.scan.dirty = false; } }
	delete fresh.model.busy;
	check( 'repaint: nothing while inactive or unchanged ( near or seated ), the plot\'s sweep at its rate only while seated and scanning', idle === 0 && paints === 0 && seatedIdle <= 1 && seated >= 12 && seated <= 31, `idle ${ idle }, near ${ paints }, seated idle ${ seatedIdle }, seated scanning ${ seated } / 3 s` );

}

// ---- the older single screen shares the model
{

	const ss = new SurveyScreen( deck );
	check( 'legacy screen: shares the station model', ss.model === m );
	ss.dirty = true; ss.draw();
	const row = ss.rows.find( ( r ) => r.id === 'b:2' );
	const a = row && ss.pick( row );
	check( 'legacy screen: a row selects its world', a && a.op === 'select' && app.selected === 2 );

}

// ---- the account's live record ( data.account, read through the relay on entering the system ): the scan pane shows its repositories,
// stars, forks, followers, following, languages and last push, and the panes repaint when it lands
{

	const Data = await import( '../src/cockpit/stations/data.js' );
	const { GH_RELAY } = await import( '../src/data/gh.js' );
	Data._resetForTests();
	const reads = [];
	Data.setFetch( async ( url ) => {

		reads.push( url );
		const ok = ( body ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => body } );
		const path = url.startsWith( GH_RELAY ) ? url.slice( GH_RELAY.length ) : '';
		if ( path === 'users/Ramnet-Lab' ) return ok( { login: 'Ramnet-Lab', followers: 1234, following: 56, public_repos: 63 } );
		if ( path.startsWith( 'users/Ramnet-Lab/repos?' ) ) return ok( Array.from( { length: 63 }, ( _, i ) => ( { name: 'r' + i, full_name: 'Ramnet-Lab/r' + i, owner: { login: 'Ramnet-Lab' }, stargazers_count: i, forks_count: 1, language: i % 3 ? 'Python' : 'C', pushed_at: new Date( Date.now() - ( i + 1 ) * 864e5 ).toISOString(), created_at: '2020-01-01T00:00:00Z' } ) ) );
		return { ok: false, status: 404, headers: { get: () => null }, json: async () => ( {} ) };

	} );
	const sp = st.screens.scan, paint = () => { globalThis.__texts = []; sp.dirty = true; sp.draw(); const t = globalThis.__texts; globalThis.__texts = null; return t.join( ' | ' ); };
	m.refresh();
	const before = m.rev, t0 = paint();
	check( 'account: before the record lands the scan pane says it is reading it', /ACCOUNT RECORD · reading/.test( t0 ), t0.slice( 0, 300 ) );
	Data.account( 'Ramnet-Lab' );
	for ( let i = 0; i < 100 && Data.account( 'Ramnet-Lab', { peek: true } ).status !== 'ok'; i ++ ) await new Promise( ( r ) => setTimeout( r, 5 ) );
	m.refresh();
	check( 'account: the record lands through the relay ( profile, repositories, starred ) and the panes are told to repaint', reads.length === 3 && reads.every( ( u ) => u.startsWith( GH_RELAY ) ) && m.rev > before, reads.join( ' ' ) );
	const t1 = paint();
	check( 'account: the scan pane shows repositories, stars, forks, followers, following, last push and languages', /63 REPOS · ★ 1953 · 63 FORKS · 1234 FOLLOWERS · 56 FOLLOWING/.test( t1 ) && /last push 24h ago/.test( t1 ) && /Python 42 · C 21/.test( t1 ), t1.slice( 0, 400 ) );

}

console.log( fails ? `${ fails } FAILED` : 'all passed' );
process.exit( fails ? 1 : 0 );
