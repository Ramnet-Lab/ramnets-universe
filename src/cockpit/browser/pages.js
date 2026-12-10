// The holo browser's pages: a route ( routes.js ) loaded through the GitHub client ( github.js ) into a page model the painter
// ( BrowserScreen ) lays out. A page is { title, route, items, note } where items are components:
//   md blocks ( markdown.js: h p li code quote hr table )
//   { t: 'userhead', u }  { t: 'repohead', r, route }  { t: 'tabs', items: [ { label, count, route, on } ] }
//   { t: 'crumb', parts: [ { label, route } ] }  { t: 'files', rows: [ { name, dir, size, route } ] }
//   { t: 'rows', head, rows: [ { title, route, href, sub, right, dot, badge, tone, mono } ] }
//   { t: 'src', lines, path, size }  { t: 'langbar', langs: [ { name, share, color } ] }  { t: 'note', text, tone }
//   { t: 'diff', file, lines: [ { text, k } ] }  { t: 'section', text }  { t: 'gap', h }
// Every string here came from GitHub and is shown as text only. Calls per page are kept low ( the 60 an hour budget ): a repo page
// is the repo, its root listing and its languages ( three calls ) and a README read from raw ( none ).

import { parseMarkdown } from './markdown.js';
import { highlightLines, langOf } from './highlight.js';
import { routeUrl } from './routes.js';
import { LANG_COLOR } from '../../science/RepoData.js';

const MAX_LINES = 4000, MAX_FILE = 400000;

export const ago = ( iso, now = Date.now() ) => {

	const t = Date.parse( iso );
	if ( ! Number.isFinite( t ) ) return '';
	const s = Math.max( 0, ( now - t ) / 1000 );
	if ( s < 90 ) return 'just now';
	const u = [ [ 60, 'minute' ], [ 3600, 'hour' ], [ 86400, 'day' ], [ 2592000, 'month' ], [ 31536000, 'year' ] ];
	let k = 0;
	while ( k + 1 < u.length && s >= u[ k + 1 ][ 0 ] ) k ++;
	if ( k === 3 && s < 30 * 86400 ) k = 2;
	const n = Math.floor( s / u[ k ][ 0 ] );
	return `${ n } ${ u[ k ][ 1 ] }${ n === 1 ? '' : 's' } ago`;

};

export const num = ( n ) => ! Number.isFinite( n ) ? '0' : n >= 1e6 ? ( n / 1e6 ).toFixed( 1 ).replace( /\.0$/, '' ) + 'm' : n >= 1000 ? ( n / 1000 ).toFixed( 1 ).replace( /\.0$/, '' ) + 'k' : String( n );
export const bytes = ( n ) => n >= 1048576 ? ( n / 1048576 ).toFixed( 1 ) + ' MB' : n >= 1024 ? ( n / 1024 ).toFixed( 1 ) + ' KB' : n + ' B';
const langColor = ( l ) => LANG_COLOR[ l ] || '#8aa4b4';
const str = ( s, n = 400 ) => typeof s === 'string' ? s.slice( 0, n ) : '';

function fail( res, route, what ) {

	if ( res.status === 404 ) return { t: 'note', tone: 'warn', text: `${ what } not found. It may be private, renamed or deleted.` };
	if ( res.limited ) {

		const w = res.wait || 0;
		return { t: 'note', tone: 'warn', text: `GitHub's hourly allowance for unsigned visitors is spent ( 60 calls ). It comes back in ${ Math.floor( w / 60 ) }m ${ w % 60 }s; pages already visited still open from the ship's cache. "Open on github.com" works now.` };

	}

	return { t: 'note', tone: 'warn', text: `Could not reach GitHub ( ${ res.error || 'error' } ). Trying again backs off; "Open on github.com" opens the real page.` };

}

function staleNote( results ) {

	return results.some( ( r ) => r && r.stale ) ? { t: 'note', tone: 'info', text: 'Showing the ship\'s cached copy: GitHub is not being asked right now ( allowance or connection ).' } : null;

}

