// Galaxy courses and jumps from the console and the chart. Run: node test/run.mjs galaxy-jump
//   route     data/route.js: the shortest route over the wormholes World builds, null when none, [ here ] for here
//   links     any system picked on the chart shows its own wormholes and the route from here; its card shows with the holo HUD on
//             ( the cockpit's default ), and says so while the full galaxy is still charting
//   course    Set course: app.courseSystem / courseRoute, the first throat as the NAV course, the galaxy screen's route and the
//             NAV screen's course line
//   jump      the galaxy screen's JUMP chains through every hop to the destination, then the course clears and the chart
//             draws the new system's links
//   clear     CLEAR drops the course and the NAV course it laid in
import { routeTo, linksOf } from '../src/data/route.js';

const checks = []; window.__checks = checks;
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };

function routeCase() {

	// a small graph: a > b > c > d, e alone
	const W = { a: [ 'b', 'e2' ], b: [ 'c', 'a' ], c: [ 'd' ], d: [], e: [] };
	const g = { accounts: new Map( Object.keys( W ).map( ( k ) => [ k, {} ] ) ), full: true, system: ( l ) => W[ l ] ? { wormholes: W[ l ] } : null };
	check( 'route: shortest path through the wormholes', JSON.stringify( routeTo( g, 'a', 'd' ) ) === '["a","b","c","d"]', JSON.stringify( routeTo( g, 'a', 'd' ) ) );
	check( 'route: none to a system no wormhole reaches, [ here ] for here', routeTo( g, 'a', 'e' ) === null && JSON.stringify( routeTo( g, 'c', 'c' ) ) === '["c"]', '' );

}

async function run() {

	routeCase();
	const fr = document.createElement( 'iframe' );
	fr.src = '/index.html?prologue=0&mode=cockpit&scale=0.5&dpr=1';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; }, 120000 );
	if ( ! app ) { check( 'boots', false, '' ); return; }
	const g = app.galaxy, ui = app.ui, ch = ui.chart, sc = app.cockpit.screens;
	await g.ensureFull();
	const here = app.world.login;

	// a system two jumps out
	const near = linksOf( g, here );
	let dest = null, mid = null;
	for ( const l of near ) { const f = linksOf( g, l ).find( ( x ) => x !== here && ! near.includes( x ) ); if ( f ) { dest = f; mid = l; break; } }
	const r = routeTo( g, here, dest );
	check( 'route: real galaxy, every hop is a wormhole of the one before', r && r.length === 3 && r.every( ( l, i ) => ! i || linksOf( g, r[ i - 1 ] ).includes( l ) ), JSON.stringify( r ) );

	// links: the chart's card for another system
	ui.openChart();
	await wait( 300 );
	ch.select( dest );
	const card = ch.$card;
	const shown = getComputedStyle( card ).display !== 'none' && ! card.hidden;
	check( 'links: the card shows with the holo HUD on ( Jump reachable from the console )', app.holoOn && shown, `holo ${ app.holoOn }, display ${ getComputedStyle( card ).display }` );
	const sel = ch._selInfo();
	check( 'links: the picked system\'s own wormholes and the route from here', sel.links.length > 0 && JSON.stringify( sel.links ) === JSON.stringify( linksOf( g, dest ) ) && JSON.stringify( sel.route ) === JSON.stringify( r ) && card.textContent.includes( '2 jumps through wormholes' ) && card.querySelectorAll( '.route li' ).length === 3, `${ sel.links.length } links, ${ card.textContent.replace( /\s+/g, ' ' ).slice( 0, 90 ) }` );
	g.full = false; ch.select( dest ); const charting = !! card.querySelector( '.charting' ); g.full = true; ch.select( dest );
	check( 'links: a loading state while the full galaxy charts', charting && ! card.querySelector( '.charting' ), '' );

	// course
	card.querySelector( '[data-course]' ).click();
	await wait( 600 );
	check( 'course: Set course lays the route in as shared state', app.courseSystem === dest && JSON.stringify( app.courseRoute ) === JSON.stringify( r ) && ! app.courseDirect, `${ app.courseSystem } ${ JSON.stringify( app.courseRoute ) }` );
	check( 'course: the first throat is the NAV course ( orbit target, autopilot can fly it )', app.course === mid && sc.nav.course === mid && app.orbit && app.selected >= 0 && app.world.bodies[ app.selected ].login === mid, `course ${ app.course }, nav ${ sc.nav.course }` );
	check( 'course: the chart card says so and offers Jump and Clear', card.textContent.includes( 'Course set' ) && !! card.querySelector( '[data-cjump]' ) && !! card.querySelector( '[data-uncourse]' ), card.textContent.replace( /\s+/g, ' ' ).slice( 0, 90 ) );
	ui._toggleGalaxy( false );
	await until( () => sc.galaxy.g.course && sc.galaxy.g.course.dest === dest, 3000 );
	const gc = sc.galaxy.g.course;
	check( 'course: the galaxy screen shows the route and the destination\'s links', gc && gc.route.join() === r.join() && gc.links > 0 && gc.canJump, JSON.stringify( gc ) );
	check( 'course: the NAV screen\'s course line names the destination', sc.nav.galaxyCourse && sc.nav.galaxyCourse.dest === dest && sc.nav.galaxyCourse.hops === 2, JSON.stringify( sc.nav.galaxyCourse ) );

	// jump: the screen's JUMP button
	const hit = sc.galaxy.hit( 79 / 150, 77 / 86 );
	check( 'jump: the JUMP button on the galaxy screen', hit && hit.type === 'courseJump', JSON.stringify( hit ) );
	check( 'jump: CLEAR and chart on the same line', ( sc.galaxy.hit( 125 / 150, 77 / 86 ) || {} ).type === 'courseClear' && ( sc.galaxy.hit( 20 / 150, 77 / 86 ) || {} ).type === 'chart' && sc.galaxy.hit( 0.5, 0.4 ) === null, '' );
	const t0 = performance.now();
	app._cockpitAction( hit );
	const arrived = await until( () => app.world.login === dest && ! app._travel && ! app.courseSystem, 150000 );
	check( 'jump: chains through every hop to the destination, then the course clears', arrived && ! app.course, `at ${ app.world.login }, course ${ app.courseSystem }, ${ ( ( performance.now() - t0 ) / 1000 ).toFixed( 1 ) } s` );
	ui.openChart();
	await wait( 300 );
	check( 'jump: the chart now draws the new system\'s links as here', ch._state().here === dest && ch._hereLinks && ch._hereLinks.join() === linksOf( g, dest ).join(), `${ ch._state().here }` );
	ui._toggleGalaxy( false );

	// clear
	app.setCourseSystem( linksOf( g, app.world.login )[ 0 ] );
	const hop = app.courseRoute && app.courseRoute[ 1 ];
	const laid = app.course === hop;
	app._cockpitAction( { type: 'courseClear' } );
	await wait( 400 );
	check( 'clear: CLEAR drops the course and the NAV course it laid', laid && ! app.courseSystem && ! app.courseRoute && ! app.course && ! sc.galaxy.g.course, `laid ${ laid }, ${ app.courseSystem } ${ app.course }` );

}

run().catch( ( e ) => check( 'error', false, String( e && e.stack || e ) ) ).finally( () => { window.__result = { checks }; } );
