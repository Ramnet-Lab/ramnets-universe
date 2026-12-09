// ghzgod's rack: the project list behind his splash page ( https://ghzgod.github.io/ ), read without running his code.
//
// His page draws its rack units from data literals in an inline script ( const LIVE / GAMES / SRC / UPSTREAM / CONTRIBUTIONS ),
// so the DOM itself holds no units. This module takes the page's HTML, pulls the script text out ( DOMParser in a browser,
// a regex in node; neither runs anything ), and reads those literals with a small JavaScript-literal parser: objects, arrays,
// strings, numbers, true / false / null. Anything else in his script is never evaluated.
//
//   parseGhzPage( html, base )  -> rack data ( see normalise ), throws if the page no longer has the expected literals
//   loadGhzRack()               -> live page ( cached in sessionStorage ), else the bundled snapshot ( src/data/ghzRack.json )

export const GHZ_URL = 'https://ghzgod.github.io/';
const CACHE_KEY = 'ghz-rack-v1';
const CACHE_MS = 30 * 60 * 1000;

// ---- a JavaScript literal reader -------------------------------------------------------------------

function skip( s, i ) {

	for ( ;; ) {

		while ( i < s.length && /\s/.test( s[ i ] ) ) i ++;
		if ( s.startsWith( '//', i ) ) { const e = s.indexOf( '\n', i ); i = e < 0 ? s.length : e + 1; continue; }
		if ( s.startsWith( '/*', i ) ) { const e = s.indexOf( '*/', i + 2 ); i = e < 0 ? s.length : e + 2; continue; }
		return i;

	}

}

const ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

function readString( s, i ) {

	const q = s[ i ];
	let out = '';
	i ++;
	while ( i < s.length && s[ i ] !== q ) {

		if ( q === '`' && s.startsWith( '${', i ) ) throw new Error( 'template expression at ' + i );
		if ( s[ i ] === '\\' ) {

			const c = s[ i + 1 ];
			if ( c === 'u' ) {

				if ( s[ i + 2 ] === '{' ) { const e = s.indexOf( '}', i ); out += String.fromCodePoint( parseInt( s.slice( i + 3, e ), 16 ) ); i = e + 1; continue; }
				out += String.fromCharCode( parseInt( s.slice( i + 2, i + 6 ), 16 ) ); i += 6; continue;

			}
			if ( c === 'x' ) { out += String.fromCharCode( parseInt( s.slice( i + 2, i + 4 ), 16 ) ); i += 4; continue; }
			if ( c === '\n' ) { i += 2; continue; }
			out += ESC[ c ] ?? c; i += 2; continue;

		}
		out += s[ i ++ ];

	}
	if ( i >= s.length ) throw new Error( 'unterminated string' );
	return { value: out, end: i + 1 };

}

// reads one literal value starting at s[ i ]: { value, end }
export function parseLiteral( s, i = 0 ) {

	i = skip( s, i );
	const c = s[ i ];
	if ( c === '[' ) {

		const out = [];
		i = skip( s, i + 1 );
		while ( s[ i ] !== ']' ) {

			const r = parseLiteral( s, i );
			out.push( r.value );
			i = skip( s, r.end );
			if ( s[ i ] === ',' ) i = skip( s, i + 1 ); else if ( s[ i ] !== ']' ) throw new Error( 'expected , or ] at ' + i );

		}
		return { value: out, end: i + 1 };

	}
	if ( c === '{' ) {

		const out = {};
		i = skip( s, i + 1 );
		while ( s[ i ] !== '}' ) {

			let key;
			if ( s[ i ] === '\'' || s[ i ] === '"' ) { const r = readString( s, i ); key = r.value; i = r.end; } else {

				const m = /^[A-Za-z_$][\w$]*|^\d+/.exec( s.slice( i, i + 64 ) );
				if ( ! m ) throw new Error( 'bad key at ' + i );
				key = m[ 0 ]; i += key.length;

			}
			i = skip( s, i );
			if ( s[ i ] !== ':' ) throw new Error( 'expected : at ' + i );
			const r = parseLiteral( s, i + 1 );
			out[ key ] = r.value;
			i = skip( s, r.end );
			if ( s[ i ] === ',' ) i = skip( s, i + 1 ); else if ( s[ i ] !== '}' ) throw new Error( 'expected , or } at ' + i );

		}
		return { value: out, end: i + 1 };

	}
	if ( c === '\'' || c === '"' || c === '`' ) return readString( s, i );
	const m = /^-?(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)/i.exec( s.slice( i, i + 40 ) );
	if ( m ) return { value: Number( m[ 0 ].replace( /_/g, '' ) ), end: i + m[ 0 ].length };
	for ( const [ w, v ] of [ [ 'true', true ], [ 'false', false ], [ 'null', null ], [ 'undefined', undefined ] ] ) if ( s.startsWith( w, i ) && ! /[\w$]/.test( s[ i + w.length ] || '' ) ) return { value: v, end: i + w.length };
	throw new Error( 'not a literal at ' + i + ': ' + s.slice( i, i + 24 ) );

}

