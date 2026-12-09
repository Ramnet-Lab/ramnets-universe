// The cockpit's galaxy against the site's, run by test/run.mjs ( node test/run.mjs galaxy-sync ). This page plays the host
// the way ramnet-lab.github.io does: it fetches /graph.json with cache 'no-cache' ( test/site-graph.mjs serves a stand-in )
// and embeds the app with ?embed=1&mode=cockpit. The app's system count must equal Object.keys( graph.json.accounts ).length,
// and ramnet:graph {built} must bring a new build in place, after a jump that is under way.
const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const frame = document.getElementById( 'v' );
const msgs = [];
window.addEventListener( 'message', ( e ) => {

	if ( e.source === frame.contentWindow && e.origin === location.origin && e.data && e.data.type ) msgs.push( e.data );

} );
const send = ( d ) => frame.contentWindow.postMessage( d, location.origin );
async function until( f, ms = 30000 ) {

	const t = performance.now();
	while ( performance.now() - t < ms ) { const v = f(); if ( v ) return v; await wait( 30 ); }
	return null;

}

// what the site's Science deck counts
async function siteCount() {

	const json = await ( await fetch( '/graph.json', { cache: 'no-cache' } ) ).json();
	return { built: json.built, count: Object.keys( json.accounts ).length };

}

const fmt = ( n ) => n.toLocaleString( 'en-US' );
const ms = ( v ) => v == null ? '-' : Math.round( v ) + ' ms';

try {

	const site = await siteCount();
	const ready = await until( () => msgs.find( ( m ) => m.type === 'ramnet:ready' ), 90000 );
	check( 'ready', ready, ready ? 'ramnet:ready posted' : 'no ramnet:ready within 90 s' );
	if ( ! ready ) throw new Error( 'app never ready' );
	send( { type: 'ramnet:resume' } );
	const app = frame.contentWindow.__app;
	const g = app.galaxy;

	// the site's graph merges in by itself, without the chart being opened
	await until( () => g.full, 30000 );
	const t = g.timing || {};
	check( 'full galaxy from the site', g.full && g.source === 'site', `full ${ g.full }, source ${ g.source }; worker ${ t.worker }, fetch+parse ${ ms( t.fetchParseMs ) }, repo prep ${ ms( t.prepMs ) }, total ${ ms( t.totalMs ) }, merge ${ ms( t.mergeMs ) }, ${ t.bytes } bytes, from cache ${ t.cached }` );
	check( 'reused the host\'s HTTP cache', t.cached === true, `transferSize 0: ${ t.cached }` );
	check( 'galaxy count = site count', g.total === site.count, `app ${ g.total }, site ${ site.count }` );

	const cockpit = await until( () => app.cockpit, 20000 ) || app._ensureCockpit();
	await until( () => cockpit.screens.galaxy.g.systems === site.count, 5000 );
	check( 'cockpit galaxy screen = site count', cockpit.screens.galaxy.g.systems === site.count, `screen ${ cockpit.screens.galaxy.g.systems }, site ${ site.count }` );
	const chart = app.ui.chart;
	check( 'chart systems = site count', chart.$systems.textContent === fmt( site.count ), `chart "${ chart.$systems.textContent }", site ${ fmt( site.count ) }` );
	check( 'chart points cover the site graph', chart.pts.length >= site.count - 5, `${ chart.pts.length } points` );

	// draw cost with the whole galaxy
	app.ui.openChart();
	await wait( 300 );
	const t0 = performance.now();
	for ( let i = 0; i < 20; i ++ ) { chart.yaw += 0.01; chart.redraw(); }
	const draw = ( performance.now() - t0 ) / 20;
	check( 'chart redraw cost', draw < 16, `${ draw.toFixed( 1 ) } ms per redraw, ${ chart.pts.length } points` );
	chart.zoom = 1.7; chart.select( 'site-test-5' );
	const view = { yaw: chart.yaw, zoom: chart.zoom, sel: chart.selected };

	// a new build: ramnet:graph brings it in place, the chart's view and selection stay
	let bump = await ( await fetch( '/__test/graph-bump' ) ).json();
	let now = await siteCount();
	send( { type: 'ramnet:graph', built: now.built } );
	await until( () => g.built === now.built, 20000 );
	check( 'ramnet:graph merges the new build', g.built === now.built && g.total === now.count && bump.count === now.count, `built ${ g.built }, app ${ g.total }, site ${ now.count }; fetch+parse ${ ms( g.timing.fetchParseMs ) }, merge ${ ms( g.timing.mergeMs ) }` );
	await wait( 100 );
	check( 'screen and chart follow', cockpit.screens.galaxy.g.systems === now.count && chart.$systems.textContent === fmt( now.count ) && chart.pts.length >= now.count - 5, `screen ${ cockpit.screens.galaxy.g.systems }, chart "${ chart.$systems.textContent }", ${ chart.pts.length } points` );
	check( 'chart view kept', chart.yaw === view.yaw && chart.zoom === view.zoom && chart.selected === view.sel && app.ui.mode === 'galaxy', `yaw ${ chart.yaw === view.yaw }, zoom ${ chart.zoom }, selected ${ chart.selected }, mode ${ app.ui.mode }` );
	app.ui._toggleGalaxy( false );
	await wait( 300 );

	// mid-jump: the merge waits for the arrival
	const hole = app.world.bodies.find( ( b ) => b.kind === 'wormhole' && b.login && app.world.hasSystem( b.login ) );
	check( 'charted wormhole', hole, hole ? hole.login : 'none' );
	if ( hole ) {

		const before = g.built;
		const from = msgs.length;
		send( { type: 'ramnet:travel', login: hole.login } );
		await until( () => app._travel, 5000 );
		bump = await ( await fetch( '/__test/graph-bump' ) ).json();
		now = await siteCount();
		send( { type: 'ramnet:graph', built: now.built } );
		let changedMidJump = false;
		while ( app._travel ) { if ( g.built !== before ) changedMidJump = true; await wait( 20 ); }
		check( 'no merge mid-jump', ! changedMidJump, changedMidJump ? 'merged during the jump' : 'waited' );
		const arrived = await until( () => msgs.slice( from ).find( ( m ) => m.type === 'ramnet:arrived' ), 10000 );
		await until( () => g.built === now.built, 10000 );
		check( 'merged after the jump', arrived && g.built === now.built && g.total === now.count && cockpit.screens.galaxy.g.systems === now.count, `arrived ${ arrived && arrived.login }, app ${ g.total }, screen ${ cockpit.screens.galaxy.g.systems }, site ${ now.count }` );
		check( 'still at the jump target', app.world.login === hole.login, app.world.login );

	}

	// the same build again changes nothing and fetches nothing
	const tm = g.timing;
	send( { type: 'ramnet:graph', built: g.built } );
	await wait( 800 );
	check( 'same build is a no-op', g.timing === tm, g.timing === tm ? 'untouched' : 'merged again' );

} catch ( err ) {

	window.__result = { checks, error: String( err && err.stack || err ) };

}

window.__result = window.__result || { checks };
