// The ARCHIVE station in node ( node test/archive-station.mjs ): its projection layout ( pane overlap, desk and glass clearance ), its
// model ( catalogue search and sort, cursor, PREV / NEXT, SCAN, OPEN, the lineage views ), every key on the projected pad and the real
// keys it takes, the panes' clicks, and that the panes repaint only when what they show changed. A fake 2D canvas stands in for the
// browser's and a mocked fetch for GitHub: nothing here touches the network. Exit code 1 on a failure.

// ---- a canvas that records nothing but answers measureText ( before the screens load )
class Ctx2D {

	constructor() { this.font = '10px x'; this.calls = 0; }
	measureText( s ) { const m = /(\d+(?:\.\d+)?)px/.exec( this.font ); return { width: String( s ).length * ( m ? + m[ 1 ] : 10 ) * 0.55 }; }

}
for ( const f of [ 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'beginPath', 'moveTo', 'lineTo', 'arcTo', 'arc', 'closePath', 'fill', 'stroke', 'save', 'restore', 'clip', 'setTransform', 'drawImage' ] ) Ctx2D.prototype[ f ] = function () { this.calls ++; };
globalThis.OffscreenCanvas = class { constructor( w, h ) { this.width = w; this.height = h; this._c = new Ctx2D(); } getContext() { return this._c; } };

const { ArchiveStation, ArchiveScreen, ArchiveKeys, config, ARCHIVE_KEY_CODES } = await import( '../src/cockpit/stations/ArchiveScreen.js' );
const RepoData = await import( '../src/science/RepoData.js' );
const Data = await import( '../src/cockpit/stations/data.js' );
const { STATIONS, stationPose } = await import( '../src/cockpit/layout.js' );

let fails = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ pass ? '' : '  ' + detail }` ); if ( ! pass ) fails ++; };
const DEG = Math.PI / 180;
const tick = () => new Promise( ( r ) => setTimeout( r, 5 ) );

// ---- the projection layout: a seated eye 1.22 over the floor at a 0.70 desk, the glass 0.53 .. 1.25 ahead ( agreed with stations )
{

	const eyeOverDesk = 1.22 - 0.70;
	const span = ( p ) => { const half = Math.atan( p.w / 2 / p.dist ) / DEG; return [ p.yaw - half, p.yaw + half ]; };
	const byId = Object.fromEntries( config.panes.map( ( p ) => [ p.id, p ] ) );
	const [ s, d, l ] = [ span( byId.stacks ), span( byId.dossier ), span( byId.lineage ) ];
	check( 'layout: three panes, the dossier centred, the stacks left and the lineage right', config.panes.length === 3 && byId.dossier.yaw === 0 && byId.stacks.yaw < 0 && byId.lineage.yaw > 0 );
	check( 'layout: the wings do not overlap the dossier ( angular seam from the eye )', s[ 1 ] < d[ 0 ] && l[ 0 ] > d[ 1 ], `${ s } ${ d } ${ l }` );
	for ( const p of config.panes ) {

		const h = p.w * p.canvas[ 1 ] / p.canvas[ 0 ], cy = p.dist * Math.tan( p.elev * DEG ), bottom = eyeOverDesk + cy - h / 2;
		check( `layout: ${ p.id } clears the desk top by 0.08 m or more`, bottom >= 0.08, bottom.toFixed( 3 ) );
		check( `layout: ${ p.id } stays inboard of the glass`, p.dist * Math.cos( p.yaw * DEG ) <= 1.25 - 0.05, ( p.dist * Math.cos( p.yaw * DEG ) ).toFixed( 3 ) );
		check( `layout: ${ p.id } is as crisp as the browser's pane ( >= 870 canvas px per metre: 1536 over 1.75 m )`, p.canvas[ 0 ] / p.w >= 870, ( p.canvas[ 0 ] / p.w ).toFixed( 0 ) );

	}

	check( 'layout: the pad lies on the glass desk, within reach', config.pad.reach >= 0.55 && config.pad.reach + config.pad.w * config.pad.canvas[ 1 ] / config.pad.canvas[ 0 ] / 2 <= 1.25 - 0.05 && config.pad.reach - 0.1 >= 0.5, String( config.pad.reach ) );
	const st = STATIONS.list.find( ( s ) => s.key === 'archive' );
	const { checkConfig } = await import( '../src/cockpit/Stations.js' );
	const bad = checkConfig( st, config );
	check( 'layout: the desk framework\'s clearances hold ( checkConfig )', ! bad.length, bad.join( '; ' ) );
	check( 'layout: the archive is the position at the starboard glass', st && st.kind === 'glass' && st.deg > 0 && stationPose( st ).eye.x > 0 );

}

