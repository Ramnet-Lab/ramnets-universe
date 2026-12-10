// Checks that src/engine is upstream Tidewater plus our marked floating-origin blocks, nothing else.
// Usage: node tools/tidewater-sync.mjs [ref] [--upstream <dir>] [--full]
//   ref         upstream commit, tag or branch (default: the commit in third_party/tidewater/UPSTREAM)
//   --upstream  use an existing clone instead of cloning (it is checked out at ref)
//   --full      also print the hunks that sit inside our marked blocks
// Clones https://github.com/dgreenheck/tidewater (blobless, src/engine only) into a temp dir, then prints a per-file
// diff of src/engine against it. Our changes are wrapped in
//     // ramnet: floating origin
//     ...
//     // ramnet: end floating origin
// and a hunk whose lines on our side all fall inside such a block (or, for a pure deletion, touches one) is
// counted as ours and not printed (blank lines next to a block count as part of it). Exit code 0 when nothing
// else differs, 1 when something does.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/dgreenheck/tidewater';
const BEGIN = '// ramnet: floating origin';
const END = '// ramnet: end floating origin';
const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );

const args = process.argv.slice( 2 );
const full = args.includes( '--full' );
const upIdx = args.indexOf( '--upstream' );
const upArg = upIdx >= 0 ? args[ upIdx + 1 ] : null;
const positional = args.filter( ( a, i ) => ! a.startsWith( '--' ) && ( upIdx < 0 || i !== upIdx + 1 ) );
const pinned = readFileSync( join( root, 'third_party/tidewater/UPSTREAM' ), 'utf8' ).match( /^commit:\s*(\S+)/m )?.[ 1 ];
const ref = positional[ 0 ] || pinned;
if ( ! ref ) throw new Error( 'no ref given and none pinned in third_party/tidewater/UPSTREAM' );

const git = ( cwd, ...a ) => execFileSync( 'git', a, { cwd, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'pipe' ] } );

let up = upArg ? resolve( upArg ) : null;
let tmp = null;
if ( ! up ) {

	tmp = mkdtempSync( join( tmpdir(), 'tidewater-' ) );
	up = join( tmp, 'tidewater' );
	console.log( `cloning ${ REPO } ...` );
	git( tmp, 'clone', '-q', '--filter=blob:none', '--no-checkout', REPO, up );
	git( up, 'sparse-checkout', 'set', '--no-cone', '/src/engine/' );

}

try {

	git( up, 'checkout', '-q', ref );
	const head = git( up, 'log', '-1', '--format=%h %cs %s' ).trim();
	console.log( `upstream ${ head }\n` );

	const files = ( dir ) => {

		const out = [];
		const walk = ( d ) => {

			for ( const n of readdirSync( d ) ) {

				const p = join( d, n );
				if ( statSync( p ).isDirectory() ) walk( p ); else out.push( relative( dir, p ) );

			}

		};

		if ( existsSync( dir ) ) walk( dir );
		return out;

	};

	const ourDir = join( root, 'src/engine' ), upDir = join( up, 'src/engine' );
	const all = [ ...new Set( [ ...files( ourDir ), ...files( upDir ) ] ) ].sort();
	let bad = 0, ours = 0;

	for ( const f of all ) {

		const a = join( upDir, f ), b = join( ourDir, f );
		if ( ! existsSync( a ) ) { console.log( `+ ${ f }: only in ours` ); bad ++; continue; }
		if ( ! existsSync( b ) ) { console.log( `- ${ f }: only upstream` ); bad ++; continue; }

		let diff = '';
		try {

			execFileSync( 'git', [ 'diff', '--no-index', '--no-color', '-U0', a, b ], { encoding: 'utf8' } );
			continue; // identical

		} catch ( e ) {

			if ( e.status !== 1 ) throw e;
			diff = e.stdout;

		}

		// lines of ours inside marked blocks (1-based), markers included
		const inBlock = new Set();
		let open = false;
		readFileSync( b, 'utf8' ).split( '\n' ).forEach( ( l, i ) => {

			const t = l.trim();
			if ( t === BEGIN ) open = true;
			if ( open ) inBlock.add( i + 1 );
			if ( t === END ) open = false;

		} );

		const hunks = [];
		for ( const line of diff.split( '\n' ) ) {

			const m = line.match( /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/ );
			if ( m ) { hunks.push( { start: + m[ 3 ], count: m[ 4 ] === undefined ? 1 : + m[ 4 ], text: [ line ] } ); continue; }
			if ( hunks.length && /^[-+ ]/.test( line ) ) hunks[ hunks.length - 1 ].text.push( line );

		}

		let fileOurs = 0;
		const shown = [];
		for ( const h of hunks ) {

			let marked;
			if ( h.count === 0 ) marked = inBlock.has( h.start ) || inBlock.has( h.start + 1 ); // deletion after line start
			else {

				// blank lines around a block count as part of it
				const added = h.text.filter( ( l ) => l.startsWith( '+' ) );
				marked = true;
				for ( let k = 0; k < h.count; k ++ ) if ( added[ k ].trim() !== '+' && ! inBlock.has( h.start + k ) ) marked = false;

			}

			if ( marked ) fileOurs ++; else bad ++;
			if ( ! marked || full ) shown.push( h.text.join( '\n' ) );

		}

		ours += fileOurs;
		const unmarked = hunks.length - fileOurs;
		console.log( `${ unmarked ? '!' : '=' } ${ f }: ${ fileOurs } floating-origin hunk(s)${ unmarked ? `, ${ unmarked } UNMARKED` : '' }` );
		for ( const s of shown ) console.log( s.replace( /^/gm, '    ' ) );

	}

	console.log( `\n${ ours } marked floating-origin hunk(s) ignored; ${ bad } other difference(s)` );
	process.exitCode = bad ? 1 : 0;

} finally {

	if ( tmp ) rmSync( tmp, { recursive: true, force: true } );

}