// the repo's header, tabs and the default branch ( from cache when it is there )
async function repoFrame( gh, route, active ) {

	const res = await gh.api( `/repos/${ route.owner }/${ route.repo }` );
	const r = res.data;
	if ( ! r ) return { res, items: [ fail( res, route, 'Repository' ) ] };
	const base = { owner: r.owner?.login || route.owner, repo: r.name || route.repo };
	const tabs = [
		{ label: 'Code', route: { kind: 'repo', ...base }, on: active === 'code' },
		{ label: 'Commits', route: { kind: 'commits', ...base, ref: null }, on: active === 'commits' },
		{ label: 'Issues', route: { kind: 'issues', ...base, pr: false, state: 'open' }, on: active === 'issues', count: r.has_issues === false ? null : null },
		{ label: 'Pull requests', route: { kind: 'issues', ...base, pr: true, state: 'open' }, on: active === 'pulls' },
		{ label: 'Releases', route: { kind: 'releases', ...base }, on: active === 'releases' },
	];
	return { res, repo: r, base, items: [ { t: 'repohead', r: {
		full: base.owner + '/' + base.repo, owner: base.owner, name: base.repo, desc: str( r.description ), stars: r.stargazers_count, forks: r.forks_count,
		watchers: r.subscribers_count ?? r.watchers_count, issues: r.open_issues_count, lang: str( r.language, 40 ), topics: ( r.topics || [] ).slice( 0, 12 ).map( ( t ) => str( t, 40 ) ),
		license: str( r.license?.spdx_id || '', 30 ), pushed: r.pushed_at, branch: str( r.default_branch, 100 ), fork: !! r.fork, archived: !! r.archived, homepage: str( r.homepage, 200 ),
		parent: r.parent?.full_name ? str( r.parent.full_name, 140 ) : null, visibility: r.private ? 'Private' : 'Public',
	}, route: { kind: 'repo', ...base } }, { t: 'tabs', items: tabs } ] };

}

const crumb = ( base, ref, path ) => {

	const parts = [ { label: base.repo, route: { kind: 'tree', ...base, ref, path: '' } } ];
	const segs = ( path || '' ).split( '/' ).filter( Boolean );
	segs.forEach( ( s, i ) => parts.push( { label: s, route: { kind: 'tree', ...base, ref, path: segs.slice( 0, i + 1 ).join( '/' ) } } ) );
	return { t: 'crumb', parts };

};

function fileRows( list, base, ref ) {

	if ( ! Array.isArray( list ) ) return [];
	return list.slice().sort( ( a, b ) => ( a.type === 'dir' ? 0 : 1 ) - ( b.type === 'dir' ? 0 : 1 ) || a.name.localeCompare( b.name ) ).slice( 0, 400 ).map( ( e ) => ( {
		name: str( e.name, 200 ), dir: e.type === 'dir', size: e.size, sub: e.type === 'submodule' || e.type === 'symlink' ? e.type : '',
		route: { kind: e.type === 'dir' ? 'tree' : 'blob', ...base, ref, path: str( e.path, 1000 ) },
	} ) );

}

async function readme( gh, base, ref, dir, list ) {

	const name = Array.isArray( list ) ? ( list.find( ( e ) => e.type === 'file' && /^readme(\.(md|markdown|txt|rst))?$/i.test( e.name ) ) || {} ).name : 'README.md';
	if ( ! name ) return null;
	const res = await gh.raw( base.owner, base.repo, ref, ( dir ? dir + '/' : '' ) + name );
	if ( typeof res.text !== 'string' ) return null;
	const md = /\.(md|markdown)$/i.test( name );
	return { name, blocks: md ? parseMarkdown( res.text, { base: { ...base, ref, dir } } ) : [ { t: 'code', lang: '', text: res.text.slice( 0, 60000 ) } ] };

}

async function languages( gh, base ) {

	const res = await gh.api( `/repos/${ base.owner }/${ base.repo }/languages` );
	const j = res.data;
	if ( ! j || typeof j !== 'object' ) return null;
	const tot = Object.values( j ).reduce( ( a, b ) => a + ( Number( b ) || 0 ), 0 );
	if ( ! tot ) return null;
	return { t: 'langbar', langs: Object.entries( j ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 8 ).map( ( [ name, n ] ) => ( { name: str( name, 40 ), share: n / tot, color: langColor( name ) } ) ) };

}

// ------------------------------------------------------------------------------------------------------------------- loaders

