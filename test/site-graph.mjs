// A stand-in for the site's /graph.json, served at the dev server's root by test/run.mjs: the bundled snapshot plus
// synthetic accounts, so its count differs from the snapshot's and from the home slice's. GET /__test/graph-bump makes
// a new build with more accounts ( the crawler growing the galaxy ) and answers { built, count }.
// GET /__test/graph-mode?fail=N&slow=MS makes the next N requests for /graph.json fail ( 503 ) and the one after them trickle
// in over MS milliseconds ( a slow link ); it answers { built, count } too.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const FIRST = 7000; // synthetic accounts in the first build: about the live site's 8.5k accounts in all
const EXTRA = 300; // more in each later build

export function siteGraph() {

	let base = null;
	let version = 1;
	let body = null;

	function build() {

		base = base || JSON.parse( readFileSync( resolve( root, 'public/data/graph.json' ), 'utf8' ) );
		const accounts = { ...base.accounts };
		for ( let i = 0; i < FIRST + EXTRA * ( version - 1 ); i ++ ) {

			const login = 'site-test-' + i;
			const t = i * 2.399963, r = 0.2 + ( i % 97 ) / 120;
			accounts[ login ] = { login, name: 'Site test ' + i, bio: '', fw: i % 50, fg: 0, rp: 1, org: false, follows: [], top: [], own: [], x: Math.cos( t ) * r, y: Math.sin( t ) * r, z: ( ( i % 13 ) - 6 ) / 60, c: 0 };

		}

		const json = { root: base.root, built: '2026-12-09T00:00:0' + version + 'Z', accounts, repos: base.repos };
		body = gzipSync( JSON.stringify( json ), { level: 1 } );
		return { built: json.built, count: Object.keys( accounts ).length };

	}

	let info = build();
	let fail = 0;
	let slow = 0;
	return {
		name: 'site-graph',
		configureServer( server ) {

			server.middlewares.use( ( req, res, next ) => {

				const url = req.url.split( '?' )[ 0 ];
				if ( url === '/graph.json' ) {

					res.setHeader( 'Content-Type', 'application/json' );
					res.setHeader( 'Cache-Control', 'max-age=600' ); // as GitHub Pages serves it, gzipped
					res.setHeader( 'Content-Encoding', 'gzip' );
					res.setHeader( 'Vary', 'Accept-Encoding' );
					res.setHeader( 'ETag', '"' + info.built + '"' );
					if ( fail > 0 ) { fail --; res.removeHeader( 'Content-Encoding' ); res.setHeader( 'Cache-Control', 'no-store' ); res.statusCode = 503; res.end( 'test failure' ); return; }
					if ( req.headers[ 'if-none-match' ] === '"' + info.built + '"' ) { res.statusCode = 304; res.end(); return; }
					if ( slow > 0 ) {

						const ms = slow, steps = 40, size = Math.ceil( body.length / steps ), b = body;
						slow = 0;
						let i = 0;
						const tick = () => { if ( res.destroyed ) return; res.write( b.subarray( i * size, ( i + 1 ) * size ) ); i ++; if ( i < steps ) setTimeout( tick, ms / steps ); else res.end(); };
						tick();
						return;

					}

					res.end( body );

				} else if ( url === '/__test/graph-bump' ) {

					version ++;
					info = build();
					res.setHeader( 'Content-Type', 'application/json' );
					res.end( JSON.stringify( info ) );

				} else if ( url === '/__test/graph-mode' ) {

					const q = new URL( req.url, 'http://x' ).searchParams;
					fail = Number( q.get( 'fail' ) ) || 0;
					slow = Number( q.get( 'slow' ) ) || 0;
					res.setHeader( 'Content-Type', 'application/json' );
					res.end( JSON.stringify( info ) );

				} else if ( url === '/__test/graph-info' ) {

					res.setHeader( 'Content-Type', 'application/json' );
					res.end( JSON.stringify( info ) );

				} else next();

			} );

		}
	};

}
