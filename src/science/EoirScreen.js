// EO/IR IMAGER: the target imaged in three bands, a procedural picture from its data ( no extra GPU pass ). The disk is lit from
// where the centre really is ( terminator and phase from the craft's geometry ), limb darkened, and turns slowly.
//   VIS  natural colour: the archetype's palette ( seed.js picked it from the repo's words ), bands on the giants, the repo's
//        branches as moons around it ( their count from the graph )
//   NIR  reflectance in grey: oceans dark, ice and crystal bright
//   TIR  the thermal map: day / night from the centre's light, and a hot region per language ( its share of the code ) burning at
//        the repo's activity temperature ( push recency, stars, forks ). The crosshair reads the temperature and the region
// A star is a limb-darkened, granulated disk at its temperature; a black hole a shadow ringed by its tilted, Doppler-bright disk;
// a wormhole a lensed sphere. False-colour palettes, zoom, a crosshair readout.

import { SciScreen, SC, text, font, fit, PALETTES } from './ui.js';
const _rgb = [ 0, 0, 0 ]; // the palette's scratch colour
import { fbm, noise3, hash01, activityT, equilibriumT, fmtT, fmtDist, planck } from './physics.js';
import { LANG_COLOR } from './RepoData.js';

const W = 400, H = 400;
const N = 160; // the sensor's pixels across
const IX = 10, IY = 30, IS = 274; // the image on the screen
const BANDS = [ 'VIS', 'NIR', 'TIR' ];
const PALS = [ 'IRON', 'RAINBOW', 'GREY', 'PHOSPHOR' ];

const LOOK = {
	terran: [ [ 40, 90, 160 ], [ 70, 130, 60 ], [ 235, 240, 245 ] ], water: [ [ 20, 60, 140 ], [ 40, 110, 180 ], [ 230, 240, 250 ] ],
	desert: [ [ 170, 110, 60 ], [ 215, 160, 95 ], [ 240, 210, 170 ] ], haze: [ [ 190, 150, 80 ], [ 220, 180, 110 ], [ 240, 210, 150 ] ],
	iceGiant: [ [ 80, 160, 200 ], [ 120, 200, 220 ], [ 200, 235, 245 ] ], city: [ [ 60, 66, 76 ], [ 100, 104, 110 ], [ 170, 170, 175 ] ],
	crystal: [ [ 120, 90, 180 ], [ 170, 150, 230 ], [ 240, 230, 255 ] ], eyeball: [ [ 30, 60, 120 ], [ 110, 120, 70 ], [ 245, 245, 250 ] ],
	barren: [ [ 90, 85, 80 ], [ 130, 122, 112 ], [ 170, 162, 150 ] ], lava: [ [ 40, 20, 18 ], [ 80, 40, 30 ], [ 255, 120, 30 ] ],
	ice: [ [ 180, 200, 215 ], [ 215, 230, 240 ], [ 250, 252, 255 ] ], gas: [ [ 170, 120, 80 ], [ 220, 185, 140 ], [ 245, 230, 205 ] ],
};
const NIR_K = { terran: 1.3, water: 0.35, desert: 1.1, haze: 0.9, iceGiant: 0.45, city: 0.8, crystal: 1.4, eyeball: 1.2, barren: 0.8, lava: 0.5, ice: 1.6, gas: 0.7 };

const lerp3 = ( a, b, t ) => [ a[ 0 ] + ( b[ 0 ] - a[ 0 ] ) * t, a[ 1 ] + ( b[ 1 ] - a[ 1 ] ) * t, a[ 2 ] + ( b[ 2 ] - a[ 2 ] ) * t ];
const norm = ( v ) => { const l = Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] ) || 1; return [ v[ 0 ] / l, v[ 1 ] / l, v[ 2 ] / l ]; };
const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
const dot = ( a, b ) => a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ];

// a blackbody's colour ( rgb 0..255, max channel 255 ) by sampling Planck at three wavelengths
function bbRGB( T ) {

	const r = planck( 610, T ), g = planck( 550, T ), b = planck( 465, T ), m = Math.max( r, g, b ) || 1;
	return [ 255 * r / m, 255 * g / m, 255 * b / m ];

}

export class EoirScreen extends SciScreen {

