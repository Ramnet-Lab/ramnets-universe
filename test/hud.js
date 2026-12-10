// The holographic science HUD, run by test/run.mjs ( node test/run.mjs hud ). Each case boots the real app in a frame:
//   explore   the HUD is up with orbit lines and rings; from inside the home system no orbit is a band across the view;
//             hovering a ring shows the popup; a click picks the planet, opens its card and turns the view until the planet sits
//             near the centre; Esc closes the card; O switches the HUD off and on
//   cockpit   a click through the windshield picks a planet, the view turns onto it, the craft stays where it was
//   embed     this page plays the host: ramnet:info content in the card ( classified styling too ), ramnet:select opens it in the
//             cockpit, a # link posts ramnet:nav, closing posts ramnet:deselected, a select while paused is applied on resume,
//             the app's own Skip button is hidden
//   opening   no HUD while the opening plays, the HUD after it
const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };

function boot( src ) {

	const fr = document.createElement( 'iframe' );
	fr.allow = 'autoplay';
	fr.src = src;
	document.body.appendChild( fr );
	return fr;

}

async function start( fr, extra = () => true ) {

	return until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.engine.frame > 30 && extra( a ) && a; } );

}

// pointer events as the browser sends them to the app's canvas ( mouse )
function pointer( app, type, x, y, buttons = 0 ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	app.engine.canvas.dispatchEvent( new W.PointerEvent( type, { clientX: x, clientY: y, button: 0, buttons, pointerType: 'mouse', pointerId: 1, isPrimary: true, bubbles: true } ) );

}

async function click( app, x, y ) {

	pointer( app, 'pointerdown', x, y, 1 );
	await wait( 30 );
	pointer( app, 'pointerup', x, y, 0 );

}

// a clearly visible planet ring away from the edges ( and inside rect when given ) that holds still over a few frames ( a lensed
// image can jump while it settles ), the biggest first
async function ringIn( app, rect ) {

	const win = app.engine.canvas.ownerDocument.defaultView, W = win.innerWidth, H = win.innerHeight;
	const r = rect || [ 120, 80, W - 120, H - 120 ];
	const ok = ( g ) => g.x > r[ 0 ] && g.x < r[ 2 ] && g.y > r[ 1 ] && g.y < r[ 3 ] && g.index !== app.selected && g.r < 45 && app.world.bodies[ g.index ].kind === 'planet';
	for ( let tries = 0; tries < 10; tries ++ ) {

		const a = new Map( app._rings.filter( ok ).map( ( g ) => [ g.index, { ...g } ] ) );
		await wait( 200 );
		const c = app._rings.filter( ( g ) => ok( g ) && a.has( g.index ) && Math.hypot( g.x - a.get( g.index ).x, g.y - a.get( g.index ).y ) < 6 ).sort( ( p, q ) => q.r - p.r );
		if ( c.length ) return c[ 0 ];

	}

	return null;

}

// the selected planet's ring distance from the view centre, as a fraction of the view height
function offCentre( app ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	const g = app._rings.find( ( t ) => t.index === app.selected );
	return g ? Math.hypot( g.x - W.innerWidth / 2, g.y - W.innerHeight / 2 ) / W.innerHeight : Infinity;

}

function key( app, code ) {

	const W = app.engine.canvas.ownerDocument.defaultView;
	W.dispatchEvent( new W.KeyboardEvent( 'keydown', { code, key: code.replace( /^Key/, '' ).toLowerCase(), bubbles: true } ) );
	setTimeout( () => W.dispatchEvent( new W.KeyboardEvent( 'keyup', { code, bubbles: true } ) ), 60 );

}

