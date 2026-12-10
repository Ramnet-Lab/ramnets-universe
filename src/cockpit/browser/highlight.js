// A small syntax colourer for the holo browser's file view: one pass of regular expressions per line, enough to read code by
// ( comments, strings, numbers, keywords, types, punctuation ), not a parser. Block comments carry across lines.
//
//   highlightLines( text, lang ) -> [ [ { text, k } ] ]   k: '' | 'com' | 'str' | 'num' | 'kw' | 'type' | 'fn' | 'pun' | 'key' | 'head'
//   langOf( path ) -> a language key

const KW = {
	js: 'break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield async await null undefined true false',
	py: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False self',
	rs: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
	go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
	c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace template typename public private protected virtual override new delete nullptr true false bool using',
	wgsl: 'fn let var const struct return if else for loop break continue switch case default discard true false override alias uniform storage read write',
	sh: 'if then else elif fi for while do done case esac in function return local export echo exit set unset',
	rb: 'def end if elsif else unless while until for in do return class module self nil true false yield begin rescue ensure require',
	java: 'abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long new package private protected public return short static super switch this throw throws try void while null true false var',
};
KW.ts = KW.js + ' interface type enum implements private public protected readonly declare namespace abstract keyof as is';
KW.cpp = KW.c;
KW.glsl = KW.c + ' uniform in out vec2 vec3 vec4 mat3 mat4 sampler2D precision highp mediump lowp';
const SETS = {};
for ( const k in KW ) SETS[ k ] = new Set( KW[ k ].split( ' ' ) );

const EXT = {
	js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'ts', tsx: 'ts', py: 'py', rs: 'rs', go: 'go', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
	wgsl: 'wgsl', glsl: 'glsl', vert: 'glsl', frag: 'glsl', sh: 'sh', bash: 'sh', zsh: 'sh', rb: 'rb', java: 'java', kt: 'java', cs: 'java', swift: 'java',
	json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'toml', css: 'css', scss: 'css', html: 'html', xml: 'html', svg: 'html', md: 'md', markdown: 'md',
};

export function langOf( path ) {

	const name = String( path || '' ).split( '/' ).pop().toLowerCase();
	if ( name === 'dockerfile' || name === 'makefile' ) return 'sh';
	const ext = name.includes( '.' ) ? name.split( '.' ).pop() : '';
	return EXT[ ext ] || '';

}

const HASH_COMMENT = new Set( [ 'py', 'sh', 'rb', 'yaml', 'toml' ] );

export function highlightLines( text, lang ) {

	const lines = String( text ).replace( /\r\n?/g, '\n' ).split( '\n' );
	const kws = SETS[ lang ] || null;
	const out = [];
	let inBlock = false; // inside /* */ ( or <!-- --> for html )
	const blockEnd = lang === 'html' ? '-->' : '*/';
	const cLike = kws && ! HASH_COMMENT.has( lang ) || lang === 'css' || lang === 'json';
	for ( const raw of lines ) {

		const line = raw.replace( /\t/g, '    ' );
		const toks = [];
		const add = ( t, k = '' ) => { if ( ! t ) return; const l = toks[ toks.length - 1 ]; if ( l && l.k === k ) l.text += t; else toks.push( { text: t, k } ); };
		let i = 0;
		if ( lang === 'md' ) { add( line, /^#{1,6}\s/.test( line ) ? 'head' : /^\s*([-*+]|\d+\.)\s/.test( line ) ? 'kw' : /^\s*(```|~~~)/.test( line ) ? 'com' : '' ); out.push( toks ); continue; }
		while ( i < line.length ) {

			if ( inBlock ) {

				const e = line.indexOf( blockEnd, i );
				if ( e < 0 ) { add( line.slice( i ), 'com' ); i = line.length; break; }
				add( line.slice( i, e + blockEnd.length ), 'com' ); i = e + blockEnd.length; inBlock = false; continue;

			}

			const rest = line.slice( i );
			let m;
			if ( ( cLike || lang === 'html' ) && rest.startsWith( lang === 'html' ? '<!--' : '/*' ) ) { inBlock = true; continue; }
			if ( ( cLike && lang !== 'css' && rest.startsWith( '//' ) ) || ( HASH_COMMENT.has( lang ) && rest[ 0 ] === '#' ) || ( lang === 'sh' && rest[ 0 ] === '#' ) ) { add( rest, 'com' ); break; }
			if ( ( m = /^("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)/.exec( rest ) ) ) {

				// a JSON key is a string followed by a colon
				const isKey = ( lang === 'json' || lang === 'yaml' ) && /^\s*:/.test( rest.slice( m[ 0 ].length ) );
				add( m[ 0 ], isKey ? 'key' : 'str' ); i += m[ 0 ].length; continue;

			}

			if ( ( m = /^(0x[0-9a-f_]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?[a-z]{0,3})\b/i.exec( rest ) ) && ! /\w/.test( line[ i - 1 ] || '' ) ) { add( m[ 0 ], 'num' ); i += m[ 0 ].length; continue; }
			if ( ( m = /^[A-Za-z_$][\w$]*/.exec( rest ) ) ) {

				const w = m[ 0 ], after = rest.slice( w.length );
				let k = '';
				if ( ( lang === 'yaml' || lang === 'toml' ) && /^\s*[:=]/.test( after ) && ! line.slice( 0, i ).trim().replace( /^-\s*/, '' ) ) k = 'key';
				else if ( kws && kws.has( w ) ) k = 'kw';
				else if ( /^\s*\(/.test( after ) ) k = 'fn';
				else if ( /^[A-Z][a-z0-9]/.test( w ) && kws ) k = 'type';
				add( w, k ); i += w.length; continue;

			}

			if ( lang === 'html' && ( m = /^<\/?[A-Za-z][\w-]*|^\/?>/.exec( rest ) ) ) { add( m[ 0 ], 'kw' ); i += m[ 0 ].length; continue; }
			if ( /[{}()[\];,.:=<>+\-*/%!&|^~?@]/.test( rest[ 0 ] ) ) { add( rest[ 0 ], 'pun' ); i ++; continue; }
			add( rest[ 0 ] ); i ++;

		}

		out.push( toks );

	}

	return out;

}