	constructor( deck ) {

		super( deck, W, H, 8 );
		this.band = 'VIS';
		this.pal = 'IRON';
		this.zoom = 1;
		this.spin = 0;
		this.img = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : new OffscreenCanvas( N, N );
		this.img.width = N; this.img.height = N;
		this.ictx = this.img.getContext( '2d' );
		this.data = this.ictx.createImageData( N, N );
		this.temp = new Float32Array( N * N ); // K per pixel ( NaN off the body )
		this.region = new Int8Array( N * N ); // the language region under each pixel ( -1 none )
		this.regions = [];
		this.info = null; // the last render's readouts
		this._imgAcc = 1;
		BANDS.forEach( ( b, i ) => this.btn( 'band:' + b, 10 + i * 52, 330, 48, 26, b ) );
		this.btn( 'pal', 168, 330, 74, 26, 'IRON' );
		this.btn( 'zin', 248, 330, 26, 26, '+' );
		this.btn( 'zout', 278, 330, 26, 26, '-' );
		this.btn( 'zoom', 310, 362, 80, 26, 'ZOOM' );

	}

	tick( dt ) {

		this.spin += dt * 0.06;
		this._imgAcc += dt;
		if ( this._imgAcc >= 0.3 || this._ver !== this.sky.version + ':' + this.sky.dataVersion + ':' + this.band + ':' + this.pal + ':' + this.zoom ) {

			this._imgAcc = 0;
			this._ver = this.sky.version + ':' + this.sky.dataVersion + ':' + this.band + ':' + this.pal + ':' + this.zoom;
			this.render();

		}

	}

