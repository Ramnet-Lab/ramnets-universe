// Gravitational anomalies: wormholes as nav targets and the instant jumps. Run: node test/run.mjs anomalies
//   opening    during the opening no jump starts: app.anomalies.jump, the WORLDS screen's JUMP and the galaxy chart's Jump are off
//   list       app.anomalies.list() holds this system's wormholes and every black-hole system ( the stable 5 %, home included )
//   select     a wormhole is selectable like a planet: its card ( Wormhole to <login>, the system beyond, the nav buttons, Jump now ),
//              the orbit game's target, the NAV marker, a HUD ring click, the WORLDS screen's ANOMALIES row and TARGET pill
//   jumps      JUMP on the WORLDS screen and in the galaxy chart's tab start the transit at once ( no flight ), none during a jump
//   autopilot  the card's autopilot button flies the craft into a nearby wormhole's throat, which takes the jump
import { isHoleLogin, HOME_LOGIN } from '../src/data/seed.js';

const checks = []; window.__checks = checks;
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };

async function boot( query ) {

	const fr = document.createElement( 'iframe' );
	fr.src = '/index.html?' + query;
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; }, 120000 );
	return { fr, app };

}

async function openingCase() {

	const { fr, app } = await boot( 'mode=cockpit&scale=0.5&dpr=1' );
	if ( ! app ) { check( 'opening: boots', false, '' ); return; }
	await until( () => app.prologuePhase === 'drift', 30000 );
	const login = app.world.login, dest = 'karpathy';
	const api = app.anomalies && typeof app.anomalies.list === 'function' && typeof app.anomalies.jump === 'function' && typeof app.anomalies.target === 'function';
	check( 'api: app.anomalies has list, jump and target', api, Object.keys( app.anomalies || {} ).join( ',' ) );
	const r = app.anomalies.jump( dest );
	await wait( 300 );
	check( 'opening: app.anomalies.jump does nothing during the opening', r === false && ! app._travel && app.world.isPrologue && !! app._prologue && app.world.login === login, `returned ${ r }, travel ${ !! app._travel }, login ${ app.world.login }` );
	const w = app.cockpit.screens.worlds;
	w.setTab( 'anomalies' );
	await until( () => w.aRows.some( ( x ) => x.a ), 3000 );
	const h = w.aRows.find( ( x ) => x.a && x.a.kind === 'hole' && ! x.a.here );
	const c = h && w.anomalyCenter( h.a.login, 'jump', 'hole' );
	const hit = c ? w.hit( c.u, c.v ) : 'no row';
	check( 'opening: the WORLDS screen is locked, its JUMP gives nothing', w.locked && hit === null && ! app._travel, `locked ${ w.locked }, hit ${ JSON.stringify( hit ) }` );
	const ch = app.ui.chart;
	ch.setTab( 'anomalies' );
	const btns = [ ...ch.el.querySelectorAll( '[data-jump]' ) ];
	check( 'opening: the galaxy chart\'s Jump buttons are disabled and a jump is refused', btns.length > 0 && btns.every( ( b ) => b.disabled ) && ch.jump( dest ) === false && ! app._travel, `${ btns.length } buttons, ${ btns.filter( ( b ) => b.disabled ).length } disabled` );
	ch.setTab( 'accounts' );
	fr.remove();

}

const shot = async ( app ) => app.world.bodies.findIndex( ( b ) => b.kind === 'wormhole' && ! b.prologue );

