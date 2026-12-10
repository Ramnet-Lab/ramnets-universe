// Wormhole routes through the galaxy. A system's wormholes are exactly the throats World builds for it ( galaxy.system( login )
// .wormholes, its most-followed charted follows, MAX_WORMHOLES of them ), so a route found here is one the craft can fly hop by hop.

export const MAX_HOPS = 12;

// the wormholes of a system, as World builds them ( unique, not itself ): [] when the galaxy does not know it
export function linksOf( galaxy, login ) {

	const sys = galaxy && login ? galaxy.system( login ) : null;
	if ( ! sys || ! sys.wormholes ) return [];
	return [ ...new Set( sys.wormholes ) ].filter( ( l ) => l !== login ).slice( 0, 8 );

}

// the shortest wormhole route from one system to another: [ from, hop, ..., to ], [ from ] when they are the same, null when none
// within MAX_HOPS. A breadth-first search over linksOf, its adjacency cached per galaxy size ( the full graph's merge changes it )
export function routeTo( galaxy, from, to ) {

	if ( ! galaxy || ! from || ! to ) return null;
	if ( from === to ) return [ from ];
	const key = ( galaxy.accounts ? galaxy.accounts.size : 0 ) + ':' + ( galaxy.full ? 1 : 0 );
	if ( ! galaxy._routeAdj || galaxy._routeAdj.key !== key ) galaxy._routeAdj = { key, m: new Map() };
	const adj = galaxy._routeAdj.m;
	const next = ( l ) => { let a = adj.get( l ); if ( ! a ) { a = linksOf( galaxy, l ); adj.set( l, a ); } return a; };
	const prev = new Map( [ [ from, null ] ] );
	let front = [ from ];
	for ( let d = 0; d < MAX_HOPS && front.length; d ++ ) {

		const nf = [];
		for ( const l of front ) for ( const n of next( l ) ) {

			if ( prev.has( n ) ) continue;
			prev.set( n, l );
			if ( n === to ) {

				const path = [ to ];
				for ( let p = l; p; p = prev.get( p ) ) path.push( p );
				return path.reverse();

			}

			nf.push( n );

		}

		front = nf;

	}

	return null;

}
