// SPECTROGRAPH: the target's spectrum as it arrives at the craft, on a log-wavelength axis from hard X-rays to 21 cm radio.
// Its light is shifted on the way ( z1 = gravity x Doppler: a star's surface sits a few M from the centre's mass, so its lines are
// strongly redshifted; the craft's own motion adds the Doppler part ), and the line IDs ride the shift. Band presets, wheel zoom about
// the pointer, a click marks a wavelength, HOLD keeps the current spectrum as a reference to compare against the next target.

import { SciScreen, SC, text, font, fit } from './ui.js';
import { LAM_MIN, LAM_MAX, fmtLam, fmtT, wienPeak } from './physics.js';
import { LANG_COLOR } from './RepoData.js';

const W = 640, H = 360;
const PX0 = 48, PX1 = 630, PY0 = 32, PY1 = 250;
const BANDS = {
	XRAY: [ 0.05, 12 ], UV: [ 90, 400 ], VIS: [ 370, 720 ], NIR: [ 680, 2600 ], IR: [ 2000, 4e5 ], RADIO: [ 3e6, 3e8 ], FULL: [ LAM_MIN, LAM_MAX ],
};
const LOG_BANDS = { XRAY: 1, IR: 1, RADIO: 1, FULL: 1 };

// visible light's colour ( approximate CIE ), for the fill under the trace
export function lamRGB( lam ) {

	let r = 0, g = 0, b = 0;
	if ( lam >= 380 && lam < 440 ) { r = ( 440 - lam ) / 60; b = 1; } else if ( lam < 490 ) { g = ( lam - 440 ) / 50; b = 1; } else if ( lam < 510 ) { g = 1; b = ( 510 - lam ) / 20; } else if ( lam < 580 ) { r = ( lam - 510 ) / 70; g = 1; } else if ( lam < 645 ) { r = 1; g = ( 645 - lam ) / 65; } else if ( lam <= 750 ) r = 1;
	const k = lam < 420 ? 0.3 + 0.7 * ( lam - 380 ) / 40 : lam > 700 ? 0.3 + 0.7 * ( 750 - lam ) / 50 : 1;
	return [ r * k, g * k, b * k ].map( ( c ) => Math.round( 255 * Math.max( 0, c ) ** 0.8 ) );

}

const langCol = ( n ) => {

	const c = LANG_COLOR[ n ];
	if ( ! c ) return SC.text;
	const v = parseInt( c.slice( 1 ), 16 ), r = v >> 16 & 255, g = v >> 8 & 255, b = v & 255, l = 0.3 * r + 0.59 * g + 0.11 * b;
	return l < 110 ? `rgb(${ Math.min( 255, r + 110 - l * 0.5 ) | 0 },${ Math.min( 255, g + 110 - l * 0.5 ) | 0 },${ Math.min( 255, b + 110 - l * 0.5 ) | 0 })` : c; // dark colours lifted to read on the panel

};

export class SpectrumScreen extends SciScreen {

	constructor( deck ) {

		super( deck, W, H, 10 );
		this.view = [ ...BANDS.VIS ];
		this.viewT = [ ...BANDS.VIS ];
		this.band = 'VIS';
		this.log = false;
		this.ids = true;
		this.ref = null; // { spec ( observed ), name }
		this.mark = null; // lam ( nm, observed ) marked by a click
		this.integ = 0; // seconds on this target: the noise falls as 1 / sqrt( t )
		this._ver = - 1;
		this.data = null; // the last sampled trace: { lam: Float64Array, y: Float32Array, max }
		const names = Object.keys( BANDS );
		const bw = 46, gap = 4;
		names.forEach( ( n, i ) => this.btn( 'band:' + n, 10 + i * ( bw + gap ), 322, bw, 26, n ) );
		const x = 10 + names.length * ( bw + gap ) + 10;
		this.btn( 'ids', x, 322, 46, 26, 'IDS' );
		this.btn( 'log', x + 50, 322, 46, 26, 'LOG' );
		this.btn( 'hold', x + 100, 322, 56, 26, 'HOLD' );
		this.btn( 'zoom', x + 160, 322, 46, 26, 'ZOOM' );

	}