	// the sensor image: N x N pixels into this.data ( rgba ), this.temp ( K ) and this.region
	render() {

		const t = this.sky.target, S = this.sky.ship;
		const d = this.data.data;
		d.fill( 0 );
		this.temp.fill( NaN );
		this.region.fill( - 1 );
		this.regions = [];
		if ( ! t ) { this.info = null; this.ictx.putImageData( this.data, 0, 0 ); return; }

		const w = this.sky.app.world, c = w.center || {};
		const kind = t.kind;
		const R = kind === 'star' ? c.radius || 5 : kind === 'hole' ? ( c.diskOut || 22 ) : kind === 'far' ? 30 : t.traits ? t.traits.radius || 0.5 : 0.5;
		const ang = t.kind === 'far' ? 2e-7 : Math.asin( Math.min( 1, R / Math.max( R * 1.001, t.dist ) ) ); // angular radius
		const resolved = ang > 2e-6; // the optics' diffraction limit
		const fov = resolved ? ang * ( kind === 'hole' ? 1.35 : 2.8 ) / this.zoom : 4e-3 / this.zoom; // the half field
		const scale = ang / fov; // the disk's radius in units of the half field

		// the camera's basis: looking from the craft at the target, world up kept upright
		const pos = t.pos || [ 0, 0, 0 ];
		const f = norm( [ pos[ 0 ] - S.pos[ 0 ], pos[ 1 ] - S.pos[ 1 ], pos[ 2 ] - S.pos[ 2 ] ] );
		let right = cross( f, [ 0, 1, 0 ] );
		if ( Math.hypot( ...right ) < 1e-3 ) right = [ 1, 0, 0 ];
		right = norm( right );
		const up = cross( right, f );
		const toSun = kind === 'star' || kind === 'hole' || kind === 'far' ? null : norm( [ - pos[ 0 ], - pos[ 1 ], - pos[ 2 ] ] );
		const L = toSun ? [ dot( toSun, right ), dot( toSun, up ), - dot( toSun, f ) ] : [ 0, 0, 1 ];
		const phase = toSun ? Math.acos( Math.max( - 1, Math.min( 1, L[ 2 ] ) ) ) : 0;

		const info = { resolved, ang, fov, R, phase, Tmin: Infinity, Tmax: - Infinity, kind };
		const tr = t.traits || {}, gi = tr.info;
		const Tact = gi ? activityT( gi ) : 150;
		const Teq = toSun ? equilibriumT( c, Math.hypot( ...pos ), tr.albedo || 0.3 ) : 0;
		const Tday = Math.pow( Teq ** 4 + Tact ** 4 * 0.6, 0.25 ), Tnight = Math.max( 30, Math.pow( Teq ** 4 * 0.08 + Tact ** 4 * 0.25, 0.25 ) );
		info.Tact = Tact;

		// the language regions: a hot spot per language, centred by its name's hash, sized by its share
		if ( gi && ( kind === 'planet' || kind === 'fork' || kind === 'moon' ) ) {

			for ( const l of gi.languages.slice( 0, 5 ) ) {

				const zt = 1.6 * hash01( gi.full + l.name, 31 ) - 0.8, ph = 6.2831853 * hash01( gi.full + l.name, 32 ), rr = Math.sqrt( 1 - zt * zt );
				this.regions.push( { name: l.name, share: l.share, src: l.src, c: [ rr * Math.cos( ph ), zt, rr * Math.sin( ph ) ], r: 0.35 + 0.75 * Math.sqrt( l.share ), heat: 0.35 + 0.65 * l.share } );

			}

		}

		const look = LOOK[ tr.surface ] || LOOK.barren;
		const hueTint = tr.hue != null ? [ 0.85 + 0.3 * Math.sin( tr.hue * 6.28 ), 0.85 + 0.3 * Math.sin( tr.hue * 6.28 + 2.1 ), 0.85 + 0.3 * Math.sin( tr.hue * 6.28 + 4.2 ) ] : [ 1, 1, 1 ];
		const seed = tr.seed || 7, cs = Math.cos( this.spin ), sn = Math.sin( this.spin );
		const pal = PALETTES[ this.pal ];
		const temps = [];

		for ( let j = 0; j < N; j ++ ) for ( let i = 0; i < N; i ++ ) {

			const px = ( ( i + 0.5 ) / N * 2 - 1 ) / scale, py = ( 1 - ( j + 0.5 ) / N * 2 ) / scale; // in body radii
			const k = j * N + i, o = k * 4;
			let rgb = null, T = NaN, cov = 1;

			if ( kind === 'hole' || kind === 'far' ) {

				const r = this._holePixel( px, py, c, kind === 'far' ? 0.6 : 0.35 );
				if ( r ) { rgb = r.rgb; T = r.T; }

			} else if ( kind === 'wormhole' ) {

				const rr = Math.hypot( px, py );
				if ( rr < 1 ) {

					// the throat: the far sky squeezed and swirled inside the mouth
					const a = Math.atan2( py, px ) + 2.5 * ( 1 - rr ), q = rr * rr;
					const n = 0.5 + 0.5 * fbm( Math.cos( a ) * 3 * q, Math.sin( a ) * 3 * q, 1.7, seed, 3 );
					const star = noise3( px * 40, py * 40, 3, seed ) > 0.86 ? 1 : 0;
					const e = 1 - rr;
					rgb = [ 40 + 120 * n * e + 200 * star, 30 + 60 * n + 200 * star, 90 + 160 * n * ( 1 - q ) + 200 * star ];
					const ring = Math.exp( - ( ( ( rr - 0.93 ) / 0.04 ) ** 2 ) );
					rgb = [ rgb[ 0 ] + 215 * ring, rgb[ 1 ] + 160 * ring, rgb[ 2 ] + 255 * ring ];
					T = 2.7 + 400 * n * e + 1200 * ring;

				}

			} else {

				const r2s = px * px + py * py, pxw = 2 / ( scale * N ); // a sensor pixel in body radii
				if ( r2s <= ( 1 + pxw ) ** 2 ) {

					cov = Math.min( 1, ( 1 + pxw - Math.sqrt( r2s ) ) / ( 2 * pxw ) ); // the limb's coverage: no stair steps
					const r2 = Math.min( r2s, 0.9999 );
					const nz = Math.sqrt( 1 - r2 );
					const nc = [ px, py, nz ];
					// to the body's frame, turning about the world's up
					const nw = [ px * right[ 0 ] + py * up[ 0 ] - nz * f[ 0 ], px * right[ 1 ] + py * up[ 1 ] - nz * f[ 1 ], px * right[ 2 ] + py * up[ 2 ] - nz * f[ 2 ] ];
					const nb = [ nw[ 0 ] * cs - nw[ 2 ] * sn, nw[ 1 ], nw[ 0 ] * sn + nw[ 2 ] * cs ];

					if ( kind === 'star' ) {

						const limb = 0.35 + 0.65 * Math.pow( nz, 0.55 );
						const g = 1 + 0.07 * fbm( nb[ 0 ] * 34, nb[ 1 ] * 34, nb[ 2 ] * 34, seed, 3 );
						T = ( c.temp || 5800 ) * Math.pow( limb * g, 0.25 );
						const col = bbRGB( T );
						rgb = col.map( ( v ) => v * limb * g );

					} else {

						const mu = dot( nc, L );
						const lit = Math.max( 0, mu );
						const n1 = fbm( nb[ 0 ] * 2.6, nb[ 1 ] * 2.6, nb[ 2 ] * 2.6, seed, 4 );
						let base;
						if ( tr.bands ) {

							const lat = nb[ 1 ] * 7 + 0.6 * n1;
							const s = 0.5 + 0.5 * Math.sin( lat * 3.1 + seed );
							base = lerp3( look[ 0 ], look[ 1 ], s );
							base = lerp3( base, look[ 2 ], Math.max( 0, Math.sin( lat * 1.3 ) ) * 0.4 );

						} else {

							base = lerp3( look[ 0 ], look[ 1 ], Math.max( 0, Math.min( 1, 0.5 + n1 * 1.4 ) ) );
							const cap = Math.max( 0, Math.abs( nb[ 1 ] ) - ( tr.surface === 'ice' ? 0 : 0.78 ) ) * 4;
							const cloud = tr.surface === 'terran' || tr.surface === 'water' || tr.surface === 'eyeball' ? Math.max( 0, fbm( nb[ 0 ] * 5, nb[ 1 ] * 5 + 9, nb[ 2 ] * 5, seed + 3, 3 ) - 0.05 ) * 1.8 : 0;
							base = lerp3( base, look[ 2 ], Math.min( 1, cap + cloud ) );

						}

						base = [ base[ 0 ] * hueTint[ 0 ], base[ 1 ] * hueTint[ 1 ], base[ 2 ] * hueTint[ 2 ] ];
						const limb = 0.55 + 0.45 * nz;
						const diffuse = lit * limb;

						// the thermal map: day and night, then the hottest language region the point sits in
						const tday = Tnight + ( Tday - Tnight ) * Math.pow( lit, 0.35 );
						let heat = 0, reg = - 1;
						for ( let q = 0; q < this.regions.length; q ++ ) {

							const R0 = this.regions[ q ];
							const dd = 1 - dot( nb, R0.c );
							const wv = Math.exp( - dd / ( R0.r * 0.22 ) ) * ( 0.75 + 0.25 * noise3( nb[ 0 ] * 9, nb[ 1 ] * 9, nb[ 2 ] * 9, seed + q ) );
							if ( wv * R0.heat > heat ) { heat = wv * R0.heat; if ( wv > 0.35 ) reg = q; }

						}

						T = Math.max( 20, tday + heat * Tact * 0.9 );
						this.region[ k ] = reg;

						if ( this.band === 'VIS' ) {

							const glow = tr.surface === 'lava' ? Math.max( 0, n1 + 0.2 ) * 2 * ( 1 - lit * 0.6 ) : 0;
							// a deployed repo's city lights its night side
							const lights = ( gi && gi.deployed ) || tr.surface === 'city' ? Math.max( 0, noise3( nb[ 0 ] * 22, nb[ 1 ] * 22, nb[ 2 ] * 22, seed + 9 ) - 0.55 ) * 3 * Math.max( 0, - mu * 3 ) : 0;
							rgb = [ base[ 0 ] * ( diffuse + 0.015 ) + 255 * glow + 255 * lights, base[ 1 ] * ( diffuse + 0.015 ) + 110 * glow + 190 * lights, base[ 2 ] * ( diffuse + 0.015 ) + 20 * glow + 90 * lights ];

						} else if ( this.band === 'NIR' ) {

							const v = ( base[ 0 ] + base[ 1 ] + base[ 2 ] ) / 3 * ( NIR_K[ tr.surface ] || 1 ) * diffuse * 1.2;
							rgb = [ v, v, v ];

						}

					}

				}

			}

			if ( cov < 0.5 && Number.isFinite( T ) && kind !== 'hole' && kind !== 'far' ) T = NaN; // the limb's outer half is sky
			if ( Number.isFinite( T ) ) { this.temp[ k ] = T; temps.push( T ); if ( T < info.Tmin ) info.Tmin = T; if ( T > info.Tmax ) info.Tmax = T; }
			if ( rgb ) { d[ o ] = Math.min( 255, rgb[ 0 ] ) * cov; d[ o + 1 ] = Math.min( 255, rgb[ 1 ] ) * cov; d[ o + 2 ] = Math.min( 255, rgb[ 2 ] ) * cov; d[ o + 3 ] = 255; }

		}

		// thermal: every pixel through the palette, stretched between the scene's 2nd and 98th percentile
		if ( this.band === 'TIR' && temps.length ) {

			temps.sort( ( a, b ) => a - b );
			const lo = temps[ Math.floor( temps.length * 0.02 ) ], hi = Math.max( lo + 1, temps[ Math.floor( temps.length * 0.98 ) ] );
			info.stretch = [ lo, hi ];
			for ( let k = 0; k < N * N; k ++ ) {

				const T = this.temp[ k ];
				if ( ! Number.isFinite( T ) ) continue;
				const v = pal( ( T - lo ) / ( hi - lo ), _rgb ), o = k * 4;
				d[ o ] = v[ 0 ]; d[ o + 1 ] = v[ 1 ]; d[ o + 2 ] = v[ 2 ]; d[ o + 3 ] = 255;

			}

		}

		// an unresolved source: a point with the optics' diffraction spikes
		if ( ! resolved ) {

			const m = N >> 1, col = kind === 'far' ? [ 200, 170, 255 ] : [ 230, 240, 255 ];
			for ( let q = - 18; q <= 18; q ++ ) {

				const a = Math.exp( - Math.abs( q ) / 5 );
				for ( const [ x, y ] of [ [ m + q, m ], [ m, m + q ] ] ) { const o = ( y * N + x ) * 4; d[ o ] = Math.max( d[ o ], col[ 0 ] * a ); d[ o + 1 ] = Math.max( d[ o + 1 ], col[ 1 ] * a ); d[ o + 2 ] = Math.max( d[ o + 2 ], col[ 2 ] * a ); d[ o + 3 ] = 255; }

			}

		}

		this.ictx.putImageData( this.data, 0, 0 );
		this.info = info;

	}