async function mainCase() {

	const { fr, app } = await boot( 'mode=cockpit&prologue=0&scale=0.5&dpr=1' );
	if ( ! app ) { check( 'main: boots', false, '' ); return; }
	await until( () => ! app._prologue && app.flight.state === 'flying', 20000 );
	const ck = app.cockpit, nav = ck.screens.nav, worlds = ck.screens.worlds, card = app.holo.card;
	const sel = () => app.selected >= 0 ? app.world.bodies[ app.selected ] : null;

	// the list
	const wormLogins = app.world.bodies.filter( ( b ) => b.kind === 'wormhole' && ! b.prologue ).map( ( b ) => b.login ).sort();
	let L = app.anomalies.list();
	const lw = L.filter( ( a ) => a.kind === 'wormhole' ), lh = L.filter( ( a ) => a.kind === 'hole' );
	check( 'list: this system\'s wormholes, nearest first, with their distance', lw.map( ( a ) => a.login ).sort().join() === wormLogins.join() && lw.length > 0 && lw.every( ( a, i ) => a.distanceM > 0 && ( ! i || a.distanceM >= lw[ i - 1 ].distanceM ) ), `${ lw.length } of ${ wormLogins.length }` );
	const expectHoles = ( ) => new Set( [ ...app.galaxy.accounts.keys(), HOME_LOGIN ].filter( isHoleLogin ) );
	check( 'list: every black-hole system the galaxy knows, home included', lh.length === expectHoles().size && lh.some( ( a ) => a.login === HOME_LOGIN && a.home && a.here ) && lh.every( ( a ) => isHoleLogin( a.login ) && Number.isFinite( a.size ) && a.name === a.login ), `${ lh.length } holes, expected ${ expectHoles().size }` );
	await app.galaxy.ensureFull().catch( () => {} );
	await wait( 300 );
	L = app.anomalies.list();
	const nAcc = app.galaxy.accounts.size, nh = L.filter( ( a ) => a.kind === 'hole' ).length;
	check( 'list: the whole galaxy\'s holes are its stable 5 %', nAcc > 200 && nh === expectHoles().size && nh / nAcc > 0.03 && nh / nAcc < 0.07, `${ nh } of ${ nAcc } systems ( ${ ( 100 * nh / nAcc ).toFixed( 1 ) } % )` );

	// a wormhole selected like a planet: TARGET ( the API ), its card, the orbit target, the NAV marker
	const w0 = lw[ 0 ].login, i0 = app._bodyIndex( w0 );
	check( 'select: app.anomalies.target selects the wormhole and lays in the course', app.anomalies.target( w0 ) && sel() && sel().kind === 'wormhole' && sel().login === w0 && app.course === w0, `selected ${ sel() && sel().kind } ${ sel() && sel().login }, course ${ app.course }` );
	await until( () => ! card.hidden, 3000 );
	await wait( 300 );
	const h3 = card.querySelector( 'h3' ), dest = card.querySelector( '.hc-dest' );
	check( 'select: its card reads "Wormhole to <login>" with the system beyond and the nav buttons', h3 && h3.textContent.trim() === `Wormhole to ${ w0 }` && dest && /Centre/i.test( dest.textContent ) && /Planets/i.test( dest.textContent ) && card.querySelector( '.hc-auto' ) && card.querySelector( '[data-act=jump]' ), `${ h3 && h3.textContent } | ${ dest && dest.textContent.replace( /\s+/g, ' ' ) }` );
	const tgt = await until( () => app.orbit.target && app.orbit.target.index === i0 && app.orbit.target.still, 5000 );
	check( 'select: the wormhole is the orbit game\'s target ( it holds still )', !! tgt, JSON.stringify( app.orbit.target && { name: app.orbit.target.name, still: app.orbit.target.still } ) );
	await wait( 400 );
	check( 'select: the NAV screen marks the wormhole selected', nav.selected === w0 && nav.bodies.some( ( b ) => b.name === w0 && b.worm ), `nav ${ nav.selected }` );
	app.selectByName( null );
	await wait( 300 );
	const w1 = lw[ 1 ] ? lw[ 1 ].login : w0;
	const mu = nav.markerUV( w1 );
	const navHit = mu ? nav.hit( mu.u, mu.v, { now: 1e9 } ) : null;
	if ( navHit ) app._cockpitAction( navHit );
	await wait( 300 );
	check( 'select: a click on its NAV marker selects the wormhole', navHit && navHit.type === 'select' && navHit.name === w1 && sel() && sel().login === w1 && app._cardName === w1, `${ JSON.stringify( navHit ) }, selected ${ sel() && sel().login }` );

	// the WORLDS screen's ANOMALIES tab: a row selects, TARGET lays in the course
	app.selectByName( null );
	app.setCourse( null, true );
	const tc = worlds.tabCenter( 'anomalies' );
	worlds.setTab( 'worlds' );
	worlds.hit( tc.u, tc.v );
	await until( () => worlds.aRows.some( ( r ) => r.a && r.a.kind === 'wormhole' ), 3000 );
	check( 'worlds: the ANOMALIES tab lists the wormholes and the black holes', worlds.tab === 'anomalies' && worlds.aRows.filter( ( r ) => r.a && r.a.kind === 'wormhole' ).length === lw.length && worlds.aRows.filter( ( r ) => r.a && r.a.kind === 'hole' ).length === nh, `tab ${ worlds.tab }, ${ worlds.aRows.length } rows` );
	let c = worlds.anomalyCenter( w1, 'row', 'wormhole' );
	let a = worlds.hit( c.u, c.v );
	app._cockpitAction( a );
	await wait( 200 );
	check( 'worlds: a wormhole row selects it in the app', a && a.type === 'select' && sel() && sel().login === w1, JSON.stringify( a ) );
	c = worlds.anomalyCenter( w0, 'target', 'wormhole' );
	a = worlds.hit( c.u, c.v );
	app._cockpitAction( a );
	await wait( 200 );
	check( 'worlds: TARGET selects the wormhole and lays in the course', a && a.type === 'target' && sel() && sel().login === w0 && app.course === w0, `${ JSON.stringify( a ) }, course ${ app.course }` );
	const far = await until( () => worlds.aRows.length > 40 && worlds.aContentH > 448, 2000 );
	const before = worlds.aScroll;
	worlds.wheel( 400 );
	check( 'worlds: the list scrolls', ! far || worlds.aScroll > before, `${ before } -> ${ worlds.aScroll } of ${ worlds.aContentH }` );

	// JUMP on the WORLDS screen: a black hole elsewhere, at once
	const hole = worlds.aRows.find( ( r ) => r.a && r.a.kind === 'hole' && ! r.a.here && app.world.hasSystem( r.a.login ) ) || worlds.aRows.find( ( r ) => r.a && r.a.kind === 'hole' && ! r.a.here );
	c = worlds.anomalyCenter( hole.a.login, 'jump', 'hole' );
	a = worlds.hit( c.u, c.v );
	const f0 = app.engine.frame;
	app._cockpitAction( a );
	const started = !! app._travel && app._travel.login === hole.a.login && app.engine.frame === f0; // in the click's own turn
	const during = app.anomalies.jump( w0 );
	const t0 = performance.now();
	const arrived = await until( () => ! app._travel && app.world.login === hole.a.login, 90000 );
	check( 'jumps: JUMP on the WORLDS screen starts the transit at once, no flight', a && a.type === 'jump' && started, `${ JSON.stringify( a ) }, travel ${ started }` );
	check( 'jumps: no second jump while one is under way', during === false, `returned ${ during }` );
	check( 'jumps: it arrives in the black-hole system', !! arrived && app.world.center.kind === 'hole' && app.travelPhases.join() === 'dive,throat,emerge,done', `login ${ app.world.login }, centre ${ app.world.center.kind }, ${ ( ( performance.now() - t0 ) / 1000 ).toFixed( 1 ) } s, ${ app.travelPhases.join() }` );

	// Jump in the galaxy chart's tab: home again
	app.ui.openChart();
	await wait( 300 );
	const ch = app.ui.chart;
	ch.setTab( 'anomalies' );
	await wait( 200 );
	const rowHome = ch.el.querySelector( `.an-row[data-l="${ HOME_LOGIN }"][data-k="hole"] [data-jump]` );
	rowHome && rowHome.click();
	const gStarted = !! app._travel && app._travel.login === HOME_LOGIN;
	const closed = app.ui.mode !== 'galaxy';
	const home = await until( () => ! app._travel && app.world.login === HOME_LOGIN, 90000 );
	check( 'jumps: Jump in the galaxy chart\'s anomalies tab closes the chart and jumps at once', !! rowHome && ! rowHome.disabled && gStarted && closed && !! home, `button ${ !! rowHome }, started ${ gStarted }, chart closed ${ closed }, login ${ app.world.login }` );

	// the autopilot into a nearby wormhole's throat takes the jump
	await until( () => app.flight.state === 'flying' && app.mode === 'cockpit', 5000 );
	const wi = await shot( app ), wb = app.world.bodies[ wi ], wl = wb.login;
	const p = wb.position.clone(), d = p.clone().normalize();
	app.flight.setPose( { world: [ p.x - d.x * 30, p.y - d.y * 30, p.z - d.z * 30 ], beta: 0, dir: [ d.x, d.y, d.z ] } );
	await wait( 300 );
	// near it the wormhole has an image: a click on its HUD ring ( the view turned onto it first ) selects it
	app.selectByName( null );
	app._centreOn( wi );
	const ring = await until( () => app._centre && app._centre.aligned && app._rings.find( ( t ) => t.index === wi ), 15000 );
	app._centre = null;
	if ( ring ) await app._sceneTap( ring.x, ring.y, false );
	await wait( 300 );
	check( 'select: a click on the wormhole\'s HUD ring selects it', ring && sel() && sel().login === wl, ring ? `ring at ${ ring.x.toFixed( 0 ) }, ${ ring.y.toFixed( 0 ) }; selected ${ sel() && sel().login }` : 'no ring for the wormhole' );
	app.selectByName( wl );
	await until( () => ! card.hidden && card.querySelector( '.hc-auto' ) && app.orbit.target && app.orbit.target.index === wi, 5000 );
	const phases = new Set();
	const watch = setInterval( () => { const ap = app.orbit.autopilot; if ( ap.active ) phases.add( ap.phase ); }, 50 );
	card.querySelector( '.hc-auto' ).click();
	const engaged = await until( () => app.orbit.autopilot.active && app.orbit.autopilot.kind === 'transfer', 8000 );
	const jumped = await until( () => app._travel && app._travel.login === wl, 120000 );
	clearInterval( watch );
	const there = await until( () => ! app._travel && app.world.login === wl, 90000 );
	check( 'autopilot: the card\'s autopilot button flies into the wormhole\'s throat and the jump follows', !! engaged && !! jumped && !! there, `engaged ${ !! engaged }, phases ${ [ ...phases ].join( ',' ) }, jumped ${ !! jumped }, login ${ app.world.login }` );
	fr.remove();

}

try {

	await openingCase();
	await mainCase();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
