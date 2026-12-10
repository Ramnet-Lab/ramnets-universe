// The science station's instruments ( src/science ), run by test/run.mjs ( node test/run.mjs science-instruments ). On a stand-in
// app ( test/science-fake-app.js ) built from the bundled home and graph data, with GitHub's answers stubbed.
//   physics    language bands sit at their linguist colour's wavelength; Planck, Doppler and gravity shifts
//   manifests  package.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod and Gemfile read to dependency lines
//   fetch      languages, manifest and releases fetched once for the target, cached; a 404 manifest is no manifest; a 403 rate
//              limit stops the API calls; offline falls back to inferred libraries
//   deck       the four screens at their agreed sizes; inactive does no work; the star's lines are the account's languages; a
//              planet's are its repo's; the lines ride the shift; the same data gives the same spectrum; buttons and clicks act
//              through selectByName / setCourse / anomalies.target; radio map clicks target a source; EO/IR temperatures
//   perf       the instruments' ticks and paints per second of frames
import { indexGraph } from '../src/data/galaxy.js';
import { langLambda, libLambda, parseManifest, inferLibs, requestDetail, repoInfo, setFetch, onDetail, _resetForTests } from '../src/science/RepoData.js';
import { planck, wienPeak, dopplerFactor, gravFactor, gitLines, clock } from '../src/science/physics.js';
import { mollweide, mollweideInv } from '../src/science/RadioScreen.js';
import { ScienceDeck } from '../src/science/ScienceDeck.js';
import { ready } from '../src/cockpit/screens/theme.js';
import { fakeApp } from './science-fake-app.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail: String( detail ) } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 10000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 20 ); } return null; };
const near = ( a, b, tol ) => Math.abs( a - b ) <= tol;