	// a black hole's image: the shadow, the photon ring, and the disk seen tilted, its approaching side ( left ) brighter
	_holePixel( px, py, c, incl ) {

		const sh = 0.16, rr = Math.hypot( px, py );
		if ( rr < sh ) return { rgb: [ 0, 0, 0 ], T: 2.7 };
		const ring = Math.exp( - ( ( ( rr - sh * 1.08 ) / 0.012 ) ** 2 ) );
		// the disk plane: x stays, y stretched by the tilt
		const dy = py / Math.max( 0.15, incl ), dr = Math.hypot( px, dy );
		const rin = 0.27, rout = 1;
		let I = 0, T = NaN;
		if ( dr > rin && dr < rout && ! ( py > 0 && rr < sh * 1.4 ) ) {

			const x = dr / rin;
			const temp = Math.pow( x, - 0.75 ) * Math.pow( Math.max( 0, 1 - Math.sqrt( 1 / x ) * 0.9 ), 0.25 );
			const beam = Math.pow( 1 + 0.55 * ( - px / dr ), 3 );
			I = temp ** 4 * beam * 1.6;
			T = 4e6 * Math.pow( 10, - 1.3 * ( c.size ?? 0.5 ) ) * temp;
			I *= 0.85 + 0.15 * noise3( Math.atan2( dy, px ) * 6, dr * 14, 1, 3 );

		}

		// the far side of the disk, lensed over the top of the shadow
		const lens = py > 0 ? Math.exp( - ( ( ( rr - sh * 1.6 ) / 0.05 ) ** 2 ) ) * 0.5 : 0;
		const v = I + ring * 1.2 + lens;
		if ( v <= 0.002 ) return null;
		const tint = this.band === 'VIS' ? [ 255, 190, 120 ] : [ 255, 255, 255 ];
		return { rgb: [ tint[ 0 ] * Math.min( 1.2, v ), tint[ 1 ] * Math.min( 1.1, v * 0.9 ), tint[ 2 ] * Math.min( 1, v * 0.7 ) ], T: Number.isFinite( T ) ? T : 1e5 * ( ring + lens ) };

	}