	tick( dt ) {

		const sky = this.sky;
		if ( sky.version !== this._ver ) {

			this._ver = sky.version;
			this.integ = 0;
			if ( this.band !== 'VIS' && this.band !== 'NIR' ) this.setBand( 'VIS' ); // the code's lines sit in the visible and near-IR

		}

		this.integ += dt;
		// the view eases to its target in log space
		const e = 1 - Math.exp( - dt * 12 );
		for ( let i = 0; i < 2; i ++ ) this.view[ i ] = Math.exp( Math.log( this.view[ i ] ) + ( Math.log( this.viewT[ i ] ) - Math.log( this.view[ i ] ) ) * e );
		this.sample();

	}

	setBand( n ) {

		this.band = n;
		this.viewT = [ ...BANDS[ n ] ];
		this.log = !! LOG_BANDS[ n ];

	}

	// the trace: one sample per layout px across the plot, F_lambda observed = rest spectrum at lam / z1, normalised to the view
	sample() {

		const t = this.sky.target;
		if ( ! t ) { this.data = null; return; }
		const spec = this.sky.spectrum( t );
		this.spec = spec;
		const N = PX1 - PX0, l0 = Math.log( this.view[ 0 ] ), l1 = Math.log( this.view[ 1 ] );
		const lam = new Float64Array( N ), y = new Float32Array( N );
		let max = 0;
		const noise = 0.012 / Math.sqrt( 0.25 + this.integ );
		for ( let i = 0; i < N; i ++ ) {

			lam[ i ] = Math.exp( l0 + ( l1 - l0 ) * ( i + 0.5 ) / N );
			let f = spec.f( lam[ i ] / spec.z1 );
			if ( ! Number.isFinite( f ) || f < 0 ) f = 0;
			y[ i ] = f;
			if ( f > max ) max = f;

		}

		for ( let i = 0; i < N; i ++ ) y[ i ] = max > 0 ? y[ i ] / max * ( 1 + noise * ( Math.random() * 2 - 1 ) ) : 0;
		this.data = { lam, y, max, l0, l1 };

	}

	// y ( 0..1 of the view's peak ) to plot px: linear, or log over 6 decades
	_py( v ) {

		const k = this.log ? Math.max( 0, 1 + Math.log10( Math.max( v, 1e-9 ) ) / 6 ) : Math.max( 0, v );
		return PY1 - Math.min( 1.04, k ) * ( PY1 - PY0 - ( this.ids ? 46 : 14 ) ); // headroom for the line IDs

	}

	_xOf( lam ) { const d = this.data; return PX0 + ( Math.log( lam ) - d.l0 ) / ( d.l1 - d.l0 ) * ( PX1 - PX0 ); }
	_lamOf( x ) { const d = this.data; return Math.exp( d.l0 + ( d.l1 - d.l0 ) * ( x - PX0 ) / ( PX1 - PX0 ) ); }

