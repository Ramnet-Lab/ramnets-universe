// The cockpit's galaxy count when the site's graph.json is slow or fails, run by test/run.mjs ( node test/run.mjs
// galaxy-fallback galaxy-slow ). Each page runs in a fresh browser context, so nothing is cached: this page plays the host,
// sets test/site-graph.mjs's /graph.json to fail or trickle, then embeds the app with ?embed=1&mode=cockpit.
//   galaxy-fallback: the first site-graph load fails ( 503 ). The host's count ( ramnet:galaxy ) shows at once, the bundled
//     snapshot that stands in never lowers it, the screen says CHARTING, the failure is warned once, and the retry brings
//     the site graph in.
//   galaxy-slow: the site graph trickles in over a slow link; the count ends at the site's.
const checks = [];
window.__live = checks;
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const slowMode = location.pathname.includes( 'galaxy-slow' );
const msgs = [];
let frame = null;
window.addEventListener( 'message', ( e ) => {

	if ( frame && e.source === frame.contentWindow && e.origin === location.origin && e.data && e.data.type ) msgs.push( e.data );

} );
const send = ( d ) => frame.contentWindow.postMessage( d, location.origin );
async function until( f, ms = 30000 ) {

	const t = performance.now();
	while ( performance.now() - t < ms ) { const v = f(); if ( v ) return v; await wait( 30 ); }
	return null;

}

try {

	// a visit that once fell back to the snapshot stored its count for the site: it must not hold the count down
	localStorage.setItem( 'ru-systems-site', '1577' );
	const site = await ( await fetch( slowMode ? '/__test/graph-mode?slow=12000' : '/__test/graph-mode?fail=1' ) ).json();
	frame = document.createElement( 'iframe' );
	frame.allow = 'autoplay';
	frame.src = '/index.html?embed=1&mode=cockpit&prologue=0';
	const warns = [];
	// catch the app's console.warn from its first script on
	document.body.appendChild( frame );
	const hook = setInterval( () => {

		const w = frame.contentWindow;
		if ( w && w.console && ! w.console.__hooked ) { const orig = w.console.warn.bind( w.console ); w.console.warn = ( ...a ) => { warns.push( a.join( ' ' ) ); orig( ...a ); }; w.console.__hooked = true; }

	}, 5 );

	const ready = await until( () => msgs.find( ( m ) => m.type === 'ramnet:ready' ), 90000 );
	check( 'ready', ready, ready ? 'ramnet:ready posted' : 'no ramnet:ready within 90 s' );
	if ( ! ready ) throw new Error( 'app never ready' );
	send( { type: 'ramnet:resume' } );
	const app = frame.contentWindow.__app;
	const g = app.galaxy;
	const cockpit = await until( () => app.cockpit, 20000 ) || app._ensureCockpit();
	const screen = cockpit.screens.galaxy;

	if ( ! slowMode ) {

		// the host tells its count: shown at once, while the site graph is not in
		const t0 = performance.now();
		send( { type: 'ramnet:galaxy', systems: site.count, built: site.built } );
		await until( () => screen.g.systems === site.count, 2000 );
		check( 'host count shows at once', screen.g.systems === site.count && screen.g.loading, `screen ${ screen.g.systems } loading ${ screen.g.loading } after ${ Math.round( performance.now() - t0 ) } ms; site ${ site.count }, source ${ g.source }` );

		// the site graph failed: the snapshot stands in, the count stays the site's, and the screen says CHARTING
		await until( () => g.full && g.source !== 'slice', 60000 );
		await wait( 100 );
		check( 'fallback keeps the known count', g.source === 'snapshot' && g.total === site.count && screen.g.systems === site.count && screen.g.loading && g.charting, `source ${ g.source }, ${ g.accounts.size } accounts, total ${ g.total }, screen ${ screen.g.systems }, loading ${ screen.g.loading }, site ${ site.count }` );
		check( 'snapshot not stored as the site count', Number( localStorage.getItem( 'ru-systems-site' ) ) === site.count, `stored ${ localStorage.getItem( 'ru-systems-site' ) }` );
		const warned = warns.filter( ( w ) => w.includes( 'galaxy graph' ) );
		check( 'failure warned once', warned.length === 1 && /503/.test( warned[ 0 ] ) && g.siteError, `${ warned.length } warning(s): ${ warned[ 0 ] }` );

	} else {

		await wait( 1500 );
		check( 'charting while the graph trickles in', ! g.full && screen.g.loading && screen.g.systems >= 1577, `full ${ g.full }, screen ${ screen.g.systems }, loading ${ screen.g.loading }` );

	}

	// the retry ( or the slow load ) brings the site graph in, at the site's count
	await until( () => g.source === 'site', 60000 );
	await wait( 100 );
	check( 'ends at the full count', g.source === 'site' && g.total === site.count && screen.g.systems === site.count && ! screen.g.loading && ! g.charting, `source ${ g.source }, total ${ g.total }, screen ${ screen.g.systems }, loading ${ screen.g.loading }, site ${ site.count }; fetch+parse ${ Math.round( ( g.timing || {} ).fetchParseMs ) } ms` );
	check( 'site count stored', Number( localStorage.getItem( 'ru-systems-site' ) ) === site.count, `stored ${ localStorage.getItem( 'ru-systems-site' ) }` );
	clearInterval( hook );

} catch ( err ) {

	window.__result = { checks, error: String( err && err.stack || err ) };

}

window.__result = window.__result || { checks };
