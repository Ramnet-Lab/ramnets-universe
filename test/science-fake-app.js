// A stand-in for the App, enough for the science instruments: world ( bodies, center, login, layout ), galaxy ( the bundled graph ),
// ship ( position, quaternion ), flight ( speedC ), selected / course, and the public methods the deck calls, recorded in calls.
// fakeApp( { login, home, galaxy } ): home is public/data/home.json, galaxy indexGraph( graph.json ). login null: the home system.

import { centerOf, orbitLayout, bodyParams, planSystem, isHoleLogin } from '../src/data/seed.js';
import { planetOf } from '../src/data/galaxy.js';

const vec = ( x, y, z ) => ( { x, y, z, distanceTo( o ) { return Math.hypot( this.x - o.x, this.y - o.y, this.z - o.z ); } } );

export function fakeApp( { login = null, home, galaxy, t = 0 } ) {

	const HOME = 'Ramnet-Lab';
	const L0 = login || HOME;
	let planets, forks, account;
	if ( L0 === HOME ) {

		planets = home.repos.filter( ( r ) => ! r.fork );
		forks = home.repos.filter( ( r ) => r.fork );
		account = galaxy.accounts.get( HOME );

	} else {

		const sys = galaxy.system( L0 );
		planets = sys.planets.filter( ( p ) => ! p.fork ).slice( 0, 24 );
		forks = sys.planets.filter( ( p ) => p.fork ).slice( 0, 6 );
		account = sys.account;

	}

	const center = centerOf( L0, account, L0 === HOME ? null : planets );
	const layout = orbitLayout( L0, planets.length, forks.length, center );
	const [ pp, pf ] = planSystem( planets, forks );
	const bodies = [];
	const add = ( kind, repo, params ) => bodies.push( { index: bodies.length, kind, repo, params, radius: params.radius, position: vec( 0, 0, 0 ) } );
	planets.forEach( ( r, i ) => add( 'planet', r, bodyParams( r, i, 'planet', planets.length, pp[ i ], layout.planets[ i ] ) ) );
	forks.forEach( ( r, i ) => add( 'fork', r, bodyParams( r, i, 'fork', forks.length, pf[ i ], layout.forks[ i ] ) ) );
	const sys = galaxy.system( L0 );
	const worms = sys ? sys.wormholes.slice( 0, 4 ) : [];
	worms.forEach( ( l, i ) => bodies.push( { index: bodies.length, kind: 'wormhole', login: l, params: { orbitRadius: layout.outer * 1.5, orbitTilt: 0.1, orbitPhase: i * 1.7, radius: 3 }, radius: 3, position: vec( 0, 0, 0 ) } ) );

	const place = ( time ) => {

		for ( const b of bodies ) {

			const p = b.params, r = p.orbitRadius, a = p.orbitPhase + time / ( Math.pow( r, 1.5 ) + 0.3 );
			b.position.x = r * Math.cos( a ); b.position.z = r * Math.sin( a ); b.position.y = r * Math.sin( a ) * Math.sin( p.orbitTilt );

		}

	};
	place( t );

	const app = {
		calls: [],
		world: { login: L0, bodies, center, layout, isPrologue: false, repoTotal: planets.length + forks.length },
		galaxy,
		ship: { position: vec( 0, 4, 40 ), quaternion: { x: 0, y: 0, z: 0, w: 1 } },
		flight: { speedC: 0.02 },
		selected: - 1,
		course: null,
		timeWarp: null,
		place,
		selectByName( name ) { app.calls.push( [ 'selectByName', name ] ); app.selected = name ? bodies.findIndex( ( b ) => ( b.repo && b.repo.name === name ) || b.login === name ) : - 1; },
		setCourse( name ) { app.calls.push( [ 'setCourse', name ] ); app.course = name; },
		anomalies: {
			list: () => [ ...worms.map( ( l ) => ( { kind: 'wormhole', login: l, name: l } ) ), ...[ ...galaxy.accounts.keys() ].filter( isHoleLogin ).slice( 0, 12 ).map( ( l ) => ( { kind: 'hole', login: l, name: l, size: Math.min( 1, Math.log10( 1 + ( galaxy.accounts.get( l ).fw || 0 ) ) / 5.5 ), here: l === L0, home: l === HOME } ) ) ],
			target: ( name ) => { app.calls.push( [ 'anomalies.target', name ] ); app.selectByName( name ); app.setCourse( name ); return true; },
		},
	};
	return app;

}

export { planetOf };
