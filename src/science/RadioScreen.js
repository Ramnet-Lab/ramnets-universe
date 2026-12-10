// RADIO TELESCOPE: an all-sky map in the ship's frame ( Mollweide, the nose at the centre, right to the right ) and a waterfall of
// the 1.30 - 1.75 GHz band at the beam. Every source's flux is a GitHub number: a planet shines by its stars, forks and how lately it
// was pushed ( its "magnetosphere" ), the centre by the account's followers and deploys, a wormhole by its follow link's far account,
// a distant hole by its size. A repo with a regular release cadence ( fetched for the target ) is a pulsar: it pulses once per
// release interval, scaled to seconds. The HI 21 cm line rides each source's Doppler shift; a wormhole adds narrow tones at channels
// set by its login. SCAN rasters the beam over the sky, TRACK holds it on the target, a click on the map targets the nearest source.

import { SciScreen, SC, text, font, fit, RADIO } from './ui.js';
const _rgb = [ 0, 0, 0 ]; // the palette's scratch colour
import { noise3, hash01, dopplerFactor } from './physics.js';
import { toShip } from './Sky.js';

const W = 640, H = 360;
const MX = 12, MY = 32, MW = 420, MH = 210; // the map
const WX = 446, WY = 32, WW = 184, WH = 210; // the waterfall
const GW = 168, GH = 84; // the galaxy background's pixels
const CH = 92, ROWS = 105; // waterfall channels and rows
const F0 = 1300, F1 = 1750; // MHz
const HI = 1420.406;
const BEAM = 0.07; // rad: the beam's half width
const SQ2 = Math.SQRT2;
const GAL_POLE = [ 0.28, 0.91, 0.31 ]; // the galaxy's plane, fixed in the world ( normalised below )
const gl = Math.hypot( ...GAL_POLE );
const POLE = GAL_POLE.map( ( x ) => x / gl );
const COLORS = { star: '#ffe27a', hole: '#ff8a5c', planet: '#7fe3ff', fork: '#5d93ad', moon: '#8fb6c8', wormhole: '#d79bff', far: '#c9a8ff' };

// Mollweide: ( lon, lat ) radians -> [ x, y ] in [ -2 sqrt2, 2 sqrt2 ] x [ -sqrt2, sqrt2 ]
export function mollweide( lon, lat ) {

	let t = lat;
	for ( let i = 0; i < 12; i ++ ) {

		const f = 2 * t + Math.sin( 2 * t ) - Math.PI * Math.sin( lat );
		const d = 2 + 2 * Math.cos( 2 * t );
		if ( Math.abs( d ) < 1e-9 ) break;
		t -= f / d;

	}

	return [ 2 * SQ2 / Math.PI * lon * Math.cos( t ), SQ2 * Math.sin( t ) ];

}

export function mollweideInv( x, y ) {

	if ( Math.abs( y ) > SQ2 ) return null;
	const t = Math.asin( y / SQ2 ), c = Math.cos( t );
	const lon = c < 1e-9 ? 0 : Math.PI * x / ( 2 * SQ2 * c );
	if ( Math.abs( lon ) > Math.PI ) return null;
	return [ lon, Math.asin( Math.max( - 1, Math.min( 1, ( 2 * t + Math.sin( 2 * t ) ) / Math.PI ) ) ) ];

}

const toMap = ( az, el ) => { const [ x, y ] = mollweide( az, el ); return [ MX + MW / 2 + x / ( 2 * SQ2 ) * ( MW / 2 ), MY + MH / 2 - y / SQ2 * ( MH / 2 ) ]; };
const fromMap = ( px, py ) => mollweideInv( ( px - MX - MW / 2 ) / ( MW / 2 ) * 2 * SQ2, - ( py - MY - MH / 2 ) / ( MH / 2 ) * SQ2 );
const dirOf = ( az, el ) => [ Math.cos( el ) * Math.sin( az ), Math.sin( el ), - Math.cos( el ) * Math.cos( az ) ];
const sepOf = ( a, b ) => Math.acos( Math.max( - 1, Math.min( 1, a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ] ) ) );

export class RadioScreen extends SciScreen {

