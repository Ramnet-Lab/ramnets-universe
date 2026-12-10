// A page for looking at the science instruments without the station: the deck on a stand-in app built from the bundled data.
// Query: sys=<login> ( a system from the graph, default home ), target=<repo name | centre | worm:<login> | far:<login>>,
// band=<VIS|NIR|...> ( spectrum ), eo=<VIS|NIR|TIR>, offline=1 ( no GitHub fetches ), t=<seconds> ( the orbits' time ).
// The canvases answer the mouse like the station's quads ( hover, click, wheel ). window.__deck, window.__ready.
import { indexGraph } from '../src/data/galaxy.js';
import { ScienceDeck } from '../src/science/ScienceDeck.js';
import { setFetch } from '../src/science/RepoData.js';
import { ready } from '../src/cockpit/screens/theme.js';
import { fakeApp } from './science-fake-app.js';

const q = new URLSearchParams( location.search );
if ( q.get( 'offline' ) ) setFetch( async () => new Response( 'offline', { status: 404 } ) );
if ( q.get( 'fixture' ) ) {

	// canned GitHub answers for the screenshots: languages, a package.json, releases
	setFetch( async ( url ) => {

		if ( /\/languages$/.test( url ) ) return new Response( JSON.stringify( { TypeScript: 52000, JavaScript: 21000, Python: 9000, CSS: 3000 } ), { headers: { 'x-ratelimit-remaining': '50' } } );
		if ( /package\.json$/.test( url ) ) return new Response( JSON.stringify( { dependencies: { react: '^18', three: '^0.160', zod: '^3', openai: '^4', express: '^4' }, devDependencies: { vite: '^5', typescript: '^5', eslint: '^8' } } ) );
		if ( /releases/.test( url ) ) return new Response( JSON.stringify( [ 0, 14, 28, 42, 56 ].map( ( d, i ) => ( { tag_name: 'v1.' + ( 4 - i ), published_at: new Date( Date.UTC( 2026, 11, 1 ) - d * 864e5 ).toISOString() } ) ) ) );
		return new Response( '', { status: 404 } );

	} );

}

const home = await ( await fetch( '/data/home.json' ) ).json();
const galaxy = indexGraph( await ( await fetch( '/data/graph.json' ) ).json() );
const app = fakeApp( { login: q.get( 'sys' ), home, galaxy, t: Number( q.get( 't' ) || 0 ) } );
const deck = new ScienceDeck( app );
window.__deck = deck;
window.__app = app;
await ready;

const order = [ [ 'spectrum', 'left' ], [ 'radio', 'left' ], [ 'target', 'left' ], [ 'eoir', 'right' ] ];
for ( const [ k, col ] of order ) {

	const s = deck.screens[ k ];
	s.canvas.style.width = s.width + 'px';
	s.canvas.style.height = s.height + 'px';
	s.canvas.id = k;
	document.getElementById( col ).appendChild( s.canvas );
	const uv = ( e ) => { const r = s.canvas.getBoundingClientRect(); return [ ( e.clientX - r.left ) / r.width, ( e.clientY - r.top ) / r.height ]; };
	s.canvas.addEventListener( 'pointermove', ( e ) => s.hover( ...uv( e ) ) );
	s.canvas.addEventListener( 'pointerleave', () => s.hover( - 1, - 1 ) );
	s.canvas.addEventListener( 'click', ( e ) => { const a = s.hit( ...uv( e ) ); if ( a ) console.log( 'action', JSON.stringify( a ) ); } );
	s.canvas.addEventListener( 'wheel', ( e ) => { e.preventDefault(); s.wheel( e.deltaY ); }, { passive: false } );

}

deck.setActive( true );
const tgt = q.get( 'target' );
let time = Number( q.get( 't' ) || 0 );
let last = performance.now();
function frame() {

	const now = performance.now(), dt = Math.min( 0.1, ( now - last ) / 1000 );
	last = now;
	time += dt;
	app.place( time );
	deck.update( dt );
	for ( const k in deck.screens ) deck.screens[ k ].draw();
	requestAnimationFrame( frame );

}

deck.update( 1 );
if ( tgt ) {

	const key = tgt === 'centre' ? 'centre' : /^(worm|far):/.test( tgt ) ? tgt.replace( /^worm:/, 'wormhole:' ) : deck.sky.byKey.has( 'planet:' + tgt ) ? 'planet:' + tgt : 'fork:' + tgt;
	deck.sky.pick( key );

}

if ( q.get( 'band' ) ) deck.screens.spectrum.setBand( q.get( 'band' ) );
if ( q.get( 'eo' ) ) deck.screens.eoir.band = q.get( 'eo' );
frame();
setTimeout( () => { window.__ready = true; }, Number( q.get( 'settle' ) || 1500 ) );
