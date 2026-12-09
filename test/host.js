// Embed protocol tests, run by test/run.mjs (node test/run.mjs host). This page plays the host: it embeds the app at
// /index.html?embed=1 and talks to it with postMessage the way ramnet-lab.github.io does.
const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const frame = document.getElementById( 'v' );
const msgs = [];
window.addEventListener( 'message', ( e ) => {

	if ( e.source === frame.contentWindow && e.origin === location.origin && e.data && e.data.type ) msgs.push( e.data );

} );
const send = ( d ) => frame.contentWindow.postMessage( d, location.origin );
// the next message of that type after index from, or null after ms
async function next( type, from, ms = 30000 ) {

	const t = performance.now();
	while ( performance.now() - t < ms ) {

		const i = msgs.findIndex( ( m, k ) => k >= from && m.type === type );
		if ( i >= 0 ) return { m: msgs[ i ], i };
		await wait( 30 );

	}

	return null;

}

try {

	const ready = await next( 'ramnet:ready', 0, 90000 );
	check( 'ready', ready, ready ? 'ramnet:ready posted' : 'no ramnet:ready within 90 s' );
	if ( ! ready ) throw new Error( 'app never ready' );
	const app = frame.contentWindow.__app;

	// the site's flow: pause at ready ( the stage waits behind Engage ), resume on the Engage click. No sound before it
	send( { type: 'ramnet:pause' } );
	await wait( 300 );
	check( 'no audio before the first resume', ! app.audio.started, `started ${ app.audio.started }` );
	send( { type: 'ramnet:resume' } );

	// music is on by default in embed mode, and the app asked for it without a press in the view
	await wait( 300 );
	check( 'music on by default', app.ui.musicOn && app.audio._musicWanted, `ui.musicOn ${ app.ui.musicOn }, wanted ${ app.audio._musicWanted }` );
	check( 'audio started without a gesture', app.audio.started, `started ${ app.audio.started }, ctx ${ app.audio.ctx && app.audio.ctx.state }` );

	// a wormhole of the home system whose account is already charted ( no network needed )
	const hole = app.world.bodies.find( ( b ) => b.kind === 'wormhole' && b.login && app.world.hasSystem( b.login ) );
	check( 'charted wormhole', hole, hole ? hole.login : 'none' );
	if ( ! hole ) throw new Error( 'no charted wormhole' );

	// a malformed login is ignored
	send( { type: 'ramnet:travel', login: 'not a login!' } );
	send( { type: 'ramnet:travel', login: '-bad' } );
	await wait( 200 );
	check( 'bad login ignored', ! app._travel, app._travel ? `travel to ${ app._travel.login }` : 'no travel' );

	// ramnet:travel starts the jump; ramnet:arrived {login} follows when it ends
	let from = msgs.length;
	send( { type: 'ramnet:travel', login: hole.login } );
	await wait( 200 );
	check( 'travel starts', app._travel && app._travel.login === hole.login, app._travel ? `phase ${ app._travel.phase }` : 'no travel' );
	let a = await next( 'ramnet:arrived', from );
	check( 'arrived after travel', a && a.m.login === hole.login && app.world.login === hole.login, a ? `login ${ a.m.login }, world ${ app.world.login }, phases ${ app.travelPhases.join( ',' ) }` : 'no ramnet:arrived' );

	// a pick in another account's system posts ramnet:selected with the repo's full name
	const away = app.world.bodies.find( ( b ) => b.kind === 'planet' );
	from = msgs.length;
	app.selectByName( away.repo.name );
	const sel = await next( 'ramnet:selected', from, 2000 );
	check( 'pick away from home posts selected with full name', sel && sel.m.repo === away.repo.name && sel.m.full && sel.m.full.split( '/' )[ 1 ] === away.repo.name && sel.m.login === hole.login && sel.m.card, sel ? JSON.stringify( { repo: sel.m.repo, full: sel.m.full, owner: sel.m.owner, login: sel.m.login } ) : 'none' );
	app.selectByName( null );

	// travel to the system already shown answers at once
	from = msgs.length;
	send( { type: 'ramnet:travel', login: hole.login } );
	a = await next( 'ramnet:arrived', from, 2000 );
	check( 'arrived at once for current system', a && a.m.login === hole.login && ! app._travel, a ? `login ${ a.m.login }` : 'none' );

	// ramnet:home goes back; arrived carries login null
	from = msgs.length;
	send( { type: 'ramnet:home' } );
	await wait( 200 );
	check( 'home starts', app._travel && app._travel.login === 'Ramnet-Lab', app._travel ? `travel to ${ app._travel.login }` : 'no travel' );
	a = await next( 'ramnet:arrived', from );
	check( 'arrived home', a && a.m.login === null && app.world.login === 'Ramnet-Lab', a ? `login ${ a.m.login }, world ${ app.world.login }` : 'no ramnet:arrived' );

	// a request during a jump waits: travel then home at once ends home, with an arrived for each jump
	from = msgs.length;
	send( { type: 'ramnet:travel', login: hole.login } );
	await wait( 300 );
	send( { type: 'ramnet:home' } );
	const a1 = await next( 'ramnet:arrived', from );
	const a2 = a1 && await next( 'ramnet:arrived', a1.i + 1 );
	check( 'queued request runs after the jump', a1 && a2 && a1.m.login === hole.login && a2.m.login === null && app.world.login === 'Ramnet-Lab', `arrived ${ a1 && a1.m.login } then ${ a2 && a2.m.login }, world ${ app.world.login }` );

	// pause and resume still work
	send( { type: 'ramnet:pause' } );
	await wait( 200 );
	const paused = app.paused && ! app.audio.musicPlaying;
	send( { type: 'ramnet:resume' } );
	await wait( 200 );
	check( 'pause and resume', paused && ! app.paused, `paused ${ paused }, now ${ app.paused }` );

	// a cockpit screen zoom posts ramnet:zoom {on: true} as it starts and {on: false} as it starts back out ( the site hides its header )
	app.setMode( 'cockpit' );
	await wait( 500 );
	from = msgs.length;
	app.cockpit.zoomTo( 'flight' );
	const zOn = await next( 'ramnet:zoom', from, 3000 );
	from = msgs.length;
	app.cockpit.escape();
	const zOff = await next( 'ramnet:zoom', from, 3000 );
	await wait( 1500 );
	const zMore = msgs.slice( from ).filter( ( m ) => m.type === 'ramnet:zoom' ).length;
	check( 'screen zoom posts ramnet:zoom on then off', zOn && zOn.m.on === true && zOff && zOff.m.on === false && zMore === 1, `on ${ zOn && zOn.m.on }, off ${ zOff && zOff.m.on }, messages after escape ${ zMore }` );
	app.setMode( 'explore' );

	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
