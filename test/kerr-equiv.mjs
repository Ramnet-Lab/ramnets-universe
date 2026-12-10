// Equivalence check for src/physics/kerrCPU.js's scratch-buffer geometry: the reference below is the original
// allocating dual-number code, built from the module's own exported dual ops. Every result must match bit for bit
// ( Object.is, so even the sign of a zero ) over random points, both charts and several spins.
// Usage: node test/kerr-equiv.mjs
import * as K from '../src/physics/kerrCPU.js';

const { dConst, dAdd, dSub, dMul, dScale, dDiv, dSqrt } = K;

function geomRef( P, par ) {

	const a = par.spin;
	const X = [ P[ 0 ], 1, 0, 0 ], Y = [ P[ 1 ], 0, 1, 0 ], Z = [ P[ 2 ], 0, 0, 1 ];
	const ZZ = dMul( Z, Z );
	const w = dSub( dAdd( dAdd( dMul( X, X ), dMul( Y, Y ) ), ZZ ), dConst( a * a ) );
	const r2 = dScale( dAdd( w, dSqrt( dAdd( dMul( w, w ), dScale( ZZ, 4 * a * a ) ) ) ), 0.5 );
	const r = dSqrt( r2 );
	const f = dDiv( dScale( dMul( r2, r ), 2 ), dAdd( dMul( r2, r2 ), dScale( ZZ, a * a ) ) );
	const inv = dDiv( dConst( 1 ), dAdd( r2, dConst( a * a ) ) );
	const s = par.chart === 'in' ? 1 : - 1, al = s * a;
	return {
		r, f,
		lx: dScale( dMul( dAdd( dMul( r, X ), dScale( Y, al ) ), inv ), s ),
		ly: dScale( dMul( dSub( dMul( r, Y ), dScale( X, al ) ), inv ), s ),
		lz: dScale( dDiv( Z, r ), s ),
	};

}

function rhsRef( P, p, pt, par ) {

	const g = geomRef( P, par );
	const l = [ g.lx[ 0 ], g.ly[ 0 ], g.lz[ 0 ] ];
	const L = - pt + p[ 0 ] * l[ 0 ] + p[ 1 ] * l[ 1 ] + p[ 2 ] * l[ 2 ];
	const f = g.f[ 0 ];
	const dP = [ 0, 1, 2 ].map( ( i ) => p[ i ] - f * L * l[ i ] );
	const dp = [ 1, 2, 3 ].map( ( k ) => { const dL = p[ 0 ] * g.lx[ k ] + p[ 1 ] * g.ly[ k ] + p[ 2 ] * g.lz[ k ]; return 0.5 * ( L * L * g.f[ k ] + 2 * f * L * dL ); } );
	return { dP, dp };

}

let seed = 12345;
const rnd = () => { seed = ( seed * 1103515245 + 12345 ) >>> 0; return seed / 4294967296; };
let n = 0, bad = 0;
const same = ( a, b, what ) => { n ++; if ( ! Object.is( a, b ) ) { bad ++; if ( bad < 10 ) console.log( 'MISMATCH', what, a, b ); } };

for ( const spin of [ 0, 0.3, 0.9, 0.998, - 0.5 ] ) for ( const chart of [ 'in', 'out' ] ) {

	const par = K.deriveParams( spin, 22, 9000, chart );
	for ( let i = 0; i < 4000; i ++ ) {

		const R = i % 10 === 0 ? 0 : Math.exp( rnd() * 8 - 2 );
		const P = i % 50 === 1 ? [ 0, 0, 0 ] : i % 7 === 0 ? [ R * ( rnd() - 0.5 ), - R * ( rnd() - 0.5 ), 0 ] : [ R * ( rnd() * 2 - 1 ), R * ( rnd() * 2 - 1 ), R * ( rnd() * 2 - 1 ) ];
		const p = [ rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1 ], pt = - 1 - rnd();
		const g = geomRef( P, par );
		same( K.metricF( P, par ), g.f[ 0 ], 'metricF' );
		const l = K.nullVector( P, par );
		same( l[ 0 ], g.lx[ 0 ], 'lx' ); same( l[ 1 ], g.ly[ 0 ], 'ly' ); same( l[ 2 ], g.lz[ 0 ], 'lz' );
		const a = K.rhs( P, p, pt, par ), b = rhsRef( P, p, pt, par );
		for ( let k = 0; k < 3; k ++ ) { same( a.dP[ k ], b.dP[ k ], 'dP' ); same( a.dp[ k ], b.dp[ k ], 'dp' ); }

	}

}

console.log( `kerr-equiv: ${ n } values, ${ bad } mismatches` );
process.exit( bad ? 1 : 0 );
