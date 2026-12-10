// The holo browser's addresses: what the address bar takes ( a github.com URL, "owner/repo/...", a path, or words to search for )
// parsed into a route, and a route back to its github.com URL ( the "Open on github.com" action, the address shown ).
//
//   parseAddress( text ) -> route
//   route: { kind: 'user', owner, tab: 'overview' | 'repositories' } | { kind: 'repo', owner, repo }
//        | { kind: 'tree', owner, repo, ref, path } | { kind: 'blob', owner, repo, ref, path }
//        | { kind: 'commits', owner, repo, ref } | { kind: 'commit', owner, repo, sha }
//        | { kind: 'releases', owner, repo } | { kind: 'issues', owner, repo, pr: bool, state }
//        | { kind: 'issue', owner, repo, number, pr: bool } | { kind: 'search', q, type: 'repositories' | 'users' }
//        | { kind: 'error', text }
//   routeUrl( route ) -> 'https://github.com/...'

const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/; // a GitHub login
const REPO = /^[A-Za-z0-9_.-]{1,100}$/;
const REF = /^[A-Za-z0-9_.\-/]{1,200}$/;
const RESERVED = new Set( [ 'search', 'settings', 'login', 'about', 'pricing', 'explore', 'topics', 'trending', 'features', 'orgs', 'marketplace', 'notifications', 'new', 'sponsors' ] );

const dec = ( s ) => { try { return decodeURIComponent( s ); } catch { return s; } };

export function parseAddress( input ) {

	let s = String( input ?? '' ).trim();
	if ( ! s ) return { kind: 'error', text: 'Type an address' };
	// words with spaces, or a "?q=" alone: a search
	const qs = /^(?:https?:\/\/)?(?:www\.)?github\.com\/search\?(.*)$/i.exec( s );
	if ( qs ) {

		const p = new URLSearchParams( qs[ 1 ] );
		return { kind: 'search', q: ( p.get( 'q' ) || '' ).slice( 0, 200 ), type: p.get( 'type' ) === 'users' ? 'users' : 'repositories' };

	}

	if ( /\s/.test( s ) || /^[?]/.test( s ) ) return { kind: 'search', q: s.replace( /^\?(q=)?/, '' ).slice( 0, 200 ), type: 'repositories' };
	s = s.replace( /^(?:https?:\/\/)?(?:www\.)?github\.com/i, '' );
	if ( /^[a-z][a-z0-9+.-]*:/i.test( s ) ) return { kind: 'error', text: 'Only github.com addresses open here' };
	let tab = 'overview';
	const q = s.indexOf( '?' );
	if ( q >= 0 ) { const p = new URLSearchParams( s.slice( q + 1 ) ); if ( p.get( 'tab' ) === 'repositories' ) tab = 'repositories'; s = s.slice( 0, q ); }
	s = s.replace( /#.*$/, '' );
	const parts = s.split( '/' ).filter( Boolean ).map( dec );
	if ( ! parts.length ) return { kind: 'user', owner: 'Ramnet-Lab', tab };
	const [ owner, repo, kind, ...rest ] = parts;
	if ( RESERVED.has( owner.toLowerCase() ) || ! NAME.test( owner ) ) {

		// a single word that is no login: search for it
		return parts.length === 1 ? { kind: 'search', q: owner.slice( 0, 200 ), type: 'repositories' } : { kind: 'error', text: 'Not a GitHub address: ' + s.slice( 0, 60 ) };

	}

	if ( ! repo ) return { kind: 'user', owner, tab };
	const r = repo.replace( /\.git$/, '' );
	if ( ! REPO.test( r ) ) return { kind: 'error', text: 'Not a repository name: ' + repo.slice( 0, 60 ) };
	const base = { owner, repo: r };
	if ( ! kind ) return { kind: 'repo', ...base };
	switch ( kind ) {

		case 'tree': case 'blob': {

			const ref = rest[ 0 ] || 'HEAD';
			if ( ! REF.test( ref ) ) return { kind: 'error', text: 'Not a branch or tag: ' + ref.slice( 0, 60 ) };
			const path = rest.slice( 1 ).join( '/' );
			if ( kind === 'blob' && ! path ) return { kind: 'tree', ...base, ref, path: '' };
			return { kind, ...base, ref, path };

		}

		case 'commits': return { kind: 'commits', ...base, ref: rest[ 0 ] && REF.test( rest[ 0 ] ) ? rest[ 0 ] : null };
		case 'commit': return /^[0-9a-f]{4,40}$/i.test( rest[ 0 ] || '' ) ? { kind: 'commit', ...base, sha: rest[ 0 ] } : { kind: 'commits', ...base, ref: null };
		case 'releases': return { kind: 'releases', ...base };
		case 'issues': case 'pulls': {

			const pr = kind === 'pulls';
			if ( rest[ 0 ] && /^\d{1,9}$/.test( rest[ 0 ] ) ) return { kind: 'issue', ...base, number: Number( rest[ 0 ] ), pr };
			return { kind: 'issues', ...base, pr, state: 'open' };

		}

		case 'pull': return /^\d{1,9}$/.test( rest[ 0 ] || '' ) ? { kind: 'issue', ...base, number: Number( rest[ 0 ] ), pr: true } : { kind: 'issues', ...base, pr: true, state: 'open' };
		default: return { kind: 'repo', ...base };

	}

}

const enc = ( p ) => String( p || '' ).split( '/' ).filter( Boolean ).map( encodeURIComponent ).join( '/' );

export function routeUrl( r ) {

	const G = 'https://github.com';
	if ( ! r ) return G;
	const repo = r.owner && r.repo ? `${ G }/${ encodeURIComponent( r.owner ) }/${ encodeURIComponent( r.repo ) }` : null;
	switch ( r.kind ) {

		case 'user': return `${ G }/${ encodeURIComponent( r.owner ) }${ r.tab === 'repositories' ? '?tab=repositories' : '' }`;
		case 'repo': return repo;
		case 'tree': return r.path ? `${ repo }/tree/${ enc( r.ref ) }/${ enc( r.path ) }` : r.ref && r.ref !== 'HEAD' ? `${ repo }/tree/${ enc( r.ref ) }` : repo;
		case 'blob': return `${ repo }/blob/${ enc( r.ref ) }/${ enc( r.path ) }`;
		case 'commits': return r.ref ? `${ repo }/commits/${ enc( r.ref ) }` : `${ repo }/commits`;
		case 'commit': return `${ repo }/commit/${ encodeURIComponent( r.sha ) }`;
		case 'releases': return `${ repo }/releases`;
		case 'issues': return `${ repo }/${ r.pr ? 'pulls' : 'issues' }`;
		case 'issue': return `${ repo }/${ r.pr ? 'pull' : 'issues' }/${ r.number }`;
		case 'search': return `${ G }/search?q=${ encodeURIComponent( r.q || '' ) }&type=${ r.type === 'users' ? 'users' : 'repositories' }`;
		default: return G;

	}

}

// what the address bar shows: the URL without the scheme
export const routeText = ( r ) => routeUrl( r ).replace( /^https:\/\//, '' );

// a github.com link inside a page ( README, profile ) as a route when the browser can show it, else null ( it opens in a new tab )
export function linkRoute( href ) {

	if ( ! /^https:\/\/(www\.)?github\.com\//i.test( href || '' ) ) return null;
	const r = parseAddress( href );
	return r.kind === 'error' ? null : r;

}
