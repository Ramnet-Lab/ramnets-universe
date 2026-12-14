// ghzgod's rack in the aft systems bay, run by test/run.mjs ( node test/run.mjs ghzrack ).
//   parse     a saved copy of his page ( test/fixtures/ghzgod.html ) reads to his projects, plugins and profile, without running
//             any of its script
//   load      a failed fetch falls back to the bundled snapshot; a good one is read live and then served from the tab's cache
//   app       in the real app ( his site served from the saved copy, so the run is offline and repeatable ): the rack quad sits on the
//             forward cabinet of the aft bay; nothing is fetched until the pilot stands up; then one unit per project from the
//             snapshot; the centre dot hovers a unit, a click opens its detail panel, its buttons open his links in a new tab and
//             Close shuts it; the rack costs under 0.3 ms a frame while blinking ( about 4 paints a second ); a walker reaches its front from the seat
import { parseGhzPage, loadGhzRack } from '../src/cockpit/GhzRackData.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };

const NAMES = [ 'CyberWatch', 'FlyWriteWin', 'Ghostwriter', 'The Value Investor', 'Stonks', 'Theta Farm', 'Emberdeep' ];
const PLUGINS = [ 'Modern App Store', 'Docker Page Speedup', 'Signal Notification', 'Docker Filter' ];