	constructor( deck ) {

		super( deck, W, H, 12 );
		this.mode = 'SCAN';
		this.labels = true;
		this.beam = { az: 0, el: 0 };
		this.scanT = 0;
		this.time = 0;
		this.mk = ( w, h ) => { const c = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : new OffscreenCanvas( w, h ); c.width = w; c.height = h; return c; };
		this.gal = this.mk( GW, GH );
		this.gctx = this.gal.getContext( '2d' );
		this.gimg = this.gctx.createImageData( GW, GH );
		this.wf = this.mk( CH, ROWS );
		this.wctx = this.wf.getContext( '2d' );
		this.wimg = this.wctx.createImageData( CH, ROWS );
		this.rows = new Float32Array( CH * ROWS ).map( () => 0.1 + 0.12 * Math.random() );
		this.row = 0;
		this._q = null;
		this.btn( 'scan', 12, 322, 60, 26, 'SCAN' );
		this.btn( 'track', 76, 322, 60, 26, 'TRACK' );
		this.btn( 'labels', 140, 322, 66, 26, 'LABELS' );
		this.btn( 'zoom', 550, 322, 80, 26, 'ZOOM' );
		this.power = 0;
		this.beamSrc = null;

	}

	tick( dt ) {

		this.time += dt;
		const sky = this.sky;
		// the beam: a raster sweep, the target, or where the last click left it
		if ( this.mode === 'SCAN' ) {

			this.scanT += dt;
			const rowsN = 7, per = 4.5; // seconds a row
			const k = Math.floor( this.scanT / per ) % rowsN, f = ( this.scanT % per ) / per;
			this.beam.el = ( 0.5 - ( k + 0.5 ) / rowsN ) * Math.PI * 0.9;
			this.beam.az = ( k % 2 ? 1 - f : f ) * 2 * Math.PI - Math.PI;

		} else if ( this.mode === 'TRACK' && sky.target ) {

			this.beam.az = sky.target.az;
			this.beam.el = sky.target.el;

		}

		this._galaxy();
		this._integrate();

	}

	// the diffuse galaxy behind everything ( synchrotron along its plane ), redrawn when the craft has turned
	_galaxy() {

		const q = this.sky.ship.q;
		if ( this._q && Math.abs( q.x - this._q.x ) + Math.abs( q.y - this._q.y ) + Math.abs( q.z - this._q.z ) + Math.abs( q.w - this._q.w ) < 0.02 ) return;
		this._q = { ...q };
		const d = this.gimg.data;
		if ( ! this.galI ) this.galI = new Float32Array( GW * GH );
		// ship to world: the quaternion itself
		const qi = { x: - q.x, y: - q.y, z: - q.z, w: q.w };
		for ( let j = 0; j < GH; j ++ ) for ( let i = 0; i < GW; i ++ ) {

			const o = ( j * GW + i ) * 4;
			const ll = fromMap( MX + ( i + 0.5 ) / GW * MW, MY + ( j + 0.5 ) / GH * MH );
			if ( ! ll ) { d[ o + 3 ] = 0; continue; }
			const v = toShip( dirOf( ll[ 0 ], ll[ 1 ] ), qi ); // the world direction
			const b = Math.asin( v[ 0 ] * POLE[ 0 ] + v[ 1 ] * POLE[ 1 ] + v[ 2 ] * POLE[ 2 ] );
			const n = noise3( v[ 0 ] * 4, v[ 1 ] * 4, v[ 2 ] * 4, 11 ) * 0.5 + noise3( v[ 0 ] * 9, v[ 1 ] * 9, v[ 2 ] * 9, 12 ) * 0.25;
			const I = this.galI[ j * GW + i ] = 0.06 + 0.42 * Math.exp( - Math.abs( b ) / 0.16 ) * ( 0.75 + n ) + 0.05 * ( 0.5 + n );
			const c = RADIO( I, _rgb );
			d[ o ] = c[ 0 ]; d[ o + 1 ] = c[ 1 ]; d[ o + 2 ] = c[ 2 ]; d[ o + 3 ] = 255;

		}

		this.gctx.putImageData( this.gimg, 0, 0 );

	}

	// a source's pulse ( 0..1 ): a pulsar's release cadence, else steady
	_pulse( s ) {

		const r = s.traits && s.traits.info && s.traits.info.releases;
		if ( ! r || ! r.cadenceDays ) return 1;
		const P = 0.4 + Math.min( 3, r.cadenceDays / 20 ); // one second per 20 days between releases
		const ph = ( this.time / P ) % 1;
		return 0.15 + 0.85 * Math.exp( - ( ( ( ph - 0.1 ) / 0.04 ) ** 2 ) );

	}