// ---- a mocked GitHub
const LANGS = { JavaScript: 7000, WGSL: 2000, HTML: 1000 };
const PKG = JSON.stringify( { dependencies: { vite: '^8', 'kokoro-js': '^1' }, devDependencies: { playwright: '^1' } } );
const now = Date.now();
const RELEASES = [ 0, 14, 28, 42 ].map( ( d, i ) => ( { tag_name: 'v1.' + ( 3 - i ), published_at: new Date( now - ( d + 3 ) * 864e5 ).toISOString() } ) );
const MIT = 'MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction';
const calls = [];
const fakeFetch = async ( url ) => {

	calls.push( url );
	const ok = ( body, json ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => json ? body : JSON.parse( body ), text: async () => typeof body === 'string' ? body : JSON.stringify( body ) } );
	if ( /\/languages$/.test( url ) ) return ok( LANGS, true );
	if ( /\/releases/.test( url ) ) return ok( RELEASES, true );
	if ( /package\.json$/.test( url ) ) return ok( PKG );
	if ( /LICEN[CS]E/i.test( url ) ) return ok( MIT );
	return { ok: false, status: 404, headers: { get: () => null }, json: async () => ( {} ), text: async () => '' };

};
RepoData._resetForTests(); Data._resetForTests();
RepoData.setFetch( fakeFetch ); Data.setFetch( fakeFetch );

// ---- a fake app: a system of five worlds and a moon
const repo = ( name, stars, language, daysAgo, extra = {} ) => ( { name, full: 'lab/' + name, owner: 'lab', stars, language, pushed: new Date( now - daysAgo * 864e5 ).toISOString(), topics: [], description: name + ' world', ...extra } );
const bodies = [
	{ kind: 'star' },
	{ kind: 'planet', repo: repo( 'universe', 120, 'JavaScript', 10, { topics: [ 'webgpu', 'space' ], description: 'A WebGPU universe built from GitHub' } ) },
	{ kind: 'planet', repo: repo( 'rust-forge', 40, 'Rust', 2 ) },
	{ kind: 'fork', repo: repo( 'aardvark', 5, 'Python', 400, { fork: true } ) },
	{ kind: 'planet', repo: repo( 'webgpu-notes', 60, 'TypeScript', 30, { topics: [ 'webgpu' ] } ) },
	{ kind: 'planet', repo: repo( 'zeta', 1, 'Go', 90 ) },
	{ kind: 'moon', parent: 2 },
];
bodies.forEach( ( b, i ) => { b.index = i; } );
const app = { world: { login: 'lab', isPrologue: false, bodies }, selected: - 1, selectByName( n ) { this.selected = n == null ? - 1 : bodies.findIndex( ( b ) => b.repo && b.repo.name === n ); } };
const deck = { app };
const st = new ArchiveStation( deck );
let opened = null;
st.openUrl = ( u ) => { opened = u; };