// the literal assigned by `const NAME = ...` in a script, or undefined
function constOf( js, name ) {

	const m = new RegExp( '\\bconst\\s+' + name + '\\s*=\\s*' ).exec( js );
	return m ? parseLiteral( js, m.index + m[ 0 ].length ).value : undefined;

}

// ---- the page ------------------------------------------------------------------------------------

function pageParts( html ) {

	if ( typeof DOMParser !== 'undefined' ) {

		// DOMParser builds an inert document: its scripts are text, never run, and its images are not fetched
		const doc = new DOMParser().parseFromString( html, 'text/html' );
		const q = ( sel ) => doc.querySelector( sel );
		return {
			scripts: [ ...doc.querySelectorAll( 'script:not([src])' ) ].map( ( s ) => s.textContent ),
			name: q( '.who h1' )?.textContent?.trim(),
			github: q( '.who a' )?.getAttribute( 'href' ),
			slogan: q( '.slogan' )?.textContent?.trim(),
			avatar: q( '.who img' )?.getAttribute( 'src' ),
			rack: q( '.cab-top b' )?.textContent?.trim(),
		};

	}
	const pick = ( re ) => re.exec( html )?.[ 1 ];
	const decode = ( t ) => t?.replace( /<[^>]+>/g, '' ).replace( /&amp;/g, '&' ).replace( /&lt;/g, '<' ).replace( /&gt;/g, '>' ).replace( /&#39;|&apos;/g, '\'' ).replace( /&quot;/g, '"' ).trim();
	return {
		scripts: [ ...html.matchAll( /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi ) ].map( ( m ) => m[ 1 ] ),
		name: decode( pick( /class="who"[\s\S]*?<h1>([\s\S]*?)<\/h1>/ ) ),
		github: pick( /class="who"[\s\S]*?<a href="([^"]+)"/ ),
		slogan: decode( pick( /class="slogan">([\s\S]*?)<\/p>/ ) ),
		avatar: pick( /class="who">\s*<img src="([^"]+)"/ ),
		rack: decode( pick( /class="cab-top">[\s\S]*?<b>([\s\S]*?)<\/b>/ ) ),
	};

}

const abs = ( u, base ) => { try { return u ? new URL( u, base ).href : null; } catch { return null; } };
const sum = ( a ) => ( Array.isArray( a ) ? a : [] ).reduce( ( n, v ) => n + ( Number( v ) || 0 ), 0 );