	// one waterfall row: the band's power at the beam from every source in it, plus the receiver's noise
	_integrate() {

		const sky = this.sky, bd = dirOf( this.beam.az, this.beam.el );
		const row = new Float32Array( CH );
		// the receiver's noise over the galaxy's own glow where the beam points
		const gp = toMap( this.beam.az, this.beam.el ), gi = Math.min( GW - 1, Math.max( 0, Math.floor( ( gp[ 0 ] - MX ) / MW * GW ) ) ), gj = Math.min( GH - 1, Math.max( 0, Math.floor( ( gp[ 1 ] - MY ) / MH * GH ) ) );
		const gal = this.galI ? this.galI[ gj * GW + gi ] : 0.1;
		for ( let c = 0; c < CH; c ++ ) row[ c ] = 0.1 + gal * 0.55 * ( 1 - 0.3 * c / CH ) + 0.12 * Math.random();
		let total = 0, best = null, bestG = 0;
		for ( const s of sky.sources ) {

			const sep = sepOf( bd, s.dir );
			if ( sep > BEAM * 4 ) continue;
			const g = Math.exp( - ( ( sep / BEAM ) ** 2 ) );
			const p = s.radio * this._pulse( s ) * g;
			total += p;
			if ( g * s.radio > bestG ) { bestG = g * s.radio; best = s; }
			const pc = Math.log10( 1 + p ) * 0.35;
			const hi = HI / dopplerFactor( s.betaR ); // received frequency
			const hiCh = ( hi - F0 ) / ( F1 - F0 ) * CH;
			const tones = s.kind === 'wormhole' ? [ 0, 1, 2 ].map( ( k ) => hash01( s.name, 40 + k ) * CH ) : [];
			for ( let c = 0; c < CH; c ++ ) {

				let v = pc * ( 1 - 0.25 * ( c / CH ) ); // a falling synchrotron slope
				v += pc * 2.2 * Math.exp( - ( ( ( c - hiCh ) / 1.3 ) ** 2 ) );
				for ( const tc of tones ) v += pc * 4 * Math.exp( - ( ( ( c - tc ) / 0.6 ) ** 2 ) );
				row[ c ] += v;

			}

		}

		this.power = total + gal * 2;
		this.beamSrc = best && bestG > 0.02 ? best : null;
		this.rows.copyWithin( CH, 0, CH * ( ROWS - 1 ) ); // scroll down one row
		this.rows.set( row, 0 );
		const d = this.wimg.data;
		for ( let k = 0; k < CH * ROWS; k ++ ) {

			const c = RADIO( Math.min( 1, this.rows[ k ] * 0.9 ), _rgb ), o = k * 4;
			d[ o ] = c[ 0 ]; d[ o + 1 ] = c[ 1 ]; d[ o + 2 ] = c[ 2 ]; d[ o + 3 ] = 255;

		}

		this.wctx.putImageData( this.wimg, 0, 0 );

	}

	paint( ctx ) {

		const sky = this.sky, t = sky.target;
		this.header( ctx, 'RADIO TELESCOPE', `${ this.mode } · ${ sky.sources.length } sources · ship frame` );
		for ( const b of this.buttons ) b.on = ( b.id === 'scan' && this.mode === 'SCAN' ) || ( b.id === 'track' && this.mode === 'TRACK' ) || ( b.id === 'labels' && this.labels );

		// the map
		ctx.save();
		ctx.beginPath();
		ctx.ellipse( MX + MW / 2, MY + MH / 2, MW / 2, MH / 2, 0, 0, Math.PI * 2 );
		ctx.clip();
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage( this.gal, MX, MY, MW, MH );
		this._graticule( ctx );
		this._sources( ctx, t );
		this._beam( ctx );
		ctx.restore();
		ctx.strokeStyle = SC.ring;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.ellipse( MX + MW / 2, MY + MH / 2, MW / 2 - 0.5, MH / 2 - 0.5, 0, 0, Math.PI * 2 );
		ctx.stroke();
		text( ctx, 'NOSE', MX + MW / 2, MY + MH + 11, { size: 8, color: SC.dim, align: 'center' } );
		text( ctx, 'AFT', MX + 4, MY + MH / 2 + 3, { size: 8, color: SC.dim } );
		text( ctx, 'AFT', MX + MW - 4, MY + MH / 2 + 3, { size: 8, color: SC.dim, align: 'right' } );

		// the waterfall
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage( this.wf, WX, WY, WW, WH );
		ctx.imageSmoothingEnabled = true;
		ctx.strokeStyle = SC.rule;
		ctx.strokeRect( WX + 0.5, WY + 0.5, WW - 1, WH - 1 );
		const hx = WX + ( HI - F0 ) / ( F1 - F0 ) * WW;
		ctx.strokeStyle = 'rgba(141,255,176,0.5)';
		ctx.setLineDash( [ 2, 3 ] );
		ctx.beginPath(); ctx.moveTo( Math.round( hx ) + 0.5, WY ); ctx.lineTo( Math.round( hx ) + 0.5, WY + WH ); ctx.stroke();
		ctx.setLineDash( [] );
		text( ctx, '1300', WX, WY + WH + 11, { size: 8, color: SC.dim } );
		text( ctx, 'HI 1420', hx, WY + WH + 11, { size: 8, color: SC.emit, align: 'center' } );
		text( ctx, '1750 MHz', WX + WW, WY + WH + 11, { size: 8, color: SC.dim, align: 'right' } );

		this._readouts( ctx, t );
		this.drawButtons( ctx );

	}