const LOAD = {

	async user( gh, route ) {

		const [ ur, rr ] = await Promise.all( [ gh.api( `/users/${ route.owner }` ), gh.api( `/users/${ route.owner }/repos?sort=pushed&per_page=60` ) ] );
		const u = ur.data;
		if ( ! u ) return { title: route.owner, items: [ fail( ur, route, 'Account' ) ] };
		const login = str( u.login, 60 );
		const items = [ { t: 'userhead', u: {
			login, name: str( u.name, 100 ), bio: str( u.bio, 300 ), company: str( u.company, 80 ), location: str( u.location, 80 ), blog: str( u.blog, 200 ),
			followers: u.followers, following: u.following, repos: u.public_repos, type: u.type === 'Organization' ? 'Organization' : 'User', created: u.created_at,
		} } ];
		items.push( { t: 'tabs', items: [
			{ label: 'Overview', route: { kind: 'user', owner: login, tab: 'overview' }, on: route.tab !== 'repositories' },
			{ label: 'Repositories', count: u.public_repos, route: { kind: 'user', owner: login, tab: 'repositories' }, on: route.tab === 'repositories' },
		] } );
		const repos = Array.isArray( rr.data ) ? rr.data : [];
		const row = ( r ) => ( {
			title: str( r.name, 100 ), route: { kind: 'repo', owner: str( r.owner?.login, 60 ) || login, repo: str( r.name, 100 ) }, sub: str( r.description, 200 ),
			dot: r.language ? { color: langColor( r.language ), label: str( r.language, 40 ) } : null, badge: r.fork ? 'Fork' : r.archived ? 'Archived' : '',
			right: `★ ${ num( r.stargazers_count ) }   ⑂ ${ num( r.forks_count ) }   ${ ago( r.pushed_at ) }`,
		} );
		if ( route.tab === 'repositories' ) {

			items.push( { t: 'rows', head: `${ repos.length } public repositories, most recently pushed first`, rows: repos.map( row ) } );

		} else {

			// the profile README ( owner/owner ), from raw: no quota
			const pr = await gh.raw( login, login, 'HEAD', 'README.md' );
			if ( typeof pr.text === 'string' && pr.text.trim() ) {

				items.push( { t: 'section', text: `${ login } / README.md` } );
				items.push( ...parseMarkdown( pr.text, { base: { owner: login, repo: login, ref: 'HEAD', dir: '' } } ) );

			}

			const top = repos.filter( ( r ) => ! r.fork ).sort( ( a, b ) => b.stargazers_count - a.stargazers_count || Date.parse( b.pushed_at ) - Date.parse( a.pushed_at ) ).slice( 0, 8 );
			if ( top.length ) items.push( { t: 'rows', head: 'Popular repositories', rows: top.map( row ) } );
			if ( ! repos.length && rr.error ) items.push( fail( rr, route, 'Repository list' ) );

		}

		const s = staleNote( [ ur, rr ] );
		return { title: u.name ? `${ login } ( ${ str( u.name, 60 ) } )` : login, items: s ? [ s, ...items ] : items };

	},

	async repo( gh, route ) {

		const f = await repoFrame( gh, route, 'code' );
		if ( ! f.repo ) return { title: route.owner + '/' + route.repo, items: f.items };
		const ref = f.repo.default_branch || 'HEAD';
		const [ lr, lang ] = await Promise.all( [ gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/contents?ref=${ encodeURIComponent( ref ) }` ), languages( gh, f.base ) ] );
		const items = [ ...f.items ];
		if ( lang ) items.push( lang );
		items.push( crumb( f.base, ref, '' ) );
		if ( Array.isArray( lr.data ) ) items.push( { t: 'files', rows: fileRows( lr.data, f.base, ref ) } ); else items.push( fail( lr, route, 'File list' ) );
		const rd = await readme( gh, f.base, ref, '', lr.data );
		if ( rd ) { items.push( { t: 'section', text: rd.name } ); items.push( ...rd.blocks ); }
		const s = staleNote( [ f.res, lr ] );
		return { title: `${ f.base.owner }/${ f.base.repo }`, items: s ? [ s, ...items ] : items };

	},

	async tree( gh, route ) {

		const f = await repoFrame( gh, route, 'code' );
		if ( ! f.repo ) return { title: route.repo, items: f.items };
		const ref = route.ref === 'HEAD' ? f.repo.default_branch || 'HEAD' : route.ref;
		const p = route.path ? '/' + route.path.split( '/' ).map( encodeURIComponent ).join( '/' ) : '';
		const lr = await gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/contents${ p }?ref=${ encodeURIComponent( ref ) }` );
		const items = [ ...f.items, crumb( f.base, ref, route.path ) ];
		if ( Array.isArray( lr.data ) ) {

			items.push( { t: 'files', rows: fileRows( lr.data, f.base, ref ), up: route.path ? { kind: 'tree', ...f.base, ref, path: route.path.split( '/' ).slice( 0, - 1 ).join( '/' ) } : null } );
			const rd = await readme( gh, f.base, ref, route.path, lr.data );
			if ( rd ) { items.push( { t: 'section', text: rd.name } ); items.push( ...rd.blocks ); }

		} else if ( lr.data && lr.data.type === 'file' ) {

			return LOAD.blob( gh, { ...route, kind: 'blob', ref } );

		} else items.push( fail( lr, route, 'Folder' ) );

		return { title: `${ route.path || f.base.repo } at ${ ref }`, items };

	},

	async blob( gh, route ) {

		const f = await repoFrame( gh, route, 'code' );
		if ( ! f.repo ) return { title: route.path, items: f.items };
		const ref = route.ref === 'HEAD' ? f.repo.default_branch || 'HEAD' : route.ref;
		const items = [ ...f.items, crumb( f.base, ref, route.path ) ];
		const res = await gh.raw( f.base.owner, f.base.repo, ref, route.path );
		const name = route.path.split( '/' ).pop();
		if ( typeof res.text !== 'string' ) { items.push( fail( res, route, 'File' ) ); return { title: name, items }; }
		let text = res.text;
		// a binary file ( a NUL in its first part ): no text view
		if ( /\u0000/.test( text.slice( 0, 8000 ) ) || /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|zip|gz|wasm|pdf|mp[34]|glb|bin|exe|dll|so)$/i.test( name ) ) {

			items.push( { t: 'note', tone: 'info', text: `${ name } is a binary file ( ${ bytes( text.length ) } ). Open on github.com to view or download it.` } );
			return { title: name, items };

		}

		const cut = text.length > MAX_FILE;
		if ( cut ) text = text.slice( 0, MAX_FILE );
		if ( /\.(md|markdown)$/i.test( name ) ) {

			items.push( { t: 'section', text: name } );
			items.push( ...parseMarkdown( text, { base: { ...f.base, ref, dir: route.path.split( '/' ).slice( 0, - 1 ).join( '/' ) } } ) );

		} else {

			let lines = highlightLines( text, langOf( name ) );
			const total = lines.length;
			if ( lines.length > MAX_LINES ) lines = lines.slice( 0, MAX_LINES );
			items.push( { t: 'src', lines, path: route.path, size: res.text.length, total, cut: cut || total > MAX_LINES } );

		}

		return { title: name, items };

	},

	async commits( gh, route ) {

		const f = await repoFrame( gh, route, 'commits' );
		if ( ! f.repo ) return { title: 'Commits', items: f.items };
		const res = await gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/commits?per_page=30${ route.ref ? '&sha=' + encodeURIComponent( route.ref ) : '' }` );
		const items = [ ...f.items ];
		if ( ! Array.isArray( res.data ) ) items.push( fail( res, route, 'Commit list' ) );
		else items.push( { t: 'rows', head: `Latest commits on ${ route.ref || f.repo.default_branch }`, rows: res.data.map( ( c ) => ( {
			title: str( ( c.commit?.message || '' ).split( '\n' )[ 0 ], 200 ), route: { kind: 'commit', ...f.base, sha: str( c.sha, 40 ) },
			sub: `${ str( c.author?.login || c.commit?.author?.name, 60 ) } committed ${ ago( c.commit?.author?.date ) }`, right: str( c.sha, 7 ), mono: true,
		} ) ) } );
		return { title: `Commits · ${ f.base.owner }/${ f.base.repo }`, items };

	},

	async commit( gh, route ) {

		const f = await repoFrame( gh, route, 'commits' );
		if ( ! f.repo ) return { title: 'Commit', items: f.items };
		const res = await gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/commits/${ route.sha }` );
		const c = res.data;
		const items = [ ...f.items ];
		if ( ! c ) { items.push( fail( res, route, 'Commit' ) ); return { title: route.sha, items }; }
		const msg = str( c.commit?.message, 4000 ).split( '\n' );
		items.push( { t: 'h', level: 2, inl: [ { text: msg[ 0 ] } ] } );
		if ( msg.slice( 1 ).join( '\n' ).trim() ) items.push( { t: 'code', lang: '', text: msg.slice( 1 ).join( '\n' ).trim() } );
		items.push( { t: 'note', tone: 'info', text: `${ str( c.author?.login || c.commit?.author?.name, 60 ) } committed ${ ago( c.commit?.author?.date ) } · ${ str( c.sha, 40 ) } · ${ c.files?.length || 0 } files changed, +${ c.stats?.additions || 0 } −${ c.stats?.deletions || 0 }` } );
		for ( const fl of ( c.files || [] ).slice( 0, 30 ) ) {

			const lines = String( fl.patch || '' ).split( '\n' ).slice( 0, 160 ).map( ( l ) => ( { text: l.slice( 0, 400 ), k: l[ 0 ] === '+' ? 'add' : l[ 0 ] === '-' ? 'del' : l.startsWith( '@@' ) ? 'hunk' : '' } ) );
			items.push( { t: 'diff', file: { name: str( fl.filename, 300 ), add: fl.additions, del: fl.deletions, status: str( fl.status, 20 ), route: fl.status === 'removed' ? null : { kind: 'blob', ...f.base, ref: str( c.sha, 40 ), path: str( fl.filename, 1000 ) } }, lines } );

		}

		return { title: msg[ 0 ].slice( 0, 80 ), items };

	},

	async releases( gh, route ) {

		const f = await repoFrame( gh, route, 'releases' );
		if ( ! f.repo ) return { title: 'Releases', items: f.items };
		const res = await gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/releases?per_page=10` );
		const items = [ ...f.items ];
		if ( ! Array.isArray( res.data ) ) items.push( fail( res, route, 'Release list' ) );
		else if ( ! res.data.length ) items.push( { t: 'note', tone: 'info', text: 'There are no releases published here yet.' } );
		else for ( const r of res.data ) {

			items.push( { t: 'h', level: 2, inl: [ { text: str( r.name || r.tag_name, 200 ) } ] } );
			items.push( { t: 'note', tone: r.prerelease ? 'warn' : 'ok', text: `${ str( r.tag_name, 100 ) }${ r.prerelease ? ' · pre-release' : '' } · ${ ago( r.published_at || r.created_at ) } by ${ str( r.author?.login, 60 ) }${ r.assets?.length ? ` · ${ r.assets.length } assets` : '' }` } );
			if ( r.body ) items.push( ...parseMarkdown( str( r.body, 20000 ), { base: { ...f.base, ref: r.tag_name, dir: '' } } ) );
			items.push( { t: 'hr' } );

		}

		return { title: `Releases · ${ f.base.owner }/${ f.base.repo }`, items };

	},

	async issues( gh, route ) {

		const f = await repoFrame( gh, route, route.pr ? 'pulls' : 'issues' );
		if ( ! f.repo ) return { title: route.pr ? 'Pull requests' : 'Issues', items: f.items };
		const res = await gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/${ route.pr ? 'pulls' : 'issues' }?state=open&per_page=30` );
		const items = [ ...f.items ];
		if ( ! Array.isArray( res.data ) ) { items.push( fail( res, route, route.pr ? 'Pull request list' : 'Issue list' ) ); return { title: 'Issues', items }; }
		const list = route.pr ? res.data : res.data.filter( ( i ) => ! i.pull_request );
		if ( ! list.length ) items.push( { t: 'note', tone: 'ok', text: route.pr ? 'No open pull requests.' : 'No open issues. All clear.' } );
		else items.push( { t: 'rows', head: `${ list.length } open ${ route.pr ? 'pull requests' : 'issues' }`, rows: list.map( ( i ) => ( {
			title: str( i.title, 300 ), route: { kind: 'issue', ...f.base, number: i.number, pr: !! route.pr }, tone: i.draft ? 'dim' : 'ok', badge: i.draft ? 'Draft' : '',
			sub: `#${ i.number } opened ${ ago( i.created_at ) } by ${ str( i.user?.login, 60 ) }${ ( i.labels || [] ).length ? ' · ' + i.labels.slice( 0, 4 ).map( ( l ) => str( l.name, 30 ) ).join( ', ' ) : '' }`,
			right: i.comments ? `💬 ${ i.comments }` : '', icon: route.pr ? '⇄' : '◉',
		} ) ) } );
		return { title: `${ route.pr ? 'Pull requests' : 'Issues' } · ${ f.base.owner }/${ f.base.repo }`, items };

	},

	async issue( gh, route ) {

		const f = await repoFrame( gh, route, route.pr ? 'pulls' : 'issues' );
		if ( ! f.repo ) return { title: '#' + route.number, items: f.items };
		const [ res, cr ] = await Promise.all( [ gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/issues/${ route.number }` ), gh.api( `/repos/${ f.base.owner }/${ f.base.repo }/issues/${ route.number }/comments?per_page=20` ) ] );
		const i = res.data;
		const items = [ ...f.items ];
		if ( ! i ) { items.push( fail( res, route, 'Issue' ) ); return { title: '#' + route.number, items }; }
		const pr = !! i.pull_request;
		const state = pr && i.pull_request.merged_at ? 'merged' : i.state;
		items.push( { t: 'h', level: 1, inl: [ { text: `${ str( i.title, 300 ) }  #${ i.number }` } ] } );
		items.push( { t: 'note', tone: state === 'open' ? 'ok' : state === 'merged' ? 'merged' : 'closed', text: `${ state.toUpperCase() } · ${ str( i.user?.login, 60 ) } opened this ${ ago( i.created_at ) } · ${ i.comments } comments` } );
		const base = { ...f.base, ref: f.repo.default_branch, dir: '' };
		items.push( { t: 'section', text: `${ str( i.user?.login, 60 ) } wrote` } );
		items.push( ...( i.body ? parseMarkdown( str( i.body, 40000 ), { base } ) : [ { t: 'p', inl: [ { text: 'No description provided.', i: true } ] } ] ) );
		for ( const c of Array.isArray( cr.data ) ? cr.data : [] ) {

			items.push( { t: 'section', text: `${ str( c.user?.login, 60 ) } commented ${ ago( c.created_at ) }` } );
			items.push( ...parseMarkdown( str( c.body, 20000 ), { base } ) );

		}

		return { title: `${ str( i.title, 80 ) } · #${ i.number }`, items };

	},

	async search( gh, route ) {

		const q = route.q.trim();
		const items = [ { t: 'tabs', items: [
			{ label: 'Repositories', route: { kind: 'search', q, type: 'repositories' }, on: route.type !== 'users' },
			{ label: 'Users', route: { kind: 'search', q, type: 'users' }, on: route.type === 'users' },
		] } ];
		if ( ! q ) { items.push( { t: 'note', tone: 'info', text: 'Type words in the address bar to search GitHub.' } ); return { title: 'Search', items }; }
		const res = await gh.api( `/search/${ route.type === 'users' ? 'users' : 'repositories' }?q=${ encodeURIComponent( q ) }&per_page=25` );
		const list = res.data && Array.isArray( res.data.items ) ? res.data.items : null;
		if ( ! list ) { items.push( fail( res, route, 'Search' ) ); return { title: 'Search: ' + q, items }; }
		const head = `${ num( res.data.total_count ) } ${ route.type === 'users' ? 'users' : 'repositories' } for “${ q }”`;
		items.push( { t: 'rows', head, rows: route.type === 'users' ? list.map( ( u ) => ( {
			title: str( u.login, 60 ), route: { kind: 'user', owner: str( u.login, 60 ), tab: 'overview' }, sub: u.type === 'Organization' ? 'Organization' : 'User', icon: '◎',
		} ) ) : list.map( ( r ) => ( {
			title: str( r.full_name, 140 ), route: { kind: 'repo', owner: str( r.owner?.login, 60 ), repo: str( r.name, 100 ) }, sub: str( r.description, 200 ),
			dot: r.language ? { color: langColor( r.language ), label: str( r.language, 40 ) } : null, right: `★ ${ num( r.stargazers_count ) }   ${ ago( r.pushed_at ) }`,
		} ) ) } );
		return { title: 'Search: ' + q, items };

	},

};

export async function loadPage( gh, route ) {

	if ( ! route || route.kind === 'error' ) return { title: 'Address', route, items: [ { t: 'note', tone: 'warn', text: route ? route.text : 'Nothing to open' } ] };
	const fn = LOAD[ route.kind ];
	if ( ! fn ) return { title: 'GitHub', route, items: [ { t: 'note', tone: 'warn', text: 'This page has no hologram view. Open on github.com.' } ] };
	try {

		const p = await fn( gh, route );
		return { ...p, route, url: routeUrl( route ) };

	} catch ( e ) {

		return { title: 'Error', route, items: [ { t: 'note', tone: 'warn', text: 'This page could not be shown: ' + String( e && e.message || e ).slice( 0, 200 ) } ] };

	}

}