// ---- the model
{

	check( 'model: the screens are dossier, stacks, lineage and pad', [ 'dossier', 'stacks', 'lineage', 'pad' ].every( ( k ) => st.screens[ k ] && st.screens[ k ].canvas ) && st.screens.pad === st.keys );
	check( 'model: nothing selected reads the most starred world', st.current().repo.name === 'universe' );
	app.selected = 6;
	check( 'model: a moon reads as its world', st.current().repo.name === 'rust-forge' );
	app.selected = - 1;
	check( 'model: the catalogue holds the planets and forks, most starred first', st.catalogue().map( ( b ) => b.repo.name ).join( ',' ) === 'universe,webgpu-notes,rust-forge,aardvark,zeta' );
	for ( const c of 'webgpu' ) st.key( { key: c, code: 'Key' + c.toUpperCase() } );
	check( 'search: typing filters the stacks by name, topic, language or description', st.query === 'webgpu' && st.catalogue().map( ( b ) => b.repo.name ).join( ',' ) === 'universe,webgpu-notes', st.catalogue().map( ( b ) => b.repo.name ).join( ',' ) );
	st.key( { key: ' ', code: 'Space' } ); st.key( { key: 'n', code: 'KeyN' } ); st.key( { key: 'o', code: 'KeyO' } );
	check( 'search: every word must match', st.catalogue().map( ( b ) => b.repo.name ).join( ',' ) === 'webgpu-notes', st.query );
	st.key( { key: 'Backspace', code: 'Backspace' } ); st.key( { key: 'Backspace', code: 'Backspace' } ); st.key( { key: 'Backspace', code: 'Backspace' } );
	check( 'search: Backspace edits the line', st.query === 'webgpu', JSON.stringify( st.query ) );
	st.key( { key: 'ArrowDown', code: 'ArrowDown' } );
	check( 'search: ▼ moves the cursor', st.cursor === 1 );
	st.key( { key: 'ArrowDown', code: 'ArrowDown' } );
	check( 'search: the cursor stops at the last match', st.cursor === 1 );
	st.key( { key: 'Enter', code: 'Enter' } );
	check( 'search: Enter files the cursor row at the helm ( selects it )', app.selected === 4 && st.current().repo.name === 'webgpu-notes', String( app.selected ) );
	check( 'search: Esc with a search line clears it ( and is taken )', st.key( { key: 'Escape', code: 'Escape' } ) === true && st.query === '' );
	check( 'search: Esc with an empty line is not taken ( the seat stands up )', st.key( { key: 'Escape', code: 'Escape' } ) === false );
	check( 'search: Ctrl and Meta chords are not typed', st.key( { key: 'r', code: 'KeyR', ctrl: true } ) === false && st.key( { key: 'r', code: 'KeyR', meta: true } ) === false && st.query === '' );
	check( 'search: a leading space is not typed', ( st.key( { key: ' ', code: 'Space' } ), st.query === '' ) );

	// PREV / NEXT in catalogue order, wrapping
	app.selectByName( 'universe' );
	st.key( { key: 'ArrowRight', code: 'ArrowRight' } );
	check( 'keys: → ( NEXT ) files the next world', st.current().repo.name === 'webgpu-notes' );
	st.key( { key: '[', code: 'BracketLeft' } ); st.key( { key: '[', code: 'BracketLeft' } );
	check( 'keys: [ ( PREV ) steps back and wraps', st.current().repo.name === 'zeta' );
	st.key( { key: ']', code: 'BracketRight' } );
	check( 'keys: ] ( NEXT ) wraps to the first', st.current().repo.name === 'universe' );
	st.key( { key: 'Tab', code: 'Tab' } );
	check( 'keys: Tab cycles the lineage view', st.view === 'releases' );
	st.key( { key: 'Tab', code: 'Tab', shift: true } );
	check( 'keys: Shift+Tab cycles back', st.view === 'deps' );
	opened = null;
	st.key( { key: 'Enter', code: 'Enter', ctrl: true } );
	check( 'keys: Ctrl+Enter scans the world on file', calls.some( ( u ) => /lab\/universe/.test( u ) ) || RepoData.repoInfo( st.current().repo ).status !== 'graph only' );

}