	_graticule( ctx ) {

		ctx.strokeStyle = 'rgba(29,74,96,0.55)';
		ctx.lineWidth = 1;
		for ( let el = - 60; el <= 60; el += 30 ) {

			ctx.beginPath();
			for ( let az = - 180; az <= 180; az += 6 ) { const [ x, y ] = toMap( az / 57.2958, el / 57.2958 ); az === - 180 ? ctx.moveTo( x, y ) : ctx.lineTo( x, y ); }
			ctx.stroke();

		}

		for ( let az = - 180; az <= 180; az += 45 ) {

			ctx.beginPath();
			for ( let el = - 90; el <= 90; el += 6 ) { const [ x, y ] = toMap( az / 57.2958, el / 57.2958 ); el === - 90 ? ctx.moveTo( x, y ) : ctx.lineTo( x, y ); }
			ctx.stroke();

		}

	}

	_sources( ctx, t ) {

		const list = [ ...this.sky.sources ].sort( ( a, b ) => a.radio - b.radio );
		const labelled = new Set( [ ...list ].reverse().slice( 0, 7 ).map( ( s ) => s.key ) );
		this._placed = [];
		const labels = [];
		for ( const s of list ) {

			const [ x, y ] = toMap( s.az, s.el );
			const pulse = this._pulse( s );
			const r = 1.6 + 2.2 * Math.max( 0, Math.log10( 1 + s.radio ) ) * ( 0.6 + 0.4 * pulse );
			const col = COLORS[ s.kind ] || SC.text;
			const g = ctx.createRadialGradient( x, y, 0, x, y, r * 2.6 );
			g.addColorStop( 0, col );
			g.addColorStop( 0.35, col + '88' );
			g.addColorStop( 1, col + '00' );
			ctx.fillStyle = g;
			ctx.beginPath(); ctx.arc( x, y, r * 2.6, 0, Math.PI * 2 ); ctx.fill();
			if ( s.kind === 'hole' || s.kind === 'far' ) {

				// the jets: two lobes along the spin axis ( up, in the world ), seen in the ship's frame
				const ax = toShip( [ 0, 1, 0 ], this.sky.ship.q );
				const ex = ax[ 0 ] * 10, ey = - ax[ 1 ] * 10;
				ctx.strokeStyle = col + '99';
				ctx.lineWidth = 1.5;
				ctx.beginPath(); ctx.moveTo( x - ex, y - ey ); ctx.lineTo( x + ex, y + ey ); ctx.stroke();

			}

			this._placed.push( { s, x, y } );
			if ( this.labels && ( labelled.has( s.key ) || ( t && t.key === s.key ) ) ) labels.push( { s, x, y, tgt: t && t.key === s.key } );

			if ( t && t.key === s.key ) {

				ctx.strokeStyle = SC.amber;
				ctx.lineWidth = 1;
				ctx.strokeRect( Math.round( x - 7 ) + 0.5, Math.round( y - 7 ) + 0.5, 14, 14 );

			}

		}

		// labels, the target's first, none over another
		labels.sort( ( a, b ) => ( b.tgt ? 1 : 0 ) - ( a.tgt ? 1 : 0 ) || b.s.radio - a.s.radio );
		const boxes = [];
		ctx.font = font( 9 );
		for ( const l of labels ) {

			const lab = fit( ctx, l.s.name, 110 ), w = ctx.measureText( lab ).width;
			let bx = l.x + 7, by = l.y - 5;
			const hits = ( X, Y ) => boxes.some( ( b ) => X < b[ 0 ] + b[ 2 ] && X + w > b[ 0 ] && Y - 9 < b[ 1 ] && Y > b[ 1 ] - 9 );
			if ( hits( bx, by ) ) { by = l.y + 12; if ( hits( bx, by ) ) { bx = l.x - 7 - w; by = l.y - 5; if ( hits( bx, by ) ) { if ( ! l.tgt ) continue; } } }
			boxes.push( [ bx, by, w ] );
			text( ctx, lab, bx, by, { size: 9, color: l.tgt ? SC.amber : SC.text } );

		}

	}