async function run() {

	clock.now = () => Date.UTC( 2026, 11, 10 );

	// ---- physics ----
	{

		const py = langLambda( 'Python' ), js = langLambda( 'JavaScript' ), rs = langLambda( 'Rust' ), sh = langLambda( 'Shell' ), c = langLambda( 'C' );
		check( 'physics: Python blue, JavaScript yellow, Rust orange, Shell green, C ( grey ) in the near-IR', py > 440 && py < 495 && js > 565 && js < 590 && rs > 590 && rs < 640 && sh > 515 && sh < 560 && c > 760,
			[ py, js, rs, sh, c ].map( ( x ) => x.toFixed( 0 ) ).join( ' ' ) );
		const lib = libLambda( 'react', 'JavaScript' );
		check( 'physics: a library line sits in its ecosystem\'s series, the same every time', Math.abs( lib / js - 1 ) < 0.09 && lib === libLambda( 'react', 'JavaScript' ), lib.toFixed( 2 ) );
		let best = 0, bl = 0;
		for ( let l = 100; l < 3000; l += 1 ) { const f = planck( l, 5800 ); if ( f > best ) { best = f; bl = l; } }
		check( 'physics: Planck peaks at Wien\'s wavelength', near( bl, wienPeak( 5800 ), 3 ), bl + ' vs ' + wienPeak( 5800 ).toFixed( 0 ) );
		check( 'physics: Doppler 0.1c receding redshifts by 10.6 %, approaching blueshifts', near( dopplerFactor( 0.1 ), 1.1055, 1e-3 ) && dopplerFactor( - 0.1 ) < 1, dopplerFactor( 0.1 ).toFixed( 4 ) );
		check( 'physics: light climbing from a star\'s surface at 5 M to the craft at 40 M is redshifted', gravFactor( 5, 40 ) > 1.2 && gravFactor( 40, 5 ) < 1, gravFactor( 5, 40 ).toFixed( 3 ) );
		const L = gitLines( [ { name: 'Python', share: 0.7, src: 'api' }, { name: 'Shell', share: 0.3, src: 'api' } ], [ { name: 'numpy', eco: 'pypi', weight: 1, src: 'raw' }, { name: 'pytest', eco: 'pypi', weight: 0.4, dev: true, src: 'raw' } ] );
		const np = L.find( ( l ) => l.id === 'numpy' ), pt = L.find( ( l ) => l.id === 'pytest' ), pyL = L.find( ( l ) => l.id === 'Python' ), shL = L.find( ( l ) => l.id === 'Shell' );
		check( 'physics: line strength follows share and weight, and keeps its source', pyL.s > shL.s && pyL.w > shL.w && np.s > pt.s && np.src === 'raw' && pyL.src === 'api', `Python ${ pyL.s.toFixed( 2 ) } Shell ${ shL.s.toFixed( 2 ) } numpy ${ np.s.toFixed( 2 ) } pytest ${ pt.s.toFixed( 2 ) }` );
		const [ x, y ] = mollweide( 1.1, 0.5 ), back = mollweideInv( x, y );
		check( 'physics: Mollweide map round trip', near( back[ 0 ], 1.1, 1e-6 ) && near( back[ 1 ], 0.5, 1e-6 ), back.map( ( v ) => v.toFixed( 6 ) ).join( ', ' ) );

	}

	// ---- manifests ----
	{

		const pkg = parseManifest( 'package.json', JSON.stringify( { dependencies: { react: '1', three: '1' }, devDependencies: { vite: '1' }, peerDependencies: { x: '1' }, nested: { dependencies: { nope: 1 } } } ) );
		check( 'manifests: package.json top-level dependencies and devDependencies only', pkg.map( ( l ) => l.name + ( l.dev ? '*' : '' ) ).join( ',' ) === 'react,three,vite*', pkg.map( ( l ) => l.name ).join( ',' ) );
		const req = parseManifest( 'requirements.txt', '# deps\nnumpy==1.26\nRequests>=2\n-e .\ntorch\n' );
		const pyp = parseManifest( 'pyproject.toml', '[project]\nname="x"\ndependencies = [\n  "fastapi>=0.1",\n  "pydantic",\n]\n' );
		const cargo = parseManifest( 'Cargo.toml', '[package]\nname="x"\n[dependencies]\nserde = "1"\ntokio = { version = "1" }\n[dev-dependencies]\ncriterion = "0.5"\n' );
		const gomod = parseManifest( 'go.mod', 'module x\nrequire (\n\tgithub.com/spf13/cobra v1.8.0\n\tgolang.org/x/sys v0.1.0 // indirect\n)\n' );
		const gem = parseManifest( 'Gemfile', "source 'x'\ngem 'rails', '~> 7'\ngem \"puma\"\n" );
		check( 'manifests: requirements, pyproject, Cargo, go.mod, Gemfile', req.map( ( l ) => l.name ).join( ',' ) === 'numpy,requests,torch' && pyp.map( ( l ) => l.name ).join( ',' ) === 'fastapi,pydantic'
			&& cargo.map( ( l ) => l.name + ( l.dev ? '*' : '' ) ).join( ',' ) === 'serde,tokio,criterion*' && gomod.map( ( l ) => l.name ).join( ',' ) === 'cobra,sys' && gem.map( ( l ) => l.name ).join( ',' ) === 'rails,puma',
			[ req, pyp, cargo, gomod, gem ].map( ( a ) => a.map( ( l ) => l.name ).join( '|' ) ).join( ' ; ' ) );
		check( 'manifests: a broken manifest gives nothing, not an error', parseManifest( 'package.json', '{ nope' ).length === 0, 'ok' );
		const inf = inferLibs( { name: 'vLLMForge', full: 'a/vLLMForge', language: 'Python', description: 'Orchestrate LLM models' } );
		check( 'manifests: the inferred fallback follows language and words, marked inferred, deterministic', inf.some( ( l ) => l.name === 'openai' ) && inf.every( ( l ) => l.src === 'inferred' && l.eco === 'pypi' ) && JSON.stringify( inf ) === JSON.stringify( inferLibs( { name: 'vLLMForge', full: 'a/vLLMForge', language: 'Python', description: 'Orchestrate LLM models' } ) ), inf.map( ( l ) => l.name ).join( ',' ) );

	}

	// ---- fetch ----
	{

		_resetForTests();
		const urls = [];
		setFetch( async ( url ) => {

			urls.push( url );
			if ( /\/languages$/.test( url ) ) return new Response( JSON.stringify( { Python: 7000, Shell: 3000 } ), { headers: { 'x-ratelimit-remaining': '40' } } );
			if ( /requirements\.txt$/.test( url ) ) return new Response( '', { status: 404 } );
			if ( /pyproject\.toml$/.test( url ) ) return new Response( '[project]\ndependencies = ["numpy", "rich"]\n' );
			if ( /releases/.test( url ) ) return new Response( JSON.stringify( [ 0, 10, 20, 30 ].map( ( d ) => ( { tag_name: 'v' + d, published_at: new Date( Date.UTC( 2026, 10, 1 ) - d * 864e5 ).toISOString() } ) ) ) );
			return new Response( '', { status: 404 } );

		} );
		let landed = 0;
		onDetail( () => landed ++ );
		const repo = { name: 'probe', full: 'someone/probe', language: 'Python', db: 'dev', stars: 3 };
		const before = repoInfo( repo );
		requestDetail( repo );
		requestDetail( repo ); // a second request while the first runs adds nothing
		await until( () => landed > 0 );
		const info = repoInfo( repo );
		check( 'fetch: languages from the API ( byte shares ), libraries from the default branch\'s pyproject after a 404 requirements.txt',
			info.languages[ 0 ].name === 'Python' && near( info.languages[ 0 ].share, 0.7, 1e-9 ) && info.languages[ 0 ].src === 'api' && info.libs.map( ( l ) => l.name ).join( ',' ) === 'numpy,rich' && info.libs[ 0 ].src === 'raw' && urls.some( ( u ) => /\/dev\/pyproject\.toml$/.test( u ) ),
			JSON.stringify( info.languages ) + ' ' + info.libs.map( ( l ) => l.name ).join( ',' ) );
		check( 'fetch: before it lands the graph\'s language and inferred libraries stand in', before.languages[ 0 ].src === 'graph' && before.libs.every( ( l ) => l.src === 'inferred' ), before.libs.map( ( l ) => l.name ).join( ',' ) );
		check( 'fetch: releases and their cadence', info.releases && info.releases.count === 4 && near( info.releases.cadenceDays, 10, 0.01 ), JSON.stringify( info.releases ) );
		const n = urls.length;
		requestDetail( repo );
		await wait( 50 );
		check( 'fetch: once per repo ( cached ), no token, no other host', urls.length === n && urls.every( ( u ) => /^https:\/\/(browser\.ultronb\.com\/gh|raw\.githubusercontent\.com)\//.test( u ) ) && ! urls.some( ( u ) => /token/i.test( u ) ), n + ' requests' );
		// the rate limit
		_resetForTests();
		const urls2 = [];
		let done = 0;
		onDetail( () => done ++ );
		setFetch( async ( url ) => { urls2.push( url ); return /browser\.ultronb\.com\/gh\//.test( url ) ? new Response( '', { status: 403, headers: { 'x-ratelimit-reset': String( Math.floor( Date.now() / 1000 ) + 600 ) } } ) : new Response( '', { status: 404 } ); } );
		requestDetail( { name: 'a', full: 'x/a', language: 'Rust' } );
		await until( () => done > 0 );
		const apiCalls = urls2.filter( ( u ) => /browser\.ultronb\.com\/gh\//.test( u ) ).length;
		const ia = repoInfo( { name: 'a', full: 'x/a', language: 'Rust' } );
		check( 'fetch: a 403 stops the API calls until the reset; the repo falls back to inferred libraries', apiCalls === 1 && ia.libs.length > 0 && ia.libs.every( ( l ) => l.src === 'inferred' ) && ia.status === 'rate limited', `api calls ${ apiCalls }, status ${ ia.status }, libs ${ ia.libs.map( ( l ) => l.name ).join( ',' ) }` );
		_resetForTests();
		setFetch( async () => { throw new TypeError( 'offline' ); } );

	}

	// ---- deck ----
	await ready;
	const home = await ( await fetch( '/data/home.json' ) ).json();
	const galaxy = indexGraph( await ( await fetch( '/data/graph.json' ) ).json() );
	const app = fakeApp( { home, galaxy } );
	const deck = new ScienceDeck( app );
	const S = deck.screens;
	{

		const sizes = Object.entries( S ).map( ( [ k, s ] ) => `${ k } ${ s.width }x${ s.height }` ).join( ', ' );
		check( 'deck: the four screens at the agreed sizes, canvases at the backing resolution', S.spectrum.width === 640 && S.spectrum.height === 360 && S.eoir.width === 400 && S.eoir.height === 400 && S.radio.width === 640 && S.radio.height === 360 && S.target.width === 640 && S.target.height === 120
			&& S.spectrum.canvas.width === Math.round( 640 * S.spectrum.res ) && S.spectrum.res >= 1, sizes + ' res ' + S.spectrum.res );
		for ( const s of Object.values( S ) ) { s.draw(); }
		deck.update( 1 );
		check( 'deck: inactive, the screens do no work', Object.values( S ).every( ( s ) => ! s.dirty ) && deck.sky.sources.length === 0, Object.values( S ).map( ( s ) => s.dirty ).join( ',' ) );
		deck.setActive( true );
		deck.update( 1 );
		check( 'deck: active, every screen repaints', Object.values( S ).every( ( s ) => s.draw() ), 'ok' );
		const src = deck.sky.sources;
		const kinds = new Set( src.map( ( s ) => s.kind ) );
		check( 'deck: the sky has the centre, planets, forks, wormholes and the galaxy\'s far holes', kinds.has( 'hole' ) && kinds.has( 'planet' ) && kinds.has( 'fork' ) && kinds.has( 'wormhole' ) && kinds.has( 'far' ) && deck.sky.target.key === 'centre', [ ...kinds ].join( ',' ) + ' ' + src.length );

		// the centre's lines: the account's languages ( home: a hole; its top repos )
		const holeSpec = deck.sky.spectrum( deck.sky.target );
		const homeLangs = new Set( home.repos.flatMap( ( r ) => r.languages ) );
		const ll = holeSpec.lines.filter( ( l ) => l.kind === 'lang' );
		check( 'deck: the home hole emits its top repos\' languages and libraries', ll.length > 0 && ll.every( ( l ) => homeLangs.has( l.id ) && ! l.abs ) && holeSpec.lines.some( ( l ) => l.kind === 'lib' ), ll.map( ( l ) => l.id ).join( ',' ) );

		// a planet: its own repo's languages in absorption, shifted by z
		const pl = src.find( ( s ) => s.kind === 'planet' && s.body.repo.languages.length >= 2 );
		deck.sky.pick( pl.key );
		check( 'deck: picking a planet selects it in the app', app.calls.some( ( c ) => c[ 0 ] === 'selectByName' && c[ 1 ] === pl.name ) && deck.sky.target.key === pl.key, pl.name );
		const ps = deck.sky.spectrum( deck.sky.target );
		const pLangs = ps.lines.filter( ( l ) => l.kind === 'lang' ).map( ( l ) => l.id );
		check( 'deck: the planet absorbs its own repo\'s languages', pLangs.join( ',' ) === pl.body.repo.languages.join( ',' ) && ps.lines.every( ( l ) => l.abs ), pLangs.join( ',' ) + ' vs ' + pl.body.repo.languages.join( ',' ) );
		const L0 = ps.lines[ 0 ];
		const dip = ps.f( L0.lam ), off = ps.f( L0.lam + 4 * L0.w );
		check( 'deck: a band is a dip in the rest spectrum, and observed at lam x z1', dip < off && near( ps.f( L0.lam * ps.z1 / ps.z1 ), dip, 1e-12 ) && ps.z1 !== 1, `z1 ${ ps.z1.toFixed( 5 ) } dip ${ ( dip / off ).toFixed( 3 ) }` );
		S.spectrum.sample();
		const d = S.spectrum.data;
		let iMin = 0;
		for ( let i = 1; i < d.y.length; i ++ ) if ( d.y[ i ] < d.y[ iMin ] ) iMin = i;
		check( 'deck: the spectrograph samples the view normalised to its peak', d.y.length === 582 && Math.max( ...d.y ) > 0.95 && Math.max( ...d.y ) < 1.05, d.y.length + ' samples' );

		// determinism: a second deck on the same data gives the same lines and continuum
		const app2 = fakeApp( { home, galaxy } ), deck2 = new ScienceDeck( app2 );
		deck2.setActive( true ); deck2.update( 1 ); deck2.sky.pick( pl.key ); deck2.update( 1 );
		const ps2 = deck2.sky.spectrum( deck2.sky.target );
		check( 'deck: same data, same signatures', JSON.stringify( ps2.lines ) === JSON.stringify( ps.lines ) && ps2.f( 555 ) === ps.f( 555 ), ps2.lines.length + ' lines' );

		// actions
		app.calls.length = 0;
		const btn = ( s, id ) => { const b = s.buttons.find( ( x ) => x.id === id ); return s.hit( ( b.x + b.w / 2 ) / s.width, ( b.y + b.h / 2 ) / s.height ); };
		const a1 = btn( S.target, 'nav' );
		check( 'deck: NAV lays in a course for the target ( setCourse )', a1 && a1.op === 'course' && app.calls.some( ( c ) => c[ 0 ] === 'setCourse' && c[ 1 ] === pl.name ) && app.course === pl.name, JSON.stringify( app.calls ) );
		const worm = src.find( ( s ) => s.kind === 'wormhole' );
		deck.sky.pick( worm.key ); deck.update( 1 );
		app.calls.length = 0;
		btn( S.target, 'nav' );
		check( 'deck: NAV on a wormhole goes through anomalies.target', app.calls[ 0 ] && app.calls[ 0 ][ 0 ] === 'anomalies.target' && app.calls[ 0 ][ 1 ] === worm.name, JSON.stringify( app.calls ) );
		const a2 = btn( S.target, 'centre' );
		check( 'deck: CENTRE studies the system centre and clears the app selection', a2.op === 'target' && deck.sky.target.key === 'centre' && app.selected === - 1, deck.sky.target.key );
		btn( S.target, 'next' );
		check( 'deck: NEXT steps to the next source', deck.sky.target.key === src[ 1 ].key, deck.sky.target.key );
		const z = btn( S.spectrum, 'zoom' );
		check( 'deck: ZOOM asks the station to zoom onto the screen', z && z.zoom === true, JSON.stringify( z ) );
		btn( S.spectrum, 'band:NIR' );
		check( 'deck: band presets set the wavelength view', S.spectrum.band === 'NIR' && S.spectrum.viewT[ 0 ] === 680, S.spectrum.viewT.join( '-' ) );
		S.spectrum.hover( 0.5, 0.4 ); S.spectrum.wheel( - 200 );
		check( 'deck: the wheel zooms the wavelength axis about the pointer', S.spectrum.viewT[ 1 ] / S.spectrum.viewT[ 0 ] < 2600 / 680 && S.spectrum.band === '', S.spectrum.viewT.map( ( v ) => v.toFixed( 0 ) ).join( '-' ) );
		btn( S.spectrum, 'hold' );
		check( 'deck: HOLD keeps a reference spectrum to compare', S.spectrum.ref && S.spectrum.ref.name === deck.sky.target.name, S.spectrum.ref && S.spectrum.ref.name );

		// radio: a click on a source's spot targets it
		deck.update( 1 ); S.radio.draw();
		const spot = S.radio._placed.find( ( p ) => p.s.kind === 'planet' && p.s.key !== deck.sky.target.key );
		const ra = S.radio.hit( spot.x / 640, spot.y / 360 );
		check( 'deck: a click on the radio map targets the nearest source and tracks it', ra && ra.op === 'target' && deck.sky.target.key === ra.key && S.radio.mode === 'TRACK', JSON.stringify( ra ) );
		check( 'deck: radio flux follows GitHub numbers ( the hole by followers outshines a planet )', deck.sky.byKey.get( 'centre' ).radio > spot.s.radio, deck.sky.byKey.get( 'centre' ).radio.toFixed( 1 ) + ' vs ' + spot.s.radio.toFixed( 3 ) );

		// EO/IR thermal
		deck.sky.pick( pl.key ); deck.update( 1 );
		btn( S.eoir, 'band:TIR' );
		const temps = [ ...S.eoir.temp ].filter( Number.isFinite );
		check( 'deck: EO/IR TIR maps a temperature per pixel with a language region', temps.length > 500 && S.eoir.info.Tmax > S.eoir.info.Tmin && S.eoir.regions.length === pl.body.repo.languages.length && [ ...S.eoir.region ].some( ( r ) => r >= 0 ),
			`${ temps.length } px, ${ S.eoir.info.Tmin.toFixed( 0 ) }-${ S.eoir.info.Tmax.toFixed( 0 ) } K, ${ S.eoir.regions.map( ( r ) => r.name ).join( ',' ) }` );

		// perf: 600 frames of 1/60 s with all four screens active and painting
		const t0 = performance.now();
		for ( let i = 0; i < 600; i ++ ) { deck.update( 1 / 60 ); for ( const s of Object.values( S ) ) s.draw(); }
		const ms = ( performance.now() - t0 ) / 600;
		check( 'perf: all four instruments under 2.5 ms a frame on average while active', ms < 2.5, ms.toFixed( 2 ) + ' ms/frame' );
		deck.setActive( false );
		const t1 = performance.now();
		for ( let i = 0; i < 600; i ++ ) { deck.update( 1 / 60 ); for ( const s of Object.values( S ) ) s.draw(); }
		const idle = ( performance.now() - t1 ) / 600;
		check( 'perf: inactive, next to nothing', idle < 0.05, idle.toFixed( 4 ) + ' ms/frame' );

	}

}

run().then( () => { window.__result = { checks }; } ).catch( ( e ) => { window.__result = { checks, error: e.stack || String( e ) }; } );