// his literals -> the rack's own shape ( short, stable names, absolute urls )
export function parseGhzPage( html, base = GHZ_URL ) {

	const parts = pageParts( html );
	const js = parts.scripts.find( ( s ) => /\bconst\s+LIVE\s*=/.test( s ) );
	if ( ! js ) throw new Error( 'ghzgod page: no project data found' );
	const live = constOf( js, 'LIVE' ) || [], games = constOf( js, 'GAMES' ) || [];
	const src = constOf( js, 'SRC' ) || [], up = constOf( js, 'UPSTREAM' ) || [];
	const repo = constOf( js, 'REPO' ) || 'https://github.com/ghzgod/';
	// the contribution totals: only the two count arrays ( his `to:` field is an expression, not a literal )
	const cm = /\bconst\s+CONTRIBUTIONS\s*=\s*\{[^}]*?years:\s*(\[[^\]]*\])[^}]*?months:\s*(\[[^\]]*\])/.exec( js );
	const contributions = cm ? sum( parseLiteral( cm[ 1 ] ).value ) + sum( parseLiteral( cm[ 2 ] ).value ) : null;
	const stars = Number( /'GitHub Stars',\s*'(\d+)'/.exec( js )?.[ 1 ] ) || null;

	const server = ( p, group ) => ( {
		id: String( p.id ), name: String( p.n ), group, host: p.host || '', url: abs( p.u, base ), repo: abs( p.repo, base ), go: p.go || 'Open',
		desc: p.d || '', highlights: Array.isArray( p.hi ) ? p.hi.map( String ) : [],
		stack: p.stack && typeof p.stack === 'object' ? p.stack : {}, built: Object.values( p.stack || {} ).map( ( v ) => Array.isArray( v ) ? v[ 0 ] : v ).filter( Boolean ),
		arch: Array.isArray( p.arch ) ? p.arch.map( String ) : [], thumb: abs( p.th || p.img, base ),
	} );
	const servers = [ ...live.map( ( p ) => server( p, 'site' ) ), ...games.map( ( p ) => server( p, 'game' ) ) ];
	if ( ! servers.length || servers.some( ( s ) => ! s.name || ! s.url ) ) throw new Error( 'ghzgod page: project list unreadable' );
	const plugins = src.map( ( p ) => ( {
		name: String( p.n ), repo: abs( p.name, repo ), desc: p.d || '', stars: Number( p.s ) || 0, downloads: Number( p.dl ) || 0,
		lang: p.lang || '', icon: abs( p.icon, base ), app: !! p.app,
	} ) );
	return {
		source: 'live', fetched: Date.now(),
		profile: {
			name: parts.name || 'ghzgod', github: abs( parts.github, base ) || 'https://github.com/ghzgod', slogan: parts.slogan || '',
			avatar: abs( parts.avatar, base ), rack: parts.rack || 'GHZ-01', page: base,
			apps: servers.length + plugins.filter( ( p ) => p.app ).length, sites: live.length, games: games.length, stars, contributions,
		},
		servers, plugins,
		upstream: up.map( ( u ) => ( { repo: String( u.repo ), stars: Number( u.stars ) || 0, prs: Number( u.prs ) || 0, url: 'https://github.com/' + u.repo + '/pulls?q=is%3Apr+author%3Aghzgod+is%3Amerged', thumb: abs( u.thumb, base ) } ) ),
		status: {}, checkedAt: null,
	};

}

// ---- loading -------------------------------------------------------------------------------------

function withTimeout( fetchFn, url, ms ) {

	const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
	const t = setTimeout( () => ctl && ctl.abort(), ms );
	return fetchFn( url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined, credentials: 'omit' } ).finally( () => clearTimeout( t ) );

}

// his deploy workflow writes status.json ( { t, status: { id: 'up' | 'down' } } ) every 30 minutes
async function addStatus( data, fetchFn, base, ms ) {

	try {

		const r = await withTimeout( fetchFn, new URL( 'status.json', base ).href, ms );
		const c = r.ok ? await r.json() : null;
		if ( c && c.status && typeof c.status === 'object' ) { data.status = c.status; data.checkedAt = Number( c.t ) || null; }

	} catch { /* no status: the units show as unchecked */ }
	return data;

}

export async function loadSnapshot() {

	const m = await import( '../data/ghzRack.json' );
	return { ...( m.default || m ), source: 'snapshot' };

}

// the live page, fresh or from this tab's cache; on any failure the bundled snapshot
export async function loadGhzRack( { fetchFn = globalThis.fetch?.bind( globalThis ), storage = globalThis.sessionStorage, base = GHZ_URL, timeout = 8000, snapshot = loadSnapshot } = {} ) {

	try {

		const c = JSON.parse( storage?.getItem( CACHE_KEY ) || 'null' );
		if ( c && c.data && Date.now() - c.t < CACHE_MS ) return { ...c.data, source: 'cache' };

	} catch { /* a broken cache entry is ignored */ }
	try {

		if ( ! fetchFn ) throw new Error( 'no fetch' );
		const r = await withTimeout( fetchFn, base, timeout );
		if ( ! r.ok ) throw new Error( 'HTTP ' + r.status );
		const data = await addStatus( parseGhzPage( await r.text(), base ), fetchFn, base, timeout );
		try { storage?.setItem( CACHE_KEY, JSON.stringify( { t: Date.now(), data } ) ); } catch { /* storage full or blocked */ }
		return data;

	} catch ( e ) {

		const s = await snapshot();
		s.error = String( e && e.message || e );
		return s;

	}

}
