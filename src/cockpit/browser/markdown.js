// Markdown ( GitHub flavoured, the common part ) to a plain block model the holo browser paints on its canvas. Nothing here is ever
// handed to the DOM: the output is data ( strings, levels, link targets ), so a README cannot run script. Even so it is sanitised the
// way an HTML renderer would be: raw HTML is reduced to text, with only a few tags understood ( a, img, br, headings, emphasis, code,
// details / summary ) and every attribute but href / src / alt dropped; script, style, iframe, object and comments go with their
// contents; every link and image source goes through safeUrl, which keeps http(s) and mailto only, resolves relative paths against
// the repository, and drops anything else ( javascript:, data:, vbscript:, file:, protocol-relative tricks, control characters ).
//
//   parseMarkdown( src, { base } ) -> [ block ]   base: { owner, repo, ref, dir } for relative links ( optional )
//   block: { t: 'h', level, inl } | { t: 'p', inl } | { t: 'li', depth, mark, inl } | { t: 'code', lang, text } | { t: 'quote', inl }
//          | { t: 'hr' } | { t: 'table', rows: [ [ inl ] ], head: true }
//   inl: [ { text, b, i, s, code, href, img } ]   img: an image's alt text shown as a chip ( images are never loaded )
//   safeUrl( href, base ) -> string | null

const MAX_SRC = 400000; // characters of markdown parsed ( a huge README is cut, with a note )

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', larr: '←', rarr: '→', middot: '·', bull: '•', times: '×' };

export function decodeEntities( s ) {

	return s.replace( /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, ( m, e ) => {

		if ( e[ 0 ] === '#' ) {

			const n = e[ 1 ] === 'x' || e[ 1 ] === 'X' ? parseInt( e.slice( 2 ), 16 ) : parseInt( e.slice( 1 ), 10 );
			// no control characters or surrogates out of an entity
			if ( ! Number.isFinite( n ) || n < 32 || ( n >= 0x7f && n < 0xa0 ) || ( n >= 0xd800 && n <= 0xdfff ) || n > 0x10ffff ) return '';
			return String.fromCodePoint( n );

		}

		const v = ENT[ e.toLowerCase() ];
		return v === undefined ? m : v;

	} );

}

const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;