// ---- the record arrives
for ( let i = 0; i < 40 && ! RepoData.repoInfo( bodies[ 1 ].repo ).fetched; i ++ ) await tick();
for ( let i = 0; i < 40 && ! Data.license( bodies[ 1 ].repo ).id; i ++ ) await tick();
{

	const info = RepoData.repoInfo( bodies[ 1 ].repo );
	check( 'record: SCAN brings languages, dependencies and releases ( mocked API )', info.fetched && info.languages[ 0 ].name === 'JavaScript' && info.libs.length === 3 && info.releases && info.releases.count === 4, JSON.stringify( { f: info.fetched, l: info.libs.length, r: info.releases } ) );
	check( 'record: the licence reads MIT', Data.license( bodies[ 1 ].repo ).id === 'MIT', JSON.stringify( Data.license( bodies[ 1 ].repo ) ) );
	check( 'record: only public endpoints, no token', calls.every( ( u ) => /^https:\/\/(browser\.ultronb\.com\/gh|raw\.githubusercontent\.com)\//.test( u ) && ! /token|access_token/.test( u ) ), calls.join( ' ' ) );
	// every view paints without fault
	st.setActive( true );
	for ( const v of [ 'deps', 'releases', 'langs' ] ) { st.view = v; st.refresh(); for ( const k in st.screens ) st.screens[ k ].draw(); }
	check( 'paint: every pane and every lineage view paints', ! st.error && Object.values( st.screens ).every( ( s ) => s.ctx.calls > 0 ) );

}

// ---- the panes repaint only when what they show changed
{

	st.setActive( true );
	for ( const k in st.panes ) st.panes[ k ].draw();
	st.tick();
	check( 'perf: an idle tick repaints no pane', Object.values( st.panes ).every( ( p ) => ! p.dirty ), Object.entries( st.panes ).filter( ( [ , p ] ) => p.dirty ).map( ( [ k ] ) => k ).join( ',' ) );
	st.key( { key: 'x', code: 'KeyX' } );
	check( 'perf: typing repaints the stacks, not the dossier', st.panes.stacks.dirty && ! st.panes.dossier.dirty );
	st.key( { key: 'Escape', code: 'Escape' } );
	for ( const k in st.panes ) st.panes[ k ].draw();
	st.setActive( false );
	const acc = st._acc;
	st.update( 5 );
	check( 'perf: an inactive station does not tick', st._acc === acc );

}

// ---- the panes' clicks: find each hit box by its action and click its centre
const clickOn = ( pane, pred ) => {

	pane.dirty = true; pane.draw();
	const h = pane.hits.find( ( x ) => x.act && pred( x.act ) );
	if ( ! h ) return null;
	return pane.hit( ( h.x + h.w / 2 ) / pane.width, ( h.y + h.h / 2 ) / pane.height );

};
{

	const { dossier, stacks, lineage } = st.panes;
	app.selectByName( 'universe' );
	let r = clickOn( dossier, ( a ) => a.op === 'next' );
	check( 'click: dossier NEXT files the next world', r && r.op === 'select' && st.current().repo.name === 'webgpu-notes', JSON.stringify( r ) );
	r = clickOn( dossier, ( a ) => a.op === 'prev' );
	check( 'click: dossier PREV files the world before', r && st.current().repo.name === 'universe' );
	r = clickOn( dossier, ( a ) => a.op === 'scan' );
	check( 'click: dossier SCAN asks for the record', r && r.op === 'scan' && r.name === 'universe' );
	r = clickOn( dossier, ( a ) => a.op === 'open' );
	check( 'click: dossier OPEN returns the github.com page ( the cockpit opens it in a tab )', r && r.open === 'https://github.com/lab/universe', JSON.stringify( r ) );
	r = clickOn( stacks, ( a ) => a.op === 'pick' && a.name === 'zeta' );
	check( 'click: a stacks row files that world', r && st.current().repo.name === 'zeta' );
	for ( const s of [ 'recent', 'name', 'stars' ] ) {

		r = clickOn( stacks, ( a ) => a.op === 'sort' && a.sort === s );
		check( `click: sort chip ${ s }`, r && st.sort === s );

	}

	check( 'sort: recent puts the latest push first', ( st.sort = 'recent', st.catalogue()[ 0 ].repo.name === 'rust-forge' ) );
	check( 'sort: name is alphabetical', ( st.sort = 'name', st.catalogue()[ 0 ].repo.name === 'aardvark' ) );
	st.sort = 'stars';
	for ( const v of [ 'releases', 'langs', 'deps' ] ) {

		r = clickOn( lineage, ( a ) => a.op === 'view' && a.view === v );
		check( `click: lineage tab ${ v }`, r && st.view === v );

	}

	st.key( { key: 'z', code: 'KeyZ' } );
	r = clickOn( stacks, ( a ) => a.op === 'clear' );
	check( 'click: the search line\'s esc clears it', r && st.query === '' );
	r = dossier.hit( 0.5, 0.0 );
	check( 'click: a click on an empty part of a pane is still the archive\'s ( no fall-through )', r && r.archive === true && ! r.op );
	dossier.hover( 0.05, 0.94 );
	check( 'hover: the pointer over a button marks it', dossier.hoverKey && dossier.dirty );
	dossier.hover( - 1, - 1 );
	check( 'hover: leaving clears it', dossier.hoverKey === null );
	stacks.wheel( 1 );
	check( 'wheel: scrolls the stacks ( clamped to the list )', st.scroll >= 0 );

}

// ---- every key on the projected pad
{

	const pad = st.keys;
	check( 'pad: every legend is a known code', pad.keys.every( ( k ) => ARCHIVE_KEY_CODES.includes( k.id ) ) && pad.keys.length === ARCHIVE_KEY_CODES.length );
	check( 'pad: the keys fit on the projection, apart', pad.keys.every( ( k ) => k.x >= 14 && k.y >= 12 && k.x + k.w <= pad.width - 14 && k.y + k.h <= pad.height - 12 ) && pad.keys.every( ( a, i ) => pad.keys.every( ( b, j ) => i === j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y ) ), pad.keys.filter( ( k ) => k.x + k.w > pad.width - 14 ).map( ( k ) => k.id ).join( ',' ) );
	const tap = ( code ) => { const k = pad.keys.find( ( x ) => x.id === code ); return pad.hit( ( k.x + k.w / 2 ) / pad.width, ( k.y + k.h / 2 ) / pad.height ); };
	st.query = '';
	for ( const code of [ 'KeyR', 'KeyU', 'KeyS', 'KeyT' ] ) tap( code );
	check( 'pad: letters type into the search line', st.query === 'rust' && st.catalogue().length === 1, st.query );
	tap( 'Minus' ); tap( 'Underscore' ); tap( 'Period' ); tap( 'Slash' ); tap( 'Digit7' );
	check( 'pad: - _ . / and digits type', st.query === 'rust-_./7', st.query );
	for ( let i = 0; i < 5; i ++ ) tap( 'Backspace' );
	check( 'pad: ⌫ deletes', st.query === 'rust' );
	tap( 'Space' ); tap( 'KeyF' );
	check( 'pad: the space bar separates words', st.query === 'rust f' && st.catalogue().length === 1 );
	tap( 'Escape' );
	check( 'pad: esc clears the line', st.query === '' );
	tap( 'ArrowDown' ); tap( 'ArrowDown' ); tap( 'ArrowUp' );
	check( 'pad: ▲ ▼ move the cursor', st.cursor === 1 );
	tap( 'Enter' );
	check( 'pad: enter files the cursor row', st.current().repo.name === 'webgpu-notes' );
	tap( 'ArchiveNext' );
	check( 'pad: NEXT', st.current().repo.name === 'rust-forge' );
	tap( 'ArchivePrev' );
	check( 'pad: PREV', st.current().repo.name === 'webgpu-notes' );
	const sr = tap( 'ArchiveScan' );
	check( 'pad: SCAN', sr.op === 'scan' && sr.name === 'webgpu-notes' );
	const or = tap( 'ArchiveOpen' );
	check( 'pad: OPEN returns the page', or.open === 'https://github.com/lab/webgpu-notes' );
	tap( 'ViewReleases' ); const v1 = st.view; tap( 'ViewLangs' ); const v2 = st.view; tap( 'ViewDeps' );
	check( 'pad: DEPS, RELEASES, LANGS switch the lineage view', v1 === 'releases' && v2 === 'langs' && st.view === 'deps' );
	tap( 'ArchiveSort' );
	check( 'pad: SORT cycles the order', st.sort === 'recent' );
	tap( 'ArchiveSort' ); tap( 'ArchiveSort' );
	st.cursor = 4;
	tap( 'ArchiveFile' );
	check( 'pad: FILE ON HELM files the cursor row', st.current().repo.name === 'zeta' );
	check( 'pad: a tap lights its legend', pad.lit.has( 'ArchiveFile' ) );
	pad.update( 1 );
	check( 'pad: the glow fades', ! pad.lit.size );
	st.key( { key: 'q', code: 'KeyQ' } );
	check( 'pad: a real key lights the same legend', pad.lit.has( 'KeyQ' ) );
	st.key( { key: 'Escape', code: 'Escape' } );
	const blank = pad.hit( 0.999, 0.999 );
	check( 'pad: a tap between keys is still the pad\'s', blank && blank.archive && ! blank.op );
	opened = null;
	st.key( { key: 'o', code: 'ArchiveOpen' } );
	check( 'keys: OPEN from a key opens the page itself', opened === 'https://github.com/lab/zeta', String( opened ) );

}

// ---- the old 720 x 400 crew screen over its own station ( test/stations.js drives it in the app )
{

	const old = new ArchiveScreen( deck );
	app.selectByName( 'universe' );
	old.draw();
	const r = old.press( old.button( 'next' ) );
	check( 'old screen: NEXT steps and selects', r && r.op === 'select' && old.current().repo.name === 'webgpu-notes' );
	check( 'old screen: paints the dossier in miniature', old.ctx.calls > 0 && ! old.error );

}

// ---- a system whose account has more repositories than the chart keeps ( graph.json keeps a few per account; karpathy's has 6 of 63 ):
// the stacks list the rest from the account's live record ( data.account, read through the relay ), and one can be put on file
{

	const { GH_RELAY } = await import( '../src/data/gh.js' );
	const live = [ [ 'nanoGPT', 65433, 'Python', 30 ], [ 'micrograd', 12000, 'Jupyter Notebook', 300 ], [ 'arxiv-sanity', 5000, 'Python', 900 ] ];
	const reads = [];
	Data.setFetch( async ( url ) => {

		reads.push( url );
		const ok = ( body ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => body } );
		const path = url.startsWith( GH_RELAY ) ? url.slice( GH_RELAY.length ) : '';
		if ( path === 'users/karp' ) return ok( { login: 'karp', followers: 236552, following: 8, public_repos: live.length } );
		if ( path.startsWith( 'users/karp/repos?' ) ) return ok( live.map( ( [ name, sg, language, d ] ) => ( { name, full_name: 'karp/' + name, owner: { login: 'karp' }, stargazers_count: sg, forks_count: 9, language, pushed_at: new Date( now - d * 864e5 ).toISOString(), created_at: '2019-01-01T00:00:00Z', description: name } ) ) );
		return { ok: false, status: 404, headers: { get: () => null }, json: async () => ( {} ) };

	} );
	let sel = - 1;
	const kb = [ { kind: 'star' }, { kind: 'planet', repo: { name: 'nanoGPT', n: 'nanoGPT', full: 'karp/nanoGPT', sg: 65433, stars: 65433 } } ];
	const kapp = { world: { login: 'karp', isPrologue: false, bodies: kb }, get selected() { return sel; }, selectByName( n ) { sel = kb.findIndex( ( b ) => b.repo && b.repo.name === n ); } };
	const ks = new ArchiveStation( { app: kapp } );
	check( 'off chart: before the record lands the stacks hold the charted world only', ks.worlds().length === 1, ks.worlds().length );
	Data.account( 'karp' );
	for ( let i = 0; i < 100 && Data.account( 'karp', { peek: true } ).status !== 'ok'; i ++ ) await tick();
	check( 'off chart: the record is read through the relay ( profile, repositories newest push first, then what it starred )', reads.length === 3 && reads.every( ( u ) => u.startsWith( GH_RELAY ) ) && reads[ 1 ].endsWith( 'users/karp/repos?sort=pushed&per_page=100' ) && reads[ 2 ].endsWith( 'users/karp/starred?per_page=30' ), reads.join( ' ' ) );
	check( 'off chart: a starred list the relay will not give costs only that list', Data.account( 'karp', { peek: true } ).data.starred === null && Data.account( 'karp', { peek: true } ).data.repos.length === 3 );
	const w = ks.worlds();
	check( 'off chart: the stacks list every repository, the charted one once, most starred first', w.length === 3 && w[ 0 ] === kb[ 1 ] && w.slice( 1 ).every( ( b ) => b.offChart ) && w.map( ( b ) => b.repo.name ).join( ',' ) === 'nanoGPT,micrograd,arxiv-sanity', w.map( ( b ) => b.repo.name ).join( ',' ) );
	check( 'off chart: the list is stable from tick to tick', ks.worlds() === w );
	const r = ks.act( { op: 'pick', name: 'micrograd' } );
	const cur = ks.current(), info = RepoData.repoInfo( cur.repo );
	check( 'off chart: a pick puts it on file, its record from the account ( stars, forks, push, creation )', r.op === 'select' && cur.repo.name === 'micrograd' && info.stars === 12000 && info.forks === 9 && info.pushed && info.created && cur.repo.live, JSON.stringify( info ).slice( 0, 200 ) );
	for ( const k in ks.screens ) { ks.screens[ k ].dirty = true; ks.screens[ k ].draw(); }
	check( 'off chart: the panes paint it', ! ks.error );
	ks.act( { op: 'next' } );
	check( 'off chart: NEXT steps on through the stacks', ks.current().repo.name === 'arxiv-sanity', ks.current().repo.name );
	ks.act( { op: 'next' } );
	check( 'off chart: and round to the charted world, which is selected in the app', ks.current() === kb[ 1 ] && sel === 1 );
	ks.act( { op: 'pick', name: 'micrograd' } );
	kapp.selectByName( 'nanoGPT' ); sel = 1; // the helm selects something: the off-chart filing gives way
	check( 'off chart: a selection in the app takes the file back', ks.act( { op: 'pick', name: 'micrograd' } ) && ks.current().repo.name === 'micrograd' && ( sel = - 1, ks.current() === kb[ 1 ] ), ks.current().repo.name );
	Data.setFetch( fakeFetch );

}

// ---- a charted system whose worlds include repositories the account starred ( karpathy's build-your-own-x, tensorflow ): the ones in
// its recent stars take their facts from that list, the rest are read one at a time ( repos/:o/:r ), only for the system the ship is in;
// the stacks also list what it starred lately
{

	const { GH_RELAY } = await import( '../src/data/gh.js' );
	const gh = ( name, sg, d ) => ( { name: name.split( '/' )[ 1 ], full_name: name, owner: { login: name.split( '/' )[ 0 ] }, stargazers_count: sg, forks_count: Math.round( sg / 10 ), language: 'C', pushed_at: new Date( now - d * 864e5 ).toISOString(), created_at: '2015-05-05T00:00:00Z', topics: [ 't' ] } );
	const DETAIL = { 'big/tensor': gh( 'big/tensor', 190000, 1 ), 'web/ui': gh( 'web/ui', 160000, 3 ) };
	const reads = [];
	Data.setFetch( async ( url ) => {

		reads.push( url );
		const ok = ( body ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => body } );
		const path = url.startsWith( GH_RELAY ) ? url.slice( GH_RELAY.length ) : '';
		if ( path === 'users/sky' ) return ok( { login: 'sky', followers: 10, following: 2, public_repos: 1 } );
		if ( path.startsWith( 'users/sky/repos?' ) ) return ok( [ gh( 'sky/own', 50, 2 ) ] );
		if ( path.startsWith( 'users/sky/starred?' ) ) return ok( [ gh( 'cc/build-x', 500000, 4 ), gh( 'neat/lib', 900, 9 ) ] );
		const m = /^repos\/([^/]+)\/([^/]+)$/.exec( path );
		if ( m && DETAIL[ m[ 1 ] + '/' + m[ 2 ] ] ) return ok( DETAIL[ m[ 1 ] + '/' + m[ 2 ] ] );
		return { ok: false, status: 404, headers: { get: () => null }, json: async () => ( {} ) };

	} );
	const P = ( full, sg ) => ( { kind: 'planet', repo: { name: full.split( '/' )[ 1 ], n: full.split( '/' )[ 1 ], full, sg, stars: sg } } );
	const sb = [ { kind: 'star' }, P( 'sky/own', 50 ), P( 'cc/build-x', 500000 ), P( 'big/tensor', 190000 ), P( 'web/ui', 160000 ), P( 'gone/away', 5 ) ];
	const world = { login: 'sky', isPrologue: false, bodies: sb };
	const sapp = { world, selected: - 1, selectByName() {} };
	const ss = new ArchiveStation( { app: sapp } );
	// as the bridge does on entering the system ( Stations._log and its onData listener )
	Data.onData( ( k ) => { if ( k === 'ac:sky' || String( k ).startsWith( 'rp:' ) ) { const d = Data.account( 'sky', { peek: true } ).data; Data.enrichWorld( world, d ); if ( d ) Data.fillWorld( world ); } } );
	Data.account( 'sky' );
	for ( let i = 0; i < 200 && ! ( sb[ 3 ].repo.live && sb[ 4 ].repo.live && reads.some( ( u ) => u.endsWith( 'repos/gone/away' ) ) ); i ++ ) await tick();
	await tick();
	const repoReads = reads.filter( ( u ) => /\/gh\/repos\//.test( u ) ).map( ( u ) => u.slice( GH_RELAY.length ) );
	check( 'starred worlds: the account\'s own and its recent stars take their facts from its record, no extra read', sb[ 1 ].repo.live && sb[ 2 ].repo.live && sb[ 2 ].repo.pushed && ! repoReads.includes( 'repos/cc/build-x' ), repoReads.join( ' ' ) );
	check( 'starred worlds: the others are read one at a time through the relay ( repos/:o/:r ), each once', repoReads.join( ',' ) === 'repos/big/tensor,repos/web/ui,repos/gone/away', repoReads.join( ',' ) );
	const ti = RepoData.repoInfo( sb[ 3 ].repo );
	check( 'starred worlds: no more "--": push, creation, forks and topics', ti.pushed && ti.created && ti.forks === 19000 && ti.topics.length === 1 && sb[ 4 ].repo.pushed, JSON.stringify( ti ).slice( 0, 200 ) );
	check( 'starred worlds: one the relay cannot find keeps its graph facts, and is not asked for again at once', ! sb[ 5 ].repo.live && ( Data.fillWorld( world ), reads.filter( ( u ) => u.endsWith( 'repos/gone/away' ) ).length === 1 ) );
	const names = ss.worlds().filter( ( b ) => b.offChart ).map( ( b ) => b.repo.name );
	check( 'starred worlds: the stacks list what it starred lately that is not a world here, marked starred', names.join( ',' ) === 'lib' && ss.worlds().find( ( b ) => b.offChart ).starred, names.join( ',' ) );
	for ( const k in ss.screens ) { ss.screens[ k ].dirty = true; ss.screens[ k ].draw(); }
	check( 'starred worlds: the panes paint', ! ss.error );
	Data.setFetch( fakeFetch );

}

// ---- an empty system
{

	const empty = new ArchiveStation( { app: { world: { login: 'x', isPrologue: false, bodies: [ { kind: 'star' } ] }, selected: - 1, selectByName() {} } } );
	for ( const k in empty.screens ) { empty.screens[ k ].dirty = true; empty.screens[ k ].draw(); }
	check( 'empty: no worlds paints and steps safely', empty.current() === null && empty.act( { op: 'next' } ) === null && empty.act( { op: 'open' } ) === null && empty.keyAction( { code: 'Enter', key: 'Enter' } ) === null );
	const pro = new ArchiveStation( { app: { world: { isPrologue: true, bodies: [] }, selected: - 1 } } );
	pro.screens.dossier.draw();
	check( 'empty: the prologue reads no record', pro.current() === null && pro.worlds().length === 0 );

}

console.log( fails ? `\n${ fails } failed` : '\nall passed' );
process.exit( fails ? 1 : 0 );