	_beam( ctx ) {

		const [ x, y ] = toMap( this.beam.az, this.beam.el );
		const rx = BEAM * 1.3 / Math.PI * MW / 2, ry = BEAM * 1.3 / ( Math.PI / 2 ) * MH / 2;
		ctx.strokeStyle = SC.beam;
		ctx.lineWidth = 1.2;
		ctx.beginPath(); ctx.ellipse( x, y, rx, ry, 0, 0, Math.PI * 2 ); ctx.stroke();
		ctx.beginPath(); ctx.moveTo( x - rx - 5, y ); ctx.lineTo( x - rx, y ); ctx.moveTo( x + rx, y ); ctx.lineTo( x + rx + 5, y ); ctx.stroke();

	}

	_readouts( ctx, t ) {

		const y = 270;
		const cells = [
			[ 'BEAM AZ/EL', `${ Math.round( this.beam.az * 57.2958 ) } / ${ Math.round( this.beam.el * 57.2958 ) }` ],
			[ 'POWER', this.power.toFixed( this.power < 10 ? 2 : 0 ) + ' Jy' ],
		];
		const b = this.beamSrc;
		let note = 'galactic background';
		if ( b ) {

			const i = b.traits && b.traits.info, r = i && i.releases;
			cells.push( [ 'IN BEAM', b.name ] );
			note = b.kind === 'planet' || b.kind === 'fork' ? `flux from ${ i ? i.stars : 0 } stars, ${ i && i.forks != null ? i.forks + ' forks, ' : '' }push ${ i && i.pushed ? 'recent' : 'unknown' } (graph)` :
				b.kind === 'hole' ? 'flux from the account\'s followers (graph)' : b.kind === 'star' ? 'flux from the account\'s deploys (graph)' : b.kind === 'wormhole' ? `follow link to ${ b.name }: flux from its followers (graph)` : b.kind === 'far' ? 'distant hole: flux from its size (graph)' : 'branch: reflected';
			if ( r && r.cadenceDays ) note = `PULSAR · a release every ${ Math.round( r.cadenceDays ) } d (api) · ` + note;

		}

		cells.forEach( ( [ k, v ], i ) => {

			const x = 12 + i * 120;
			text( ctx, k, x, y, { size: 8, color: SC.dim, ls: 0.8 } );
			ctx.font = font( 12, 500 );
			text( ctx, fit( ctx, v, 112 ), x, y + 15, { size: 12, color: i === 2 ? SC.amber : SC.bright, weight: 500 } );

		} );
		ctx.font = font( 9 );
		text( ctx, fit( ctx, note, 600 ), 12, y + 33, { size: 9, color: SC.dim } );
		if ( t ) {

			ctx.font = font( 9 );
			text( ctx, fit( ctx, `${ t.name } ${ t.radio.toFixed( t.radio < 10 ? 2 : 0 ) } Jy`, 184 ), WX + WW, y, { size: 9, color: SC.text, align: 'right' } );

		}

	}

	press( b ) {

		if ( b.id === 'scan' ) { this.mode = 'SCAN'; return { op: 'scan' }; }
		if ( b.id === 'track' ) { this.mode = 'TRACK'; return { op: 'track' }; }
		if ( b.id === 'labels' ) { this.labels = ! this.labels; return { op: 'labels', on: this.labels }; }
		if ( b.id === 'zoom' ) return { op: 'zoom', zoom: true };
		return null;

	}

	// a click on the map targets the nearest source within reach, else points the beam there
	click( x, y ) {

		const ll = fromMap( x, y );
		if ( ! ll ) return null;
		let best = null, bd = 14;
		for ( const p of this._placed || [] ) { const d = Math.hypot( p.x - x, p.y - y ); if ( d < bd ) { bd = d; best = p.s; } }
		if ( best ) {

			this.sky.pick( best.key );
			this.mode = 'TRACK';
			return { op: 'target', key: best.key, name: best.name };

		}

		this.mode = 'POINT';
		this.beam.az = ll[ 0 ];
		this.beam.el = ll[ 1 ];
		return { op: 'point', az: ll[ 0 ], el: ll[ 1 ] };

	}

}
