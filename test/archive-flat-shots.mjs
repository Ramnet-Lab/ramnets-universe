// The ARCHIVE station's panes and pad painted flat, side by side over a dark field, with a mocked system and mocked GitHub ( no
// network ): a quick look at the layout and the lettering before the desk framework projects them. OUT=/path ( default
// /tmp/archive-flat ), TEST_PORT.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const PORT = Number( process.env.TEST_PORT || 5461 ), out = process.env.OUT || '/tmp/archive-flat';
await mkdir( out, { recursive: true } );
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const browser = await chromium.launch( { channel: 'chrome', headless: true } );
const page = await browser.newPage( { viewport: { width: 1400, height: 900 } } );
page.on( 'pageerror', ( e ) => console.log( 'pageerror', e.message ) );
await page.goto( `http://127.0.0.1:${ PORT }/test/archive-flat.html` );
const shots = await page.evaluate( async () => {

	await document.fonts.load( "400 20px 'Barlow'" ); await document.fonts.load( "600 20px 'Barlow'" );
	const A = await import( '/src/cockpit/stations/ArchiveScreen.js' ), R = await import( '/src/science/RepoData.js' ), D = await import( '/src/cockpit/stations/data.js' );
	const theme = await import( '/src/cockpit/screens/theme.js' ); await theme.ready;
	const now = Date.now();
	const ok = ( b ) => ( { ok: true, status: 200, headers: { get: () => null }, json: async () => b, text: async () => typeof b === 'string' ? b : JSON.stringify( b ) } );
	const mock = async ( u ) => /languages$/.test( u ) ? ok( { JavaScript: 7790, WGSL: 2010, HTML: 120, CSS: 80 } ) : /releases/.test( u ) ? ok( [ 0, 12, 26, 41, 55, 70, 83 ].map( ( d, i ) => ( { tag_name: 'v0.' + ( 9 - i ) + '.0', published_at: new Date( now - ( d + 6 ) * 864e5 ).toISOString() } ) ) ) : /package\.json$/.test( u ) ? ok( JSON.stringify( { dependencies: { 'kokoro-js': '^1.2.1' }, devDependencies: { playwright: '^1.65.2', vite: '^8.3.0' } } ) ) : /LICEN/.test( u ) ? ok( 'MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy' ) : { ok: false, status: 404, headers: { get: () => null }, text: async () => '' };
	R._resetForTests(); D._resetForTests(); R.setFetch( mock ); D.setFetch( mock );
	const repo = ( name, stars, language, days, extra = {} ) => ( { name, full: 'ramnet-lab/' + name, owner: 'ramnet-lab', stars, language, pushed: new Date( now - days * 864e5 ).toISOString(), created: '2024-03-02T00:00:00Z', forks: Math.round( stars / 12 ), size: stars * 40, branchCount: 3, topics: [], description: '', ...extra } );
	const names = [ [ 'ramnets-universe', 120, 'JavaScript', 1, { topics: [ 'webgpu', 'space', 'procedural', 'github' ], description: 'A WebGPU universe built from GitHub: each repository a planet, each account a star system you fly through.', homepage: 'https://example.org' } ], [ 'orbit-sim', 64, 'Rust', 4 ], [ 'wgsl-notes', 41, 'WGSL', 12 ], [ 'mars-voice', 33, 'Python', 30 ], [ 'starcharts', 27, 'TypeScript', 60 ], [ 'deep-field', 19, 'C++', 5 ], [ 'asterline-docs', 14, 'HTML', 140 ], [ 'telemetry', 9, 'Go', 200 ], [ 'old-lab', 4, 'Ruby', 700, { archived: true } ], [ 'fork-of-three', 2, 'JavaScript', 900, { fork: true } ] ];
	const bodies = [ { kind: 'star' }, ...names.map( ( [ n, s, l, d, e ] ) => ( { kind: e && e.fork ? 'fork' : 'planet', repo: repo( n, s, l, d, e ) } ) ) ];
	const app = { world: { login: 'ramnet-lab', isPrologue: false, bodies }, selected: 1, selectByName( n ) { this.selected = bodies.findIndex( ( b ) => b.repo && b.repo.name === n ); } };
	const st = new A.ArchiveStation( { app } );
	st.setActive( true ); st.tick();
	for ( let i = 0; i < 100 && ! R.repoInfo( bodies[ 1 ].repo ).fetched; i ++ ) await new Promise( ( r ) => setTimeout( r, 20 ) );
	D.license( bodies[ 1 ].repo );
	for ( let i = 0; i < 100 && ! D.license( bodies[ 1 ].repo ).id; i ++ ) await new Promise( ( r ) => setTimeout( r, 20 ) );
	const comp = () => {

		for ( const k in st.screens ) { st.screens[ k ].dirty = true; st.screens[ k ].draw(); }
		const s = st.screens, g = 24, Wd = s.stacks.width + s.dossier.width + s.lineage.width + 4 * g;
		const c = document.createElement( 'canvas' ); c.width = Wd; c.height = 800 + 400 + 3 * g;
		const x = c.getContext( '2d' ); x.fillStyle = '#02060a'; x.fillRect( 0, 0, c.width, c.height );
		let px = g;
		for ( const k of [ 'stacks', 'dossier', 'lineage' ] ) { x.drawImage( s[ k ].canvas, px, g, s[ k ].width, s[ k ].height ); px += s[ k ].width + g; }
		x.drawImage( s.pad.canvas, ( Wd - s.pad.width ) / 2, 800 + 2 * g, s.pad.width, s.pad.height );
		return c.toDataURL( 'image/png' );

	};
	const out = {};
	out.deps = comp();
	for ( const c of 'webgpu' ) st.key( { key: c, code: 'Key' + c.toUpperCase() } );
	st.view = 'releases'; st.keys.light( 'KeyU' );
	out.search_releases = comp();
	st.key( { key: 'Escape', code: 'Escape' } ); st.view = 'langs'; st.sort = 'recent';
	out.langs_recent = comp();
	app.selected = 9; st.view = 'deps'; st.sort = 'stars';
	out.unscanned = comp();
	return out;

} );
for ( const [ k, v ] of Object.entries( shots ) ) await writeFile( `${ out }/${ k }.png`, Buffer.from( v.split( ',' )[ 1 ], 'base64' ) );
console.log( 'wrote', Object.keys( shots ).map( ( k ) => `${ out }/${ k }.png` ).join( ' ' ) );
await browser.close(); await server.close();