	paint( ctx ) {

		const t = this.sky.target;
		this.header( ctx, 'EO/IR IMAGER', t ? t.name : 'no target' );
		for ( const b of this.buttons ) { b.on = b.id === 'band:' + this.band; if ( b.id === 'pal' ) { b.label = this.band === 'VIS' ? 'NATURAL' : this.band === 'NIR' ? 'GREY' : this.pal; b.disabled = this.band !== 'TIR'; } }
		ctx.fillStyle = 'rgba(0,10,16,0.7)'; // the image's own dark: space, behind the target
		ctx.fillRect( IX, IY, IS, IS );
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage( this.img, IX, IY, IS, IS );
		ctx.strokeStyle = SC.rule;
		ctx.strokeRect( IX + 0.5, IY + 0.5, IS - 1, IS - 1 );
		this._reticle( ctx );
		this._panel( ctx, t );
		this.drawButtons( ctx );

	}

	_reticle( ctx ) {

		const cx = IX + IS / 2, cy = IY + IS / 2;
		ctx.strokeStyle = 'rgba(169,228,255,0.35)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		for ( const [ a, b, c, d ] of [ [ cx - 14, cy, cx - 5, cy ], [ cx + 5, cy, cx + 14, cy ], [ cx, cy - 14, cx, cy - 5 ], [ cx, cy + 5, cx, cy + 14 ] ] ) { ctx.moveTo( a + 0.5, b + 0.5 ); ctx.lineTo( c + 0.5, d + 0.5 ); }
		ctx.stroke();
		// corner brackets
		const k = 12;
		ctx.strokeStyle = SC.dim;
		ctx.beginPath();
		for ( const [ x, y, sx, sy ] of [ [ IX + 6, IY + 6, 1, 1 ], [ IX + IS - 6, IY + 6, - 1, 1 ], [ IX + 6, IY + IS - 6, 1, - 1 ], [ IX + IS - 6, IY + IS - 6, - 1, - 1 ] ] ) { ctx.moveTo( x + 0.5, y + sy * k + 0.5 ); ctx.lineTo( x + 0.5, y + 0.5 ); ctx.lineTo( x + sx * k + 0.5, y + 0.5 ); }
		ctx.stroke();
		const p = this.hoverPt;
		if ( p && p[ 0 ] > IX && p[ 0 ] < IX + IS && p[ 1 ] > IY && p[ 1 ] < IY + IS ) {

			ctx.strokeStyle = SC.beam;
			ctx.beginPath();
			ctx.moveTo( p[ 0 ] - 9, p[ 1 ] + 0.5 ); ctx.lineTo( p[ 0 ] - 3, p[ 1 ] + 0.5 ); ctx.moveTo( p[ 0 ] + 3, p[ 1 ] + 0.5 ); ctx.lineTo( p[ 0 ] + 9, p[ 1 ] + 0.5 );
			ctx.moveTo( p[ 0 ] + 0.5, p[ 1 ] - 9 ); ctx.lineTo( p[ 0 ] + 0.5, p[ 1 ] - 3 ); ctx.moveTo( p[ 0 ] + 0.5, p[ 1 ] + 3 ); ctx.lineTo( p[ 0 ] + 0.5, p[ 1 ] + 9 );
			ctx.stroke();

		}

		text( ctx, `${ this.band } · ${ this.zoom }x`, IX + 8, IY + IS - 9, { size: 9, color: SC.text } );
		const inf = this.info;
		if ( inf && ! inf.resolved ) text( ctx, 'UNRESOLVED', IX + IS - 8, IY + IS - 9, { size: 9, color: SC.warn, align: 'right' } );

	}

