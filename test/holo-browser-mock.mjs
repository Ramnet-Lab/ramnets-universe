// A stand-in for the public GitHub API and raw.githubusercontent.com, so the holo browser's tests and screenshots never touch the
// network ( nor spend the 60 calls an hour ). ghMock( url ) answers { status, body, headers } for the few accounts and repos used.
const now = Date.parse( '2026-12-01T12:00:00Z' );
const iso = ( d ) => new Date( now - d * 864e5 ).toISOString();
const repo = ( owner, name, i = 0, extra = {} ) => ( {
	name, full_name: owner + '/' + name, owner: { login: owner, type: 'Organization' }, private: false, visibility: 'public', fork: false, archived: false,
	description: [ 'A WebGPU universe built from GitHub: each repository a planet', 'Orbital mechanics and tidal physics for the ship', 'Procedural surfaces in WGSL', 'The ship\'s own toolkit' ][ i % 4 ],
	homepage: i === 0 ? 'https://example.org' : '', stargazers_count: 120 - i * 7, forks_count: 9 - ( i % 5 ), watchers_count: 120 - i * 7, subscribers_count: 6, open_issues_count: 3,
	language: [ 'JavaScript', 'WGSL', 'Rust', 'Python' ][ i % 4 ], topics: i === 0 ? [ 'webgpu', 'space', 'procedural' ] : [], license: { spdx_id: 'MIT', name: 'MIT License' }, default_branch: 'main',
	pushed_at: iso( i * 3 + 1 ), updated_at: iso( i * 3 + 1 ), created_at: iso( 400 ), size: 2048, html_url: 'https://github.com/' + owner + '/' + name, ...extra,
} );
const README = `# Ramnets Universe

A universe you fly through, made from **GitHub** data. Every account is a star system and every repository a world.

> Fly the *Asterline 07* from planet to planet.

## Building

\`\`\`js
import { App } from './src/App.js';
const app = new App( document.body ); // the ship wakes
await app.start();
\`\`\`

- WebGPU renderer, its own engine
- Tidal physics near the giants
  - nested point
- [x] Holo browser

| Part | Language |
| --- | --- |
| engine | JavaScript |
| shaders | WGSL |

Links: [the docs](docs/README.md), [an outside page](https://example.org/x), and a bad one [click](javascript:alert(1)).

<img src="x" onerror="alert(1)"><script>alert(2)</script>
`;
const files = [ [ 'src', 'dir' ], [ 'test', 'dir' ], [ 'public', 'dir' ], [ 'README.md', 'file', 2400 ], [ 'package.json', 'file', 900 ], [ 'vite.config.js', 'file', 300 ], [ 'LICENSE', 'file', 1070 ] ];
const SRC = `// the ship's main loop\nexport class App {\n\n\tconstructor( el ) {\n\n\t\tthis.el = el; // the page\n\t\tthis.frame = 0;\n\t\tconst g = 9.81 * 1.5;\n\n\t}\n\n\tasync start() {\n\n\t\treturn "ready";\n\n\t}\n\n}\n`;
export function ghMock( url, { limit = 60, remaining = 57 } = {} ) {

	const u = new URL( url ), p = u.pathname;
	const H = { 'content-type': 'application/json', 'x-ratelimit-limit': String( limit ), 'x-ratelimit-remaining': String( remaining ), 'x-ratelimit-reset': String( Math.floor( Date.now() / 1000 ) + 3000 ), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset' };
	const ok = ( body ) => ( { status: 200, body: JSON.stringify( body ), headers: H } );
	if ( u.host === 'raw.githubusercontent.com' ) {

		const raw = { 'content-type': 'text/plain', 'access-control-allow-origin': '*' };
		if ( /README\.md$/i.test( p ) ) return { status: 200, body: README, headers: raw };
		if ( /\.js$/.test( p ) ) return { status: 200, body: SRC, headers: raw };
		return { status: 404, body: '404: Not Found', headers: raw };

	}

	let m;
	if ( /^\/(users|repos)\/nobody-here(\/|$)/.test( p ) ) return { status: 404, body: JSON.stringify( { message: 'Not Found' } ), headers: H };
	if ( ( m = /^\/users\/([^/]+)$/.exec( p ) ) ) return ok( { login: m[ 1 ], name: m[ 1 ] === 'Ramnet-Lab' ? 'Ramnet Lab' : m[ 1 ], type: 'Organization', bio: 'Science, starships and software: a lab that builds worlds from code.', company: null, location: 'Low orbit', blog: 'example.org', followers: 312, following: 4, public_repos: 14, html_url: 'https://github.com/' + m[ 1 ] } );
	if ( ( m = /^\/users\/([^/]+)\/repos$/.exec( p ) ) ) return ok( [ 'ramnets-universe', 'orbit-kit', 'wgsl-terrain', 'shiptools', 'star-catalogue', 'nebula' ].map( ( n, i ) => repo( m[ 1 ], n, i ) ) );
	if ( ( m = /^\/repos\/([^/]+)\/([^/]+)$/.exec( p ) ) ) return ok( repo( m[ 1 ], m[ 2 ] ) );
	if ( ( m = /^\/repos\/([^/]+)\/([^/]+)\/languages$/.exec( p ) ) ) return ok( { JavaScript: 812000, WGSL: 210000, HTML: 12000, CSS: 9000 } );
	if ( ( m = /^\/repos\/([^/]+)\/([^/]+)\/contents\/?(.*)$/.exec( p ) ) ) {

		const dir = m[ 3 ];
		const list = dir ? [ [ 'App.js', 'file', 54000 ], [ 'engine', 'dir' ], [ 'cockpit', 'dir' ] ] : files;
		return ok( list.map( ( [ name, type, size ] ) => ( { name, type, size: size || 0, path: ( dir ? dir + '/' : '' ) + name } ) ) );

	}

	if ( ( m = /^\/repos\/([^/]+)\/([^/]+)\/commits$/.exec( p ) ) ) return ok( [ 0, 1, 2, 3, 4, 5 ].map( ( i ) => ( { sha: ( 'a1b2c3d4e5f6' + i ).padEnd( 40, '0' ), commit: { message: [ 'Helm console as one piece', 'Holo cards show all their content', 'Clip the HUD window loops', 'Tidal heating on the moons', 'Faster star sorting', 'First light' ][ i ] + '\n\nbody', author: { name: 'R-lab', date: iso( i * 2 + 0.2 ) } }, author: { login: 'Ramnet-Lab' } } ) ) );
	if ( ( m = /^\/repos\/([^/]+)\/([^/]+)\/(issues|pulls)$/.exec( p ) ) ) return ok( [ 1, 2, 3 ].map( ( i ) => ( { number: 40 + i, title: [ 'Bridge feels empty at night', 'Add a holo browser', 'Moons drift after long warps' ][ i - 1 ], state: 'open', user: { login: 'R-lab' }, created_at: iso( i ), comments: i, labels: [ { name: 'bridge', color: '1d76db' } ], ...( m[ 3 ] === 'issues' ? {} : { draft: false } ) } ) ) );
	if ( ( m = /^\/repos\/([^/]+)\/([^/]+)\/releases$/.exec( p ) ) ) return ok( [ { tag_name: 'v0.9.0', name: 'Asterline', body: '## New\n- the **bridge**\n- holo browser', published_at: iso( 5 ), author: { login: 'R-lab' }, prerelease: false, html_url: 'https://github.com/x/y/releases/tag/v0.9.0' } ] );
	if ( /^\/search\/repositories$/.test( p ) ) return ok( { total_count: 2, items: [ repo( 'Ramnet-Lab', 'ramnets-universe' ), repo( 'someone', 'webgpu-planets', 2 ) ] } );
	if ( /^\/search\/users$/.test( p ) ) return ok( { total_count: 1, items: [ { login: 'Ramnet-Lab', type: 'Organization' } ] } );
	return { status: 404, body: JSON.stringify( { message: 'Not Found' } ), headers: H };

}