async function run() {

	const html = await ( await fetch( '/test/fixtures/ghzgod.html' ) ).text();
	const snap = await ( await fetch( '/src/data/ghzRack.json' ) ).json();

	// ---- parse ----
	{

		window.__ghzPwned = false;
		const evil = html.replace( '<script>', '<script>window.__ghzPwned = true;</script><script>' );
		const d = parseGhzPage( evil );
		check( 'parse: his seven projects in page order', d.servers.map( ( s ) => s.name ).join( '|' ) === NAMES.join( '|' ), d.servers.map( ( s ) => s.name ).join( ', ' ) );
		check( 'parse: the four Unraid plugins', d.plugins.map( ( p ) => p.name ).join( '|' ) === PLUGINS.join( '|' ), d.plugins.map( ( p ) => p.name ).join( ', ' ) );
		const gw = d.servers.find( ( s ) => s.id === 'gw' );
		check( 'parse: links, description, stack and group', gw && gw.url === 'https://github.com/ghzgod/ghostwriter/releases' && gw.repo === 'https://github.com/ghzgod/ghostwriter'
			&& /^Speech-to-text/.test( gw.desc ) && gw.built.join( ', ' ) === 'React, Rust, Whisper' && gw.group === 'site' && d.servers[ 6 ].group === 'game', JSON.stringify( gw && { url: gw.url, built: gw.built } ) );
		check( 'parse: thumbnails resolve against his site', d.servers.every( ( s ) => /^https:\/\/ghzgod\.github\.io\/assets\/thumb_/.test( s.thumb ) ), d.servers[ 0 ].thumb );
		check( 'parse: profile ( name, slogan, avatar, 11 apps, stars, contributions )', d.profile.name === 'ghzgod' && /never clocks out/.test( d.profile.slogan ) && /avatar/.test( d.profile.avatar )
			&& d.profile.apps === 11 && d.profile.stars === 13 && d.profile.contributions === 798, JSON.stringify( d.profile ) );
		check( 'parse: no script on his page runs', window.__ghzPwned === false, String( window.__ghzPwned ) );
		let threw = false;
		try { parseGhzPage( '<html><body>moved</body></html>' ); } catch { threw = true; }
		check( 'parse: a page without his data is refused', threw, String( threw ) );

	}

	// ---- load ----
	{

		const store = new Map(), storage = { getItem: ( k ) => store.get( k ) ?? null, setItem: ( k, v ) => store.set( k, v ) };
		const snapshot = async () => ( { ...snap, source: 'snapshot' } );
		const down = await loadGhzRack( { fetchFn: () => Promise.reject( new TypeError( 'offline' ) ), storage, snapshot } );
		check( 'load: offline falls back to the bundled snapshot', down.source === 'snapshot' && down.servers.length === 7 && /offline/.test( down.error ), down.source + ' ' + down.error );
		const bad = await loadGhzRack( { fetchFn: async () => new Response( '<html>404</html>', { status: 200 } ), storage, snapshot } );
		check( 'load: an unreadable page falls back too', bad.source === 'snapshot', bad.source );
		let calls = 0;
		const fetchFn = async ( url ) => { calls ++; return /status\.json/.test( url ) ? new Response( JSON.stringify( { t: 1, status: { cw: 'up', gw: 'down' } } ) ) : new Response( html ); };
		const live = await loadGhzRack( { fetchFn, storage, snapshot } );
		check( 'load: live page and status.json', live.source === 'live' && live.servers.length === 7 && live.status.cw === 'up' && live.status.gw === 'down', live.source + ' ' + JSON.stringify( live.status ) );
		const again = await loadGhzRack( { fetchFn, storage, snapshot } );
		check( 'load: then from the tab cache, no new fetch', again.source === 'cache' && calls === 2, again.source + ', fetches ' + calls );
		check( 'load: the snapshot matches his page', snap.servers.length === 7 && snap.servers.map( ( s ) => s.name ).join( '|' ) === NAMES.join( '|' ), snap.servers.map( ( s ) => s.name ).join( ', ' ) );

	}

	// ---- app ----
	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit, g = c.screens.ghz;
	// his site from the saved copy and the bundled images; every other request as normal
	const realFetch = W.fetch.bind( W ), hits = [];
	W.fetch = ( url, opt ) => {

		const u = String( url && url.url || url );
		if ( u.startsWith( 'https://ghzgod.github.io/' ) ) {

			hits.push( u );
			if ( u === 'https://ghzgod.github.io/' ) return Promise.resolve( new W.Response( html, { status: 200 } ) );
			if ( u.endsWith( 'status.json' ) ) return Promise.resolve( new W.Response( JSON.stringify( { t: Date.now(), status: Object.fromEntries( snap.servers.map( ( s ) => [ s.id, 'up' ] ) ) } ) ) );
			return realFetch( '/ghz/' + u.split( '/' ).pop(), opt );

		}
		return realFetch( url, opt );

	};
	W.sessionStorage.removeItem( 'ghz-rack-v1' );
	const opened = [];
	W.open = ( u, t ) => { opened.push( [ u, t ] ); return null; };

	const q = c.quads.ghz;
	check( 'app: the rack quad faces the aisle on the forward aft cabinet', q && q.normal.x === - 1 && Math.abs( q.center.z - 3.4 - 8.0 ) < 1e-6 && Math.abs( q.w - 0.9 ) < 1e-9 && Math.abs( q.h - 2.12 ) < 1e-9 && c.meshes.ghz,
		q && q.center.toArray().map( ( v ) => v.toFixed( 3 ) ).join( ', ' ) );
	check( 'app: the six console screens are unchanged', [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars' ].every( ( k ) => c.quads[ k ] === app.ship.cockpitQuads[ k ] ), Object.keys( c.quads ).join( ', ' ) );
	await wait( 1500 );
	check( 'app: nothing is fetched from his site while seated', ! g.awake && hits.length === 0 && ! g.data, `awake ${ g.awake }, requests ${ hits.length }` );

	app.setHolo( false );
	app.setWalking( true );
	await until( () => g.data && g.data.source === 'live', 20000 );
	check( 'app: standing up reads his page live', g.awake && g.data && g.data.source === 'live' && hits[ 0 ] === 'https://ghzgod.github.io/', `${ g.data && g.data.source }, ${ hits.slice( 0, 2 ).join( ' ' ) }` );
	const servers = g.regions.filter( ( r ) => r.kind === 'server' );
	check( 'app: one unit per project ( as many as the snapshot )', servers.length === snap.servers.length && servers.map( ( r ) => r.ref.name ).join( '|' ) === NAMES.join( '|' ), servers.length + ' units' );
	check( 'app: one sled per plugin, his nameplate', g.regions.filter( ( r ) => r.kind === 'plugin' ).length === 4 && g.regions.some( ( r ) => r.kind === 'profile' && r.url === 'https://github.com/ghzgod' ), g.regions.map( ( r ) => r.kind ).join( ',' ) );

	// stand in front of the rack and put the centre dot on a unit
	const aim = async ( key, dist = 0.8, g = c.screens.ghz, q = c.quads.ghz ) => {

		const [ u, v ] = g.uvOf( key );
		const p = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		const f = p.clone().addScaledVector( q.normal, dist ); f.y = c._walk.floor;
		c.feet.copy( f );
		const d = p.clone().sub( f ); d.y -= c._walk.eye;
		c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.asin( d.y / d.length() );
		await wait( 100 );
		c.pointerMove( W.innerWidth / 2, W.innerHeight / 2, W.innerWidth, W.innerHeight );
		await wait( 150 );

	};
	const press = () => { const w = W.innerWidth, h = W.innerHeight; c.pointerDown( w / 2, h / 2, w, h ); const r = c.pointerUp( w / 2, h / 2, w, h ); app._cockpitAction( r.action ); return r; };

	await aim( 'srv:tf' );
	check( 'app: the centre dot hovers a unit', g.hoverKey === 'srv:tf' && c.hoverName === 'ghz', `${ c.hoverName } ${ g.hoverKey }` );
	check( 'app: near the rack its LEDs blink', g.near, String( g.near ) );
	// on foot the hover follows the walk with no mouse move
	{

		const [ u, v ] = g.uvOf( 'srv:st' );
		const p = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		const d = p.clone().sub( c.feet ); d.y -= c._walk.eye;
		c.walkYaw = Math.atan2( - d.x, - d.z ); c.walkPitch = Math.asin( d.y / d.length() );
		await until( () => g.hoverKey === 'srv:st', 2000 );
		check( 'app: the hover follows the head on foot', g.hoverKey === 'srv:st', g.hoverKey );

	}
	await aim( 'srv:tf' );
	const r = press();
	check( 'app: a click opens the detail panel, the view does not zoom', g.panel && g.panel.key === 'srv:tf' && c.zoomName === null && r.action && r.action.type === 'ghz', `${ g.panel && g.panel.key } zoom ${ c.zoomName }` );
	await wait( 200 );
	const links = g.buttons.filter( ( b ) => b.kind === 'link' ).map( ( b ) => b.url );
	check( 'app: the panel links his project and its repo', links.join( ' ' ) === 'https://ghzgod.github.io/theta-farm/ https://github.com/ghzgod/theta-farm', links.join( ' ' ) );
	await aim( 'link:https://github.com/ghzgod/theta-farm', 0.6 );
	press();
	check( 'app: a link opens in a new tab', opened.length === 1 && opened[ 0 ][ 0 ] === 'https://github.com/ghzgod/theta-farm' && opened[ 0 ][ 1 ] === '_blank', JSON.stringify( opened ) );
	await aim( 'close', 0.6 );
	press();
	check( 'app: Close shuts the panel', g.panel === null, String( g.panel ) );
	await aim( 'plugin:Signal Notification' );
	press();
	await wait( 150 );
	check( 'app: a plugin opens its panel with its repo', g.panel && g.panel.kind === 'plugin' && g.buttons.some( ( b ) => b.url === 'https://github.com/ghzgod/signal-notification-unraid' ), g.buttons.map( ( b ) => b.url ).join( ' ' ) );

	// RAMNET-01: the owner's rack in the next bay aft, the same screen in his orange
	{

		const rn = c.screens.ramnet, rq = c.quads.ramnet;
		check( 'ramnet: its quad faces the aisle on bay 1\'s cabinet, beside his', rq && rq.normal.x === - 1 && Math.abs( rq.center.z - 3.4 - 9.05 ) < 1e-6 && Math.abs( rq.center.x - q.center.x ) < 1e-9
			&& Math.abs( rq.center.y - q.center.y ) < 1e-9 && rq.center.z - q.center.z > rq.w + 0.05 && c.meshes.ramnet, rq && rq.center.toArray().map( ( v ) => v.toFixed( 3 ) ).join( ', ' ) );
		check( 'ramnet: his rack keeps its blue, this one the site\'s orange', g.c.ACC === '#6aa2e2' && g.k( '#8fb8e8' ) === '#8fb8e8' && rn.c.ACC === '#ff9a3c' && rn.c.LCD1 !== g.c.LCD1, `${ g.c.ACC } ${ rn.c.ACC } ${ rn.c.LCD1 }` );
		await until( () => rn.data, 20000 );
		check( 'ramnet: the stand-up woke it with its data', rn.awake && rn.data && rn.data.profile.rack === 'RAMNET-01' && rn.data.servers.length > 0, `awake ${ rn.awake } ${ rn.data && rn.data.source }` );
		const units = rn.regions.filter( ( x ) => x.kind === 'server' ), sleds = rn.regions.filter( ( x ) => x.kind === 'plugin' );
		check( 'ramnet: a unit per repo, a sled per fork', units.length === Math.min( 7, rn.data.servers.length ) && sleds.length === Math.min( 4, rn.data.plugins.length ), `${ units.length } units, ${ sleds.length } sleds` );
		const key = 'srv:' + rn.data.servers[ 0 ].id;
		await aim( key, 0.8, rn, rq );
		check( 'ramnet: the centre dot hovers a unit', rn.hoverKey === key && c.hoverName === 'ramnet', `${ c.hoverName } ${ rn.hoverKey }` );
		check( 'ramnet: near it its LEDs blink', rn.near, String( rn.near ) );
		const rr = press();
		check( 'ramnet: a click opens the unit\'s panel, the view does not zoom', rn.panel && rn.panel.key === key && c.zoomName === null && rr.action && rr.action.type === 'ramnet', `${ rn.panel && rn.panel.key } zoom ${ c.zoomName } ${ rr.action && rr.action.type }` );
		await wait( 150 );
		const s0 = rn.data.servers[ 0 ], urls0 = rn.buttons.filter( ( b ) => b.kind === 'link' ).map( ( b ) => b.url );
		check( 'ramnet: the panel links the repo, once when it has no site of its own', urls0.includes( s0.repo ) && urls0.length === ( s0.url === s0.repo ? 1 : 2 ) && new Set( urls0 ).size === urls0.length, urls0.join( ' ' ) );
		await aim( 'close', 0.6, rn, rq );
		press();
		check( 'ramnet: Close shuts its panel', rn.panel === null, String( rn.panel ) );
		// a repo with a site of its own: the site and its source, two buttons
		const real = rn.data;
		rn.setData( { ...real, servers: [ { ...real.servers[ 0 ], id: 'site', url: 'https://example.test/', host: 'example.test', go: 'Open example.test' }, ...real.servers.slice( 1 ) ] } );
		await wait( 100 );
		await aim( 'srv:site', 0.8, rn, rq );
		press();
		await wait( 150 );
		const urls1 = rn.buttons.filter( ( b ) => b.kind === 'link' ).map( ( b ) => b.url );
		check( 'ramnet: a repo with its own site links both', rn.panel && urls1.join( ' ' ) === 'https://example.test/ ' + real.servers[ 0 ].repo, urls1.join( ' ' ) );
		await aim( 'close', 0.6, rn, rq );
		press();
		rn.setData( real );

	}

	// cost: the rack's paints while it blinks, per rendered frame
	{

		let spent = 0, paints = 0;
		const draw = g.draw.bind( g );
		g.draw = () => { const t = performance.now(); const p = draw(); spent += performance.now() - t; if ( p ) paints ++; return p; };
		await aim( 'srv:cw', 1.2 );
		const f0 = app.engine.frame;
		await wait( 3000 );
		const frames = app.engine.frame - f0;
		g.draw = draw;
		check( 'app: the rack costs under 0.3 ms a frame while blinking ( about 4 paints a second )', frames > 0 && spent / frames < 0.3 && paints <= 16, `${ ( spent / frames ).toFixed( 3 ) } ms/frame, ${ paints } paints in ${ frames } frames` );

	}
	// seated again: it stops repainting
	app.setWalking( false );
	await wait( 300 );
	const t0 = g.tick;
	await wait( 800 );
	check( 'app: seated, the rack stops blinking', ! g.near && g.tick === t0, `near ${ g.near }` );

	// a walker gets from the seat to the front of the rack
	{

        app.setWalking(true);
        c.feet.set(...c._walk.seat);
        let reached = true;
        // The relocated rack is behind two automatic doors. Exercise their real
        // controller while traversing the corridor and systems-room threshold. The first legs pass the port end of the
        // chart table, which stands across the ship aft of the chair.
        for (const [x,z] of [[-1.3,1.6],[-2.0,1.6],[-2.0,5.0],[-1.3,5.4],[0,5.4],[0,13.5],[2.5,13.5],[2.7,q.center.z]]) {
            for (let i=0;i<2400 && Math.hypot(c.feet.x-x,c.feet.z-z)>0.045;i++) {
                app.ship.updateDoors(1/60,c.feet);
                c.walkYaw=Math.atan2(c.feet.x-x,c.feet.z-z);
                c.walkStep(1/60,1,0,false,0,0);
            }
            reached &&= Math.hypot(c.feet.x-x,c.feet.z-z)<0.05;
        }
        check('app: a walker reaches the rack from the seat through both doors', reached, c.feet.toArray().join(', '));

	}

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