	paint( ctx ) {

		const t = this.sky.target, spec = this.spec;
		this.header( ctx, 'SPECTROGRAPH', t ? `${ t.name } · ${ spec ? spec.note : '' }` : 'no target' );
		for ( const b of this.buttons ) b.on = b.id === 'band:' + this.band || ( b.id === 'ids' && this.ids ) || ( b.id === 'log' && this.log ) || ( b.id === 'hold' && !! this.ref );
		this.frame( ctx, PX0, PY0, PX1 - PX0, PY1 - PY0 );
		const d = this.data;
		if ( ! d ) { this.drawButtons( ctx ); return; }

		this._grid( ctx, d );
		ctx.save();
		ctx.beginPath();
		ctx.rect( PX0, PY0, PX1 - PX0, PY1 - PY0 );
		ctx.clip();

		// the fill: the visible band in its own colours, the rest a dim wash
		const N = d.lam.length;
		for ( let i = 0; i < N; i ++ ) {

			const l = d.lam[ i ], y = this._py( d.y[ i ] );
			if ( l >= 380 && l <= 750 ) { const c = lamRGB( l ); ctx.fillStyle = `rgba(${ c[ 0 ] },${ c[ 1 ] },${ c[ 2 ] },0.55)`; } else ctx.fillStyle = 'rgba(60,150,190,0.16)';
			ctx.fillRect( PX0 + i, y, 1, PY1 - y );

		}

		// the reference, re-evaluated over this view
		if ( this.ref ) {

			const r = this.ref.spec;
			let m = 0;
			const ys = new Float32Array( N );
			for ( let i = 0; i < N; i ++ ) { const f = r.f( d.lam[ i ] / r.z1 ); ys[ i ] = Number.isFinite( f ) && f > 0 ? f : 0; if ( ys[ i ] > m ) m = ys[ i ]; }
			ctx.strokeStyle = SC.ref;
			ctx.globalAlpha = 0.85;
			ctx.setLineDash( [ 4, 3 ] );
			ctx.lineWidth = 1.2;
			ctx.beginPath();
			for ( let i = 0; i < N; i ++ ) { const y = this._py( m > 0 ? ys[ i ] / m : 0 ); i ? ctx.lineTo( PX0 + i + 0.5, y ) : ctx.moveTo( PX0 + i + 0.5, y ); }
			ctx.stroke();
			ctx.setLineDash( [] );
			ctx.globalAlpha = 1;

		}

		ctx.strokeStyle = SC.trace;
		ctx.lineWidth = 1.4;
		ctx.beginPath();
		for ( let i = 0; i < N; i ++ ) { const y = this._py( d.y[ i ] ); i ? ctx.lineTo( PX0 + i + 0.5, y ) : ctx.moveTo( PX0 + i + 0.5, y ); }
		ctx.stroke();

		if ( this.ids && spec ) this._lineIds( ctx, spec );
		if ( this.mark && this.mark > this.view[ 0 ] && this.mark < this.view[ 1 ] ) {

			const x = Math.round( this._xOf( this.mark ) ) + 0.5;
			ctx.strokeStyle = SC.beam;
			ctx.lineWidth = 1;
			ctx.beginPath(); ctx.moveTo( x, PY0 ); ctx.lineTo( x, PY1 ); ctx.stroke();

		}

		if ( this.hoverPt && this.hoverPt[ 0 ] > PX0 && this.hoverPt[ 0 ] < PX1 && this.hoverPt[ 1 ] > PY0 && this.hoverPt[ 1 ] < PY1 ) {

			const x = Math.round( this.hoverPt[ 0 ] ) + 0.5;
			ctx.strokeStyle = 'rgba(232,248,255,0.35)';
			ctx.beginPath(); ctx.moveTo( x, PY0 ); ctx.lineTo( x, PY1 ); ctx.stroke();

		}

		ctx.restore();
		this._readouts( ctx, t, spec, d );
		this.drawButtons( ctx );

	}

	_grid( ctx, d ) {

		// decades ( and 2, 5 within a narrow view ) along x, labelled in the band's unit
		const span = ( d.l1 - d.l0 ) / Math.LN10;
		const steps = span > 3 ? [ 1 ] : span > 0.9 ? [ 1, 2, 5 ] : [ 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9 ];
		const e0 = Math.floor( d.l0 / Math.LN10 ) - 1, e1 = Math.ceil( d.l1 / Math.LN10 ) + 1;
		const every = span > 6 ? 2 : 1;
		let lastX = - 1e9;
		ctx.lineWidth = 1;
		for ( let e = e0; e <= e1; e ++ ) for ( const m of steps ) {

			const lam = m * 10 ** e;
			if ( lam < this.view[ 0 ] || lam > this.view[ 1 ] ) continue;
			const x = Math.round( this._xOf( lam ) ) + 0.5;
			const major = m === 1;
			ctx.strokeStyle = major ? SC.gridHi : SC.grid;
			ctx.beginPath(); ctx.moveTo( x, PY0 + 1 ); ctx.lineTo( x, PY1 - 1 ); ctx.stroke();
			if ( ( major && ( e % every === 0 ) ) || ( ! major && span <= 3 ) ) {

				if ( x - lastX < 48 ) continue;
				lastX = x;
				text( ctx, fmtLam( lam, 2 ), x, PY1 + 13, { size: 9, color: major ? SC.text : SC.dim, align: 'center' } );

			}

		}

		// y: linear tenths or log decades
		for ( let k = 0; k <= 4; k ++ ) {

			const v = this.log ? 10 ** ( - 6 + k * 1.5 ) : k / 4;
			const y = Math.round( this._py( v ) ) + 0.5;
			ctx.strokeStyle = SC.grid;
			ctx.beginPath(); ctx.moveTo( PX0 + 1, y ); ctx.lineTo( PX1 - 1, y ); ctx.stroke();
			text( ctx, this.log ? `1e${ ( - 6 + k * 1.5 ).toFixed( 0 ) }` : v.toFixed( 2 ), PX0 - 4, y + 3, { size: 8, color: SC.dim, align: 'right' } );

		}

		text( ctx, this.log ? 'log F' : 'F/Fmax', PX0 - 4, PY1 + 13, { size: 8, color: SC.dim, align: 'right' } );

	}