// a link target that is safe to follow: http(s) or mailto, absolute; a relative path resolved on github.com against base; a #fragment
// kept as is ( the page's own anchors ). Anything else: null
export function safeUrl( href, base = null ) {

	if ( typeof href !== 'string' ) return null;
	let h = decodeEntities( href ).trim();
	// control characters, whitespace inside, or backslashes ( browsers read them as slashes ): refuse
	if ( ! h || h.length > 2048 || /[\u0000-\u001f\u007f\s\\]/.test( h ) ) return null;
	if ( h[ 0 ] === '#' ) return /^#[\w\-.:%]*$/.test( h ) ? h : null;
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec( h );
	if ( scheme ) {

		const s = scheme[ 1 ].toLowerCase();
		if ( s === 'mailto' ) return /^mailto:[^<>"']+$/i.test( h ) ? h : null;
		if ( s !== 'http' && s !== 'https' ) return null;
		try { const u = new URL( h ); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; }

	}

	if ( h.startsWith( '//' ) ) return null; // protocol relative: refuse rather than guess
	if ( ! base || ! SAFE_NAME.test( base.owner || '' ) || ! SAFE_NAME.test( base.repo || '' ) ) return null;
	// relative to the file's directory in the repository ( or the repository root for a leading slash )
	const [ pathPart, frag = '' ] = h.split( '#' );
	const [ p ] = pathPart.split( '?' );
	const parts = p.startsWith( '/' ) ? [] : ( base.dir || '' ).split( '/' ).filter( Boolean );
	for ( const seg of p.split( '/' ) ) {

		if ( ! seg || seg === '.' ) continue;
		if ( seg === '..' ) parts.pop(); else parts.push( seg );

	}

	const ref = base.ref || 'HEAD';
	const path = parts.map( encodeURIComponent ).join( '/' );
	const kind = /\.[a-z0-9]{1,8}$/i.test( p ) || ! p.endsWith( '/' ) ? 'blob' : 'tree';
	return `https://github.com/${ base.owner }/${ base.repo }/${ path ? kind + '/' + encodeURIComponent( ref ) + '/' + path : '' }${ frag && /^[\w\-.:%]*$/.test( frag ) ? '#' + frag : '' }`;

}

// ---------------------------------------------------------------------------------------------------------------------- raw HTML

const attr = ( tag, name ) => {

	const m = new RegExp( '\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i' ).exec( tag );
	return m ? ( m[ 1 ] ?? m[ 2 ] ?? m[ 3 ] ?? '' ) : null;

};

// raw HTML in markdown reduced to markdown-ish text: dangerous elements removed with their contents, the understood tags rewritten,
// every other tag dropped ( its text stays )
export function stripHtml( src, base ) {

	let s = src.replace( /<!--[\s\S]*?(-->|$)/g, '' );
	s = s.replace( /<(script|style|iframe|object|embed|noscript|template|svg|math|form|textarea|select|button)\b[\s\S]*?(<\/\1\s*>|$)/gi, '' );
	s = s.replace( /<(script|style|iframe|object|embed|noscript|template|svg|math|form|textarea|select|button|input|link|meta|base)\b[^>]*>/gi, '' );
	s = s.replace( /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, ( m, n, t ) => '\n\n' + '#'.repeat( Number( n ) ) + ' ' + t.replace( /\s+/g, ' ' ).trim() + '\n\n' );
	s = s.replace( /<img\b[^>]*>/gi, ( tag ) => {

		const src = safeUrl( attr( tag, 'src' ) || '', base ), alt = ( attr( tag, 'alt' ) || attr( tag, 'title' ) || 'image' ).replace( /[[\]]/g, '' );
		return src ? `![${ alt }](${ src })` : alt ? `[${ alt }]` : '';

	} );
	s = s.replace( /<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi, ( m, inner ) => {

		const href = safeUrl( attr( m, 'href' ) || '', base );
		const label = inner.trim();
		return href ? `[${ label.replace( /\]\(/g, '] (' ) }](${ href })` : label;

	} );
	s = s.replace( /<br\s*\/?>/gi, '  \n' );
	s = s.replace( /<\/?(b|strong)\b[^>]*>/gi, '**' ).replace( /<\/?(i|em)\b[^>]*>/gi, '*' ).replace( /<\/?(code|kbd|samp)\b[^>]*>/gi, '`' );
	s = s.replace( /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/gi, ( m, t ) => '\n\n**▸ ' + t.trim() + '**\n\n' );
	s = s.replace( /<\/?(p|div|details|section|center|table|tr|ul|ol|blockquote|picture|figure|figcaption|dl|dd|dt)\b[^>]*>/gi, '\n\n' );
	s = s.replace( /<li\b[^>]*>/gi, '\n- ' ).replace( /<\/(li|td|th)\s*>/gi, ' ' );
	s = s.replace( /<\/?[a-z][a-z0-9-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, '' ); // anything else
	return s;

}

// ---------------------------------------------------------------------------------------------------------------------- inline

export function parseInline( src, base ) {

	const out = [];
	const push = ( text, st ) => { if ( text ) out.push( { text, ...st } ); };
	const walk = ( s, st ) => {

		let buf = '';
		let i = 0;
		const flush = () => { push( buf, st ); buf = ''; };
		while ( i < s.length ) {

			const c = s[ i ];
			if ( c === '\\' && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!|~<>]/.test( s[ i + 1 ] ) ) { buf += s[ i + 1 ]; i += 2; continue; }
			if ( c === '`' ) {

				const n = /^`+/.exec( s.slice( i ) )[ 0 ].length, end = s.indexOf( '`'.repeat( n ), i + n );
				if ( end > 0 ) { flush(); push( s.slice( i + n, end ).replace( /\n/g, ' ' ).trim() || ' ', { ...st, code: true } ); i = end + n; continue; }

			}

			// image ![alt](src) and link [text](href), with a nested image inside a link ( a badge that links )
			if ( c === '!' && s[ i + 1 ] === '[' || c === '[' ) {

				const img = c === '!';
				const open = img ? i + 1 : i;
				let depth = 0, j = open;
				for ( ; j < s.length; j ++ ) { if ( s[ j ] === '\\' ) { j ++; continue; } if ( s[ j ] === '[' ) depth ++; else if ( s[ j ] === ']' && -- depth === 0 ) break; }
				const m = j < s.length && s[ j + 1 ] === '(' ? /^\(\s*<?([^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec( s.slice( j + 1 ) ) : null;
				if ( m ) {

					flush();
					const label = s.slice( open + 1, j ), url = safeUrl( m[ 1 ], base );
					if ( img ) push( label.replace( /[*_`]/g, '' ).trim() || 'image', { ...st, img: true, href: st.href || url || undefined } );
					else walk( label, url ? { ...st, href: url } : st );
					i = j + 1 + m[ 0 ].length;
					continue;

				}

			}

			// autolinks: <https://...> and bare urls
			if ( c === '<' ) {

				const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec( s.slice( i ) );
				if ( m ) { flush(); const u = safeUrl( m[ 1 ] ); push( m[ 1 ], u ? { ...st, href: u } : st ); i += m[ 0 ].length; continue; }

			}

			if ( ( c === 'h' || c === 'w' ) && ! st.href && /^(https?:\/\/|www\.)/i.test( s.slice( i, i + 8 ) ) && ( i === 0 || /[\s(]/.test( s[ i - 1 ] ) ) ) {

				const m = /^(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?)'"*_]/i.exec( s.slice( i ) );
				if ( m ) { flush(); const u = safeUrl( m[ 0 ].startsWith( 'www.' ) ? 'https://' + m[ 0 ] : m[ 0 ] ); push( m[ 0 ], u ? { ...st, href: u } : st ); i += m[ 0 ].length; continue; }

			}

			// emphasis: ** __ ( bold ), * _ ( italic ), ~~ ( struck )
			if ( c === '*' || c === '_' || c === '~' ) {

				const two = s[ i + 1 ] === c;
				if ( c === '~' && ! two ) { buf += c; i ++; continue; }
				const mark = two ? c + c : c;
				const intraword = c === '_' && i > 0 && /\w/.test( s[ i - 1 ] );
				const end = intraword ? - 1 : s.indexOf( mark, i + mark.length );
				if ( end > i + mark.length && ! /\s/.test( s[ i + mark.length ] ) && ! /\s/.test( s[ end - 1 ] ) ) {

					flush();
					const k = c === '~' ? { s: true } : two ? { b: true } : { i: true };
					walk( s.slice( i + mark.length, end ), { ...st, ...k } );
					i = end + mark.length;
					continue;

				}

			}

			buf += c;
			i ++;

		}

		flush();

	};

	walk( src, {} );
	// a run of plain spans merged, whitespace folded ( a hard break is kept as \n )
	const merged = [];
	for ( const sp of out ) {

		sp.text = decodeEntities( sp.code ? sp.text : sp.text.replace( / {2,}\n/g, '\u2028' ).replace( /\s+/g, ' ' ).replace( /\u2028/g, '\n' ) );
		const last = merged[ merged.length - 1 ];
		if ( last && ! last.code && ! sp.code && ! last.img && ! sp.img && last.b === sp.b && last.i === sp.i && last.s === sp.s && last.href === sp.href ) last.text += sp.text;
		else merged.push( sp );

	}

	return merged;

}

// ---------------------------------------------------------------------------------------------------------------------- blocks

export function parseMarkdown( src, opts = {} ) {

	const base = opts.base || null;
	let text = String( src || '' ).replace( /\r\n?/g, '\n' );
	let cut = false;
	if ( text.length > MAX_SRC ) { text = text.slice( 0, MAX_SRC ); cut = true; }
	// fenced code is kept apart from the HTML stripping: its text is shown as written
	const fences = [];
	text = text.replace( /^( {0,3})(```+|~~~+)[ \t]*([^\n`]*)\n([\s\S]*?)(?:\n {0,3}\2[ \t]*(?=\n|(?![\s\S]))|(?![\s\S]))/gm, ( m, ind, f, lang, body ) => {

		fences.push( { lang: lang.trim().split( /\s/ )[ 0 ].slice( 0, 20 ), text: body } );
		return `\n\u0000F${ fences.length - 1 }\u0000\n`;

	} );
	text = stripHtml( text, base );
	const lines = text.split( '\n' );
	const blocks = [];
	let para = [];
	const inl = ( s ) => parseInline( s, base );
	const endPara = () => { if ( para.length ) { blocks.push( { t: 'p', inl: inl( para.join( '\n' ) ) } ); para = []; } };

	for ( let n = 0; n < lines.length; n ++ ) {

		const line = lines[ n ];
		const fm = /^\u0000F(\d+)\u0000$/.exec( line.trim() );
		if ( fm ) { endPara(); const f = fences[ Number( fm[ 1 ] ) ]; blocks.push( { t: 'code', lang: f.lang, text: f.text.replace( /\u0000/g, '' ) } ); continue; }
		if ( ! line.trim() ) { endPara(); continue; }
		let m;
		if ( ( m = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec( line ) ) ) { endPara(); blocks.push( { t: 'h', level: m[ 1 ].length, inl: inl( m[ 2 ] ) } ); continue; }
		if ( /^ {0,3}([-*_])(\s*\1){2,}\s*$/.test( line ) ) { endPara(); blocks.push( { t: 'hr' } ); continue; }
		// setext headings
		if ( para.length && /^ {0,3}(=+|-+)\s*$/.test( line ) ) { const lv = line.trim()[ 0 ] === '=' ? 1 : 2; blocks.push( { t: 'h', level: lv, inl: inl( para.join( ' ' ) ) } ); para = []; continue; }
		if ( ( m = /^\s*>\s?(.*)$/.exec( line ) ) ) {

			endPara();
			const q = [ m[ 1 ] ];
			while ( n + 1 < lines.length && ( m = /^\s*>\s?(.*)$/.exec( lines[ n + 1 ] ) ) ) { q.push( m[ 1 ] ); n ++; }
			const body = q.join( '\n' ).replace( /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, ( x, k ) => k.toUpperCase() + ': ' );
			blocks.push( { t: 'quote', inl: inl( body ) } );
			continue;

		}

		if ( ( m = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec( line ) ) ) {

			endPara();
			const depth = Math.min( 4, Math.floor( m[ 1 ].replace( /\t/g, '    ' ).length / 2 ) );
			let body = m[ 3 ], mark = /\d/.test( m[ 2 ] ) ? m[ 2 ].replace( ')', '.' ) : '•';
			const task = /^\[([ xX])\]\s+/.exec( body );
			if ( task ) { mark = task[ 1 ] === ' ' ? '☐' : '☑'; body = body.slice( task[ 0 ].length ); }
			// lazy continuation lines
			while ( n + 1 < lines.length && lines[ n + 1 ].trim() && /^\s{2,}\S/.test( lines[ n + 1 ] ) && ! /^\s*([-*+]|\d{1,9}[.)])\s+/.test( lines[ n + 1 ] ) ) body += ' ' + lines[ ++ n ].trim();
			blocks.push( { t: 'li', depth, mark, inl: inl( body ) } );
			continue;

		}

		// tables: a header row, a delimiter row, body rows
		if ( line.includes( '|' ) && n + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test( lines[ n + 1 ] ) ) {

			endPara();
			const cells = ( l ) => l.trim().replace( /^\||\|$/g, '' ).split( /(?<!\\)\|/ ).map( ( c ) => inl( c.trim() ) );
			const rows = [ cells( line ) ];
			n ++;
			while ( n + 1 < lines.length && lines[ n + 1 ].includes( '|' ) && lines[ n + 1 ].trim() ) rows.push( cells( lines[ ++ n ] ) );
			blocks.push( { t: 'table', rows: rows.slice( 0, 200 ), head: true } );
			continue;

		}

		// indented code ( only outside a paragraph )
		if ( ! para.length && /^( {4}|\t)/.test( line ) ) {

			const c = [ line.replace( /^( {4}|\t)/, '' ) ];
			while ( n + 1 < lines.length && ( /^( {4}|\t)/.test( lines[ n + 1 ] ) || ! lines[ n + 1 ].trim() ) ) c.push( lines[ ++ n ].replace( /^( {4}|\t)/, '' ) );
			while ( c.length && ! c[ c.length - 1 ].trim() ) c.pop();
			blocks.push( { t: 'code', lang: '', text: c.join( '\n' ) } );
			continue;

		}

		para.push( line );

	}

	endPara();
	if ( cut ) blocks.push( { t: 'p', inl: [ { text: '… README cut here: too long to show on the hologram. Open on github.com for the rest.', i: true } ] } );
	return blocks;

}

// the plain text of an inline run ( tests, search, the page title )
export const inlineText = ( inl ) => ( inl || [] ).map( ( s ) => s.text ).join( '' );