	// the cursor's pixel: its temperature and language region
	probe() {

		const p = this.hoverPt;
		if ( ! p || p[ 0 ] <= IX || p[ 0 ] >= IX + IS || p[ 1 ] <= IY || p[ 1 ] >= IY + IS ) return null;
		const i = Math.floor( ( p[ 0 ] - IX ) / IS * N ), j = Math.floor( ( p[ 1 ] - IY ) / IS * N ), k = j * N + i;
		const T = this.temp[ k ];
		if ( ! Number.isFinite( T ) ) return { T: 2.7, sky: true };
		const r = this.region[ k ];
		return { T, region: r >= 0 ? this.regions[ r ] : null };

	}

	_panel( ctx, t ) {

		const x = 294, inf = this.info;
		let y = 44;
		const row = ( k, v, src, col = SC.bright ) => {

			text( ctx, k, x, y, { size: 8, color: SC.dim, ls: 0.8 } );
			ctx.font = font( 11, 500 );
			text( ctx, fit( ctx, v, 98 ), x, y + 14, { size: 11, color: col, weight: 500 } );
			if ( src ) text( ctx, src, x + 98, y, { size: 7, color: '#3f6f86', align: 'right' } );
			y += 30;

		};

		if ( ! t || ! inf ) return;
		const gi = t.traits && t.traits.info;
		row( 'ANG DIAM', inf.ang > 0.0175 ? ( inf.ang * 2 * 57.2958 ).toFixed( 1 ) + ' deg' : ( inf.ang * 2 * 206265 / 60 ).toFixed( 1 ) + ' arcmin', 'nav' );
		row( 'DIAMETER', t.kind === 'far' ? '--' : fmtDist( inf.R * 2 ), 'derived' );
		if ( t.kind === 'planet' || t.kind === 'fork' || t.kind === 'moon' ) row( 'PHASE', Math.round( inf.phase * 57.2958 ) + ' deg', 'nav' );
		row( 'T RANGE', Number.isFinite( inf.Tmin ) ? `${ fmtT( inf.Tmin ).replace( ' K', '' ) }-${ fmtT( inf.Tmax ) }` : '--', 'derived' );
		if ( gi ) {

			row( 'HEAT', fmtT( inf.Tact ), 'derived' );
			row( 'BRANCHES', gi.branches == null ? '?' : String( gi.branches ), 'graph' );
			row( 'SIZE', gi.sizeKB == null ? '--' : gi.sizeKB >= 1024 ? ( gi.sizeKB / 1024 ).toFixed( 1 ) + ' MB' : gi.sizeKB + ' KB', gi.sizeKB == null ? '' : 'graph' );

		}

		// the probe
		const pr = this.probe();
		y = Math.max( y, 268 );
		if ( pr ) {

			text( ctx, 'CROSSHAIR', x, y, { size: 8, color: SC.beam, ls: 0.8 } );
			text( ctx, pr.sky ? 'sky 2.7 K' : fmtT( pr.T ), x, y + 14, { size: 11, color: SC.beam, weight: 500 } );
			if ( pr.region ) {

				const col = LANG_COLOR[ pr.region.name ] || SC.text;
				ctx.fillStyle = col;
				ctx.fillRect( x, y + 21, 6, 6 );
				ctx.font = font( 9 );
				text( ctx, fit( ctx, `${ pr.region.name } ${ Math.round( pr.region.share * 100 ) }%`, 88 ), x + 9, y + 28, { size: 9, color: SC.text } );

			}

		}

		// the language legend under the image ( TIR: the hot regions are the code )
		if ( this.regions.length && this.band === 'TIR' ) {

			let lx = IX;
			ctx.font = font( 8 );
			for ( const r of this.regions ) {

				const lab = `${ r.name } ${ Math.round( r.share * 100 ) }%`;
				const w = ctx.measureText( lab ).width + 14;
				if ( lx + w > IX + IS ) break;
				ctx.fillStyle = LANG_COLOR[ r.name ] || SC.text;
				ctx.fillRect( lx, 372, 6, 6 );
				text( ctx, lab, lx + 9, 378, { size: 8, color: SC.dim } );
				lx += w;

			}

		} else if ( gi && this.band === 'VIS' && gi.branches ) text( ctx, `${ gi.branches } branch${ gi.branches === 1 ? '' : 'es' } · ${ gi.deployed ? 'deployed: night lights' : 'not deployed' }`, IX, 378, { size: 8, color: SC.dim } );

	}