	// the line IDs: a language band in its GitHub colour, a library line red ( absorbed ) or green ( emitted ); the heaviest labelled
	// first, in up to three rows, the rest drawn unlabelled
	_lineIds( ctx, spec ) {

		const lines = spec.lines.map( ( l ) => ( { ...l, obs: l.lam * spec.z1 } ) ).filter( ( l ) => l.obs > this.view[ 0 ] && l.obs < this.view[ 1 ] )
			.sort( ( a, b ) => ( a.kind === 'lang' ? 0 : 1 ) - ( b.kind === 'lang' ? 0 : 1 ) || b.s - a.s );
		const placed = [];
		for ( const l of lines ) {

			const x = this._xOf( l.obs );
			const lang = l.kind === 'lang';
			const col = lang ? langCol( l.id ) : l.abs ? SC.line : SC.emit;
			ctx.font = font( lang ? 10 : 9, lang ? 600 : 400 );
			const lab = lang ? l.id.toUpperCase() : l.id;
			const w = ctx.measureText( lab ).width + 6;
			let row = 0;
			while ( row < 3 && placed.some( ( p ) => p.row === row && Math.abs( p.x - x ) < ( p.w + w ) / 2 ) ) row ++;
			const yLab = PY0 + 13 + row * 12;
			ctx.strokeStyle = col;
			ctx.globalAlpha = lang ? 0.5 : 0.6;
			ctx.lineWidth = 1;
			ctx.setLineDash( lang ? [] : [ 2, 2 ] );
			ctx.beginPath(); ctx.moveTo( Math.round( x ) + 0.5, row < 3 ? yLab + 3 : PY0 + 2 ); ctx.lineTo( Math.round( x ) + 0.5, PY1 - 2 ); ctx.stroke();
			ctx.setLineDash( [] );
			ctx.globalAlpha = 1;
			if ( row >= 3 ) continue;
			placed.push( { x, w, row } );
			ctx.fillStyle = SC.panel;
			ctx.fillRect( x - w / 2, yLab - 9, w, 12 );
			if ( lang ) { ctx.strokeStyle = col; ctx.strokeRect( x - w / 2 + 0.5, yLab - 8.5, w - 1, 11 ); }
			text( ctx, lab, x, yLab, { size: lang ? 10 : 9, color: col, align: 'center', weight: lang ? 600 : 400 } );

		}

	}