async function explore() {

	const fr = boot( '/index.html?mode=explore&prologue=0&scale=0.5' );
	const app = await start( fr, ( a ) => a._rings.length > 2 );
	if ( ! app ) throw new Error( 'explore: app did not start' );
	const ms = [];
	for ( let i = 0; i < 20; i ++ ) { ms.push( app.holo.ms ); await wait( 30 ); }
	ms.sort( ( a, b ) => a - b );
	check( 'explore: HUD up by default with rings and orbits', app.holoShown && app.holo.visible && ! app.holo.el.hidden && app._rings.length > 2, `shown ${ app.holoShown }, rings ${ app._rings.length }` );
	check( 'explore: the HUD costs under 1 ms of CPU a frame ( median )', ms[ 10 ] < 1, `median ${ ms[ 10 ].toFixed( 3 ) } ms, max ${ ms[ 19 ].toFixed( 3 ) } ms` );
	// orbit occlusion, on the HUD's own projection: a camera 60 M out on +z, a little above the disk's plane, and an orbit of
	// radius 20 M in the plane. Its far point ( behind the hole ) is inside the shadow and must not be drawn, its near point must;
	// a planet put on the sight line to the near point hides it, and a point behind the disk's lensed far side is drawn faint
	{

		const holo = app.holo, cam = app.camera.clone();
		cam.position.set( 0, 2, 60 ); cam.lookAt( 0, 0, 0 ); cam.updateMatrixWorld();
		const P = holo._proj( { camera: cam, width: 1440, height: 900, lens: [ 0, 0 ] } );
		const N = 128, pts = new Float64Array( N * 3 );
		for ( let k = 0; k < N; k ++ ) { const t = k / N * Math.PI * 2; pts[ k * 3 ] = 20 * Math.sin( t ); pts[ k * 3 + 2 ] = 20 * Math.cos( t ); }
		// k = 0: the near point ( 0, 0, 20 ); k = 64: the far one ( 0, 0, -20 ), behind the hole
		const drawn = ( k ) => {

			// the segments touching point k that _trace puts in a path
			const hits = [];
			const rec = { moveTo: () => {}, lineTo: () => hits.push( 1 ) };
			holo._trace( rec, P, k - 1, k + 1 );
			return hits.length;

		};

		holo._occluders( P, [] );
		holo._project( P, pts );
		const behind = drawn( 64 ), front = drawn( 0 ), occB = holo._occ[ 64 ], occF = holo._occ[ 0 ];
		// a point beside the shadow, 9 M off the sight line, behind the hole: under the disk's lensed far side
		const side = Array.from( { length: N }, ( _, k ) => k ).find( ( k ) => pts[ k * 3 + 2 ] < - 5 && Math.abs( pts[ k * 3 ] ) > 8 && Math.abs( pts[ k * 3 ] ) < 11 );
		const occS = holo._occ[ side ];
		holo._occluders( P, [ { kind: 'planet', radius: 1.5, position: { x: 0, y: 1.25, z: 45 } } ] ); // on the line from the camera to ( 0, 0, 20 )
		holo._project( P, pts );
		const hidByPlanet = drawn( 0 ), occP = holo._occ[ 0 ];
		check( 'explore: an orbit segment behind the hole is not drawn, one in front is', behind === 0 && occB === 0 && front > 0 && occF === 2, `behind: ${ behind } segments ( occ ${ occB } ), in front: ${ front } ( occ ${ occF } )` );
		check( 'explore: an orbit behind a planet is hidden, behind the disk drawn faint', hidByPlanet === 0 && occP === 0 && occS === 1, `behind a planet: ${ hidByPlanet } segments ( occ ${ occP } ), behind the disk occ ${ occS } at point ${ side }` );

	}

	// orbits that enclose the camera ( the home system from r 38: 28 of its 30 planet orbits are wider ) must not flatten into
	// horizontal bands across the view: drawn on the HUD's own canvas with the camera there, no row of it ( 3 rows together, a
	// line of the canvas antialiases over that ) is lit across more than half the width. A selected orbit is drawn in full even
	// where the base pass would fade it out ( one of radius about 100 to 200 M, well outside the camera )
	{

		const holo = app.holo, cam = app.camera.clone(), cv = holo.cv;
		cam.position.set( 0, 6, 38 ); cam.lookAt( 0, 0, 0 ); cam.updateMatrixWorld();
		const bodies = app.world.bodies;
		const wide = bodies.findIndex( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' ) && b.params && b.params.orbitRadius > 100 && b.params.orbitRadius < 200 );
		const draw = ( selected ) => {

			holo.frame( { show: true, camera: cam, width: 1440, height: 900, lens: [ 0, 0 ], bodies, center: app.world.center, rings: [], tagged: new Set(), selected, hover: - 1, target: - 1, avoid: [], dt: 0 } );
			const d = cv.getContext( '2d' ).getImageData( 0, 0, cv.width, cv.height ).data;
			const W = cv.width, H = cv.height, lit = new Uint8Array( W * H );
			let total = 0;
			for ( let i = 0; i < W * H; i ++ ) if ( d[ i * 4 + 3 ] > 2 ) { lit[ i ] = 1; total ++; }
			let worst = 0, worstY = - 1;
			for ( let y = 1; y < H - 1; y ++ ) {

				let n = 0;
				for ( let x = 0; x < W; x ++ ) if ( lit[ ( y - 1 ) * W + x ] | lit[ y * W + x ] | lit[ ( y + 1 ) * W + x ] ) n ++;
				if ( n / W > worst ) { worst = n / W; worstY = y; }

			}

			return { worst, worstY, total };

		};

		const plain = draw( - 1 ), sel = wide >= 0 ? draw( wide ) : null;
		check( 'explore: from inside the home system no orbit draws a band across the view', plain.worst < 0.5, `widest row ${ ( plain.worst * 100 ).toFixed( 0 ) } % of the width at y ${ plain.worstY }` );
		// the home system's orbit order follows the live repo list ( loadHome sorts by the last push ), so the tilt each orbit gets
		// changes from day to day: sweep the tilts of the three orbits nearest the camera ( 25, 42, 68 M: outside it, just around
		// it, well around it ) through their whole range, the camera falling into each one's plane on the way, and no tilt may
		// draw a band ( an orbit seen edge-on is a line across the view )
		let edge = { worst: 0, at: '' };
		for ( const bi of [ 1, 2, 3 ] ) {

			const b = bodies[ bi ];
			if ( ! b || ! b.params || ! ( b.params.orbitRadius > 0 ) ) continue;
			const t0 = b.params.orbitTilt;
			for ( let t = - 0.35; t <= 0.351; t += 0.0125 ) {

				b.params.orbitTilt = t;
				const r = draw( - 1 );
				if ( r.worst > edge.worst ) edge = { worst: r.worst, at: `orbit ${ bi } ( r ${ b.params.orbitRadius.toFixed( 0 ) } M ) tilt ${ t.toFixed( 3 ) }, y ${ r.worstY }` };

			}

			b.params.orbitTilt = t0;

		}

		check( 'explore: an orbit seen edge-on from the home system draws no band either, whatever its tilt', edge.worst < 0.5, `widest row ${ ( edge.worst * 100 ).toFixed( 0 ) } % of the width at ${ edge.at }` );
		check( 'explore: a selected orbit the camera sits well inside is still drawn', sel && sel.total > plain.total + 500, sel ? `planet ${ wide } ( r ${ bodies[ wide ].params.orbitRadius.toFixed( 0 ) } M ): ${ sel.total } lit px vs ${ plain.total } without it` : 'no planet with r 100 .. 200 M' );

	}

	check( 'explore: no card at start', app.holo.card.hidden && app.selected < 0, `card hidden ${ app.holo.card.hidden }, selected ${ app.selected }` );

	// hover
	let g = await ringIn( app );
	if ( ! g ) throw new Error( 'explore: no ring to hover' );
	pointer( app, 'pointermove', g.x, g.y );
	const pop = await until( () => ! app.holo.pop.hidden && app.hoverId === g.index, 3000 );
	const name = app._bodyName( app.world.bodies[ g.index ] );
	check( 'explore: hover shows the popup', pop && app.holo.pop.textContent.includes( name ), `hover ${ app.hoverId }/${ g.index }, popup "${ app.holo.pop.textContent }"` );
	pointer( app, 'pointerleave', 5, 5 );
	app.engine.canvas.dispatchEvent( new fr.contentWindow.PointerEvent( 'pointerleave', { bubbles: false } ) );
	await until( () => app.holo.pop.hidden, 2000 );
	check( 'explore: the popup goes when the pointer leaves', app.holo.pop.hidden, `hidden ${ app.holo.pop.hidden }` );

	// click: selected, card, centred
	g = await ringIn( app );
	const gi = g.index;
	await click( app, g.x, g.y );
	await until( () => app.selected === gi, 3000 );
	check( 'explore: a click picks the planet and opens its card', app.selected === gi && ! app.holo.card.hidden && app.holo.card.textContent.includes( app._bodyName( app.world.bodies[ gi ] ) ), `selected ${ app.selected }/${ gi }, card ${ app.holo.card.hidden ? 'hidden' : 'open' }` );
	const off0 = Math.hypot( g.x - fr.contentWindow.innerWidth / 2, g.y - fr.contentWindow.innerHeight / 2 ) / fr.contentWindow.innerHeight;
	await until( () => app._centre && app._centre.aligned, 12000 );
	await wait( 300 );
	const off = offCentre( app );
	check( 'explore: the view turns until the planet is near the centre', off < 0.06, `off centre ${ off0.toFixed( 3 ) } -> ${ off.toFixed( 3 ) } of the height` );
	check( 'explore: the card shows the orbit science', /Orbit/i.test( app.holo.card.textContent ) && /Clock/i.test( app.holo.card.textContent ), app.holo.card.querySelector( '.hc-sci' ) ? 'science strip' : 'none' );

	// Esc closes
	app.engine.canvas.ownerDocument.defaultView.dispatchEvent( new fr.contentWindow.KeyboardEvent( 'keydown', { key: 'Escape', code: 'Escape', bubbles: true } ) );
	await until( () => app.holo.card.hidden, 2000 );
	check( 'explore: Esc closes the card', app.holo.card.hidden && app.selected < 0, `card ${ app.holo.card.hidden ? 'hidden' : 'open' }, selected ${ app.selected }` );

	// O toggles
	key( app, 'KeyO' );
	await until( () => ! app.holoShown && app.holo.el.hidden, 2000 );
	const off1 = ! app.holoShown && app.holo.el.hidden && app.ui.$.holo.getAttribute( 'aria-pressed' ) === 'false';
	await wait( 150 );
	key( app, 'KeyO' );
	await until( () => app.holoShown, 2000 );
	check( 'explore: O switches the HUD off and on', off1 && app.holoShown && ! app.holo.el.hidden, `off ${ off1 }, back on ${ app.holoShown }` );
	app.ui.$.holo.click();
	await wait( 100 );
	const btnOff = ! app.holoOn;
	app.ui.$.holo.click();
	check( 'explore: the HUD button toggles it too', btnOff && app.holoOn, `off ${ btnOff }, on ${ app.holoOn }` );
	fr.remove();

}

async function cockpit() {

	const fr = boot( '/index.html?mode=cockpit&prologue=0&scale=0.5' );
	const app = await start( fr, ( a ) => a.cockpit && a._rings.length > 2 );
	if ( ! app ) throw new Error( 'cockpit: app did not start' );
	await wait( 500 );
	// a ring inside the windshield, clear of the screens
	const W = fr.contentWindow.innerWidth, H = fr.contentWindow.innerHeight;
	const poly = app.cockpit.windowPolygon( W, H, app.camera.fov );
	const inside = ( x, y ) => app.cockpit.constructor.inWindow( poly, x, y );
	const ok = ( g ) => inside( g.x, g.y ) && ! app.cockpit._pick( g.x, g.y, W, H ) && g.y < H * 0.6 && g.r < 45 && app.world.bodies[ g.index ].kind === 'planet';
	const first = new Map( app._rings.filter( ok ).map( ( g ) => [ g.index, { ...g } ] ) );
	await wait( 200 );
	const cands = app._rings.filter( ( g ) => ok( g ) && first.has( g.index ) && Math.hypot( g.x - first.get( g.index ).x, g.y - first.get( g.index ).y ) < 6 ).sort( ( a, b ) => b.r - a.r );
	check( 'cockpit: HUD up in the cockpit, rings through the windshield', app.holoShown && cands.length > 0, `shown ${ app.holoShown }, rings in the window ${ cands.length }` );
	if ( ! cands.length ) { fr.remove(); return; }
	// the craft coasts on its orbit: a straight-line guess from its drift misses by the orbit's bend. The same guess over the same
	// time without a click is the yardstick for any push by the centring
	const guess = async ( fn ) => {

		const pa = app.ship.position.clone(), ta = performance.now();
		await wait( 800 );
		const p0 = app.ship.position.clone(), t0 = performance.now();
		const v = p0.clone().sub( pa ).multiplyScalar( 1 / ( t0 - ta ) );
		await fn();
		return app.ship.position.distanceTo( p0.addScaledVector( v, performance.now() - t0 ) );

	};
	const control = await guess( () => wait( 9500 ) );
	const gi = cands[ 0 ].index, g = () => app._rings.find( ( t ) => t.index === gi ) || cands[ 0 ];
	pointer( app, 'pointermove', g().x, g().y );
	await until( () => ! app.holo.pop.hidden, 2000 );
	check( 'cockpit: hover through the windshield shows the popup', ! app.holo.pop.hidden && app.hoverId === gi, `hover ${ app.hoverId }/${ gi }` );
	let off = Infinity, picked = false;
	const pushed = await guess( async () => {

		const t = performance.now();
		await click( app, g().x, g().y );
		picked = await until( () => app.selected === gi, 1500 ) && ! app.holo.card.hidden;
		pointer( app, 'pointermove', 5, 5 );
		await until( () => app._centre && app._centre.aligned, 9000 );
		await wait( 200 );
		off = offCentre( app );
		await wait( Math.max( 0, 9500 - ( performance.now() - t ) ) );

	} );
	check( 'cockpit: a click through the windshield picks the planet and opens its card', picked, `selected ${ app.selected }/${ gi }` );
	check( 'cockpit: the view turns onto the planet, the craft stays on its course', off < 0.08 && pushed < 1.5 * control + 0.01, `off centre ${ off.toFixed( 3 ) } of the height; off a straight course by ${ pushed.toFixed( 4 ) } M, ${ control.toFixed( 4 ) } M with no click` );
	fr.remove();

}

async function embed() {

	const msgs = [];
	const fr = boot( '/index.html?embed=1&mode=cockpit&prologue=0&scale=0.5' );
	window.addEventListener( 'message', ( e ) => { if ( e.source === fr.contentWindow && e.data && e.data.type ) msgs.push( e.data ); } );
	const send = ( d ) => fr.contentWindow.postMessage( d, location.origin );
	await until( () => msgs.some( ( m ) => m.type === 'ramnet:ready' ) );
	send( { type: 'ramnet:resume' } );
	const app = await start( fr, ( a ) => a._rings.length > 1 );
	if ( ! app ) throw new Error( 'embed: app did not start' );
	const skipShown = fr.contentWindow.getComputedStyle( app.ui.$.skip ).display !== 'none';
	app.ui.setSkip( true );
	check( 'embed: the app\'s own Skip button stays hidden', fr.contentWindow.getComputedStyle( app.ui.$.skip ).display === 'none' && ! skipShown, `display ${ fr.contentWindow.getComputedStyle( app.ui.$.skip ).display }` );
	app.ui.setSkip( false );
	check( 'embed: no card at start', app.holo.card.hidden, `card ${ app.holo.card.hidden ? 'hidden' : 'open' }` );
	const planets = app.world.bodies.filter( ( b ) => b.kind === 'planet' );
	const pub = planets[ 0 ].repo.name, cls = planets[ 1 ].repo.name;
	send( { type: 'ramnet:info', projects: [
		{ repo: pub, name: 'Public Station', desc: 'A curated description from the site.', stack: [ 'Rust', 'WebGPU' ], status: 'Shipped last week', branches: [ 'main' ], classified: false, color: '#4fd2ff', links: [ { label: 'Code on GitHub →', href: 'https://github.com/Ramnet-Lab/' + pub }, { label: 'Case study', href: '#work' } ] },
		{ repo: cls, name: 'Black Site', desc: '', stack: [], status: 'Active, clearance required', branches: [], classified: true, color: '#ff3b47', links: [ { label: 'Contact Ramnet Lab →', href: 'https://github.com/Ramnet-Lab' } ] },
	] } );
	await until( () => app.projects.size === 2, 3000 );

	// a select while paused is applied, and the view turns once it resumes
	send( { type: 'ramnet:pause' } );
	await wait( 150 );
	let from = msgs.length;
	send( { type: 'ramnet:select', repo: pub } );
	await wait( 300 );
	const openPaused = ! app.holo.card.hidden && app._cardName === pub;
	send( { type: 'ramnet:resume' } );
	await until( () => app._centre && app._centre.aligned, 14000 );
	await wait( 300 );
	const off = offCentre( app );
	const card = app.holo.card;
	check( 'embed: ramnet:select ( sent while paused ) opens the card in the cockpit and centres the planet', openPaused && off < 0.08 && app.mode === 'cockpit', `open while paused ${ openPaused }, off centre ${ off.toFixed( 3 ) }` );
	check( 'embed: the card shows the site\'s project info', card.textContent.includes( 'Public Station' ) && card.textContent.includes( 'A curated description from the site.' ) && card.textContent.includes( 'WebGPU' ) && card.textContent.includes( 'Shipped last week' ), card.textContent.replace( /\s+/g, ' ' ).slice( 0, 160 ) );
	const ext = card.querySelector( 'a[target=_blank]' );
	check( 'embed: external links open in a new tab', ext && ext.getAttribute( 'rel' ) === 'noopener' && ext.href.startsWith( 'https://github.com/' ), ext ? ext.outerHTML.slice( 0, 120 ) : 'none' );
	check( 'embed: a host select is not echoed as ramnet:selected', ! msgs.slice( from ).some( ( m ) => m.type === 'ramnet:selected' ), msgs.slice( from ).map( ( m ) => m.type ).join( ',' ) );

	// # link
	from = msgs.length;
	card.querySelector( 'a[data-nav]' ).click();
	await wait( 200 );
	const nav = msgs.slice( from ).find( ( m ) => m.type === 'ramnet:nav' );
	check( 'embed: a # link in the card posts ramnet:nav', nav && nav.href === '#work', nav ? JSON.stringify( nav ) : msgs.slice( from ).map( ( m ) => m.type ).join( ',' ) );

	// classified
	send( { type: 'ramnet:select', repo: cls } );
	await until( () => app._cardName === cls, 3000 );
	check( 'embed: a classified project shows redaction bars, the stamp, its status and the contact link', card.classList.contains( 'classified' ) && card.querySelectorAll( '.hc-bars i' ).length >= 3 && /classified/i.test( card.querySelector( '.hc-stamp' )?.textContent || '' )
		&& card.textContent.includes( 'clearance required' ) && card.textContent.includes( 'Contact Ramnet Lab' ) && ! card.querySelector( '.hc-d' ), card.textContent.replace( /\s+/g, ' ' ).slice( 0, 160 ) );

	// a pick in the view posts selected; closing posts deselected
	const g = app._rings.find( ( t ) => t.index !== app.selected );
	from = msgs.length;
	app.selectByName( app._bodyName( app.world.bodies[ g.index ] ) );
	await wait( 150 );
	const sel = msgs.slice( from ).find( ( m ) => m.type === 'ramnet:selected' );
	check( 'embed: a pick in the view posts ramnet:selected', sel && sel.repo === app._bodyName( app.world.bodies[ g.index ] ), sel ? sel.repo : 'none' );
	from = msgs.length;
	card.querySelector( '[data-act=close]' ).click();
	await wait( 200 );
	check( 'embed: closing the card posts ramnet:deselected', card.hidden && msgs.slice( from ).some( ( m ) => m.type === 'ramnet:deselected' ), msgs.slice( from ).map( ( m ) => m.type ).join( ',' ) );
	fr.remove();

}

async function opening() {

	const fr = boot( '/index.html?mode=explore&scale=0.5' );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'opening: app did not start' );
	let seen = false;
	for ( let i = 0; i < 20; i ++ ) { if ( app.holo.visible || app.holoShown ) seen = true; await wait( 50 ); }
	check( 'opening: no HUD while the opening plays', app._prologue && ! seen && app.holo.el.hidden, `prologue ${ !! app._prologue }, seen ${ seen }` );
	app.skipPrologue();
	await until( () => app.holoShown, 5000 );
	check( 'opening: the HUD comes up once it is over', app.holoShown && ! app.holo.el.hidden, `shown ${ app.holoShown }` );
	fr.remove();

}

try {

	await explore();
	await cockpit();
	await embed();
	await opening();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