	press( b ) {

		if ( b.id.startsWith( 'band:' ) ) { this.band = b.id.slice( 5 ); this.render(); return { op: 'band', band: this.band }; }
		if ( b.id === 'pal' ) { this.pal = PALS[ ( PALS.indexOf( this.pal ) + 1 ) % PALS.length ]; this.render(); return { op: 'palette', pal: this.pal }; }
		if ( b.id === 'zin' ) { this.zoom = Math.min( 8, this.zoom * 2 ); this.render(); return { op: 'zoom-in' }; }
		if ( b.id === 'zout' ) { this.zoom = Math.max( 1, this.zoom / 2 ); this.render(); return { op: 'zoom-out' }; }
		if ( b.id === 'zoom' ) return { op: 'zoom', zoom: true };
		return null;

	}

	// the wheel steps the zoom by two once enough of it has turned ( a trackpad sends many small deltas )
	wheel( dy ) {

		this._wacc = ( this._wacc || 0 ) + dy;
		if ( Math.abs( this._wacc ) < 80 ) return;
		dy = this._wacc;
		this._wacc = 0;
		const z = dy > 0 ? Math.max( 1, this.zoom / 2 ) : Math.min( 8, this.zoom * 2 );
		if ( z !== this.zoom ) { this.zoom = z; this.render(); this.dirty = true; }

	}

}