	_readouts( ctx, t, spec, d ) {

		const y0 = 280;
		const z = spec.z1 - 1, zg = spec.zg - 1, zd = spec.zd - 1;
		const sg = ( v, n = 4 ) => ( v >= 0 ? '+' : '-' ) + Math.abs( v ).toFixed( n );
		const items = [
			[ 'z', sg( z ) ], [ 'z grav', sg( zg ) ], [ 'z dopp', sg( zd ) ], [ 'v r', sg( t.betaR, 3 ) + 'c' ],
			[ spec.kind === 'hole' || spec.kind === 'far' ? 'T in' : 'T', fmtT( spec.T ) ], [ 'peak', fmtLam( wienPeak( spec.T ) * spec.z1 ) ],
		];
		let x = 10;
		for ( const [ k, v ] of items ) {

			text( ctx, k, x, y0, { size: 8, color: SC.dim, ls: 0.6 } );
			text( ctx, v, x, y0 + 14, { size: 11, color: SC.bright, weight: 500 } );
			x += 104;

		}

		// the pointer's ( or the mark's ) wavelength, its rest value and the nearest identified line
		const hx = this.hoverPt && this.hoverPt[ 0 ] > PX0 && this.hoverPt[ 0 ] < PX1 && this.hoverPt[ 1 ] < PY1 + 16 ? this._lamOf( this.hoverPt[ 0 ] ) : this.mark;
		let s = `${ Math.round( this.integ ) }s integ · SNR ${ Math.round( 83 * Math.sqrt( 0.25 + this.integ ) ) } · ${ this._srcNote( spec ) }`;
		if ( hx ) {

			let best = null, bd = Infinity;
			for ( const l of spec.lines ) { const dd = Math.abs( Math.log( l.lam * spec.z1 / hx ) ) / ( l.kind === 'lang' ? 4 : 1 ); if ( dd < bd ) { bd = dd; best = l; } }
			const id = best && bd < 0.012 ? ` · ${ best.id } ( ${ best.kind === 'lang' ? `language ${ Math.round( best.share * 100 ) }%` : best.dev ? 'dev dependency' : 'dependency' }, src ${ best.src } )` : '';
			s = `${ fmtLam( hx, 3 ) } obs · ${ fmtLam( hx / spec.z1, 3 ) } rest${ id }`;

		}

		ctx.font = font( 10 );
		text( ctx, fit( ctx, s, 620 ), 10, 312, { size: 10, color: hx ? SC.beam : SC.dim } );
		if ( this.ref ) text( ctx, `REF ${ this.ref.name }`, W - 10, 312, { size: 10, color: SC.ref, align: 'right' } );

	}

	// where the lines came from: the counts by source tag
	_srcNote( spec ) {

		const n = {};
		for ( const l of spec.lines ) n[ l.src ] = ( n[ l.src ] || 0 ) + 1;
		const langs = spec.lines.filter( ( l ) => l.kind === 'lang' ).length, libs = spec.lines.length - langs;
		return `${ langs } lang, ${ libs } lib lines · src ${ Object.entries( n ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' ) || 'none' }`;

	}


	press( b ) {

		if ( b.id.startsWith( 'band:' ) ) { this.setBand( b.id.slice( 5 ) ); this.sample(); return { op: 'band', band: this.band }; }
		if ( b.id === 'ids' ) { this.ids = ! this.ids; return { op: 'ids', on: this.ids }; }
		if ( b.id === 'log' ) { this.log = ! this.log; return { op: 'log', on: this.log }; }
		if ( b.id === 'hold' ) {

			const t = this.sky.target;
			this.ref = this.ref ? null : t && this.spec ? { spec: this.spec, name: t.name } : null;
			return { op: 'hold', on: !! this.ref };

		}

		if ( b.id === 'zoom' ) return { op: 'zoom', zoom: true };
		return null;

	}

	click( x, y ) {

		if ( x > PX0 && x < PX1 && y > PY0 && y < PY1 && this.data ) {

			const lam = this._lamOf( x );
			this.mark = this.mark && Math.abs( this._xOf( this.mark ) - x ) < 4 ? null : lam;
			return { op: 'mark', lam: this.mark };

		}

		return null;

	}

	// wheel over the plot zooms the wavelength axis about the pointer ( dy > 0 zooms out )
	wheel( dy ) {

		if ( ! this.data ) return;
		const k = Math.exp( Math.max( - 0.5, Math.min( 0.5, dy * 0.002 ) ) );
		const c = this.hoverPt && this.hoverPt[ 0 ] > PX0 && this.hoverPt[ 0 ] < PX1 ? Math.log( this._lamOf( this.hoverPt[ 0 ] ) ) : ( Math.log( this.viewT[ 0 ] ) + Math.log( this.viewT[ 1 ] ) ) / 2;
		let a = c + ( Math.log( this.viewT[ 0 ] ) - c ) * k, b = c + ( Math.log( this.viewT[ 1 ] ) - c ) * k;
		if ( b - a < 0.004 ) return; // about 0.4 %: past a line's width
		a = Math.max( Math.log( LAM_MIN ), a ); b = Math.min( Math.log( LAM_MAX ), b );
		this.viewT = [ Math.exp( a ), Math.exp( b ) ];
		this.band = '';
		this.dirty = true;

	}

}
