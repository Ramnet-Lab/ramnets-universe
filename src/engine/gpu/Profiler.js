import { GPU } from './GPU.js';

// Per-pass GPU timing, on only with ?perf=1 and the timestamp-query feature. Nothing here runs otherwise: the
// encoder methods are patched only when it is enabled, so a normal frame pays nothing.
//
// Every render and compute pass begun on the frame encoder ( GPU.encoder ) gets a begin and end timestamp. At
// submit the query set is resolved and copied into a readback buffer from a small ring; when it maps, each pass's
// time is added to a per-label window ( passes with the same label in one frame add up ).
//
// window.__gpuPerf.reset() clears the window, .report() gives { frames, totalMs, spanMs, passes: [ { label, median, p10, p90, count } ] }
// sorted by median. window.__perfGpu is a plain { label: median ms } of the last 120 frames ( for the shared perf suite ).
// Chrome quantizes timestamps to 100 us unless launched with --disable-dawn-features=timestamp_quantization.

const MAX_PASSES = 256; // per frame
const RING = 4;
const HISTORY = 120;

export function perfRequested() {

	try { return new URLSearchParams( location.search ).get( 'perf' ) === '1'; } catch { return false; }

}

export const Profiler = {

	enabled: false,
	_labels: [],
	_free: [],
	_win: new Map(), // label -> number[] ( ms per frame )
	_total: [],
	_span: [],
	_perFrame: [], // { total, sum: Map } per frame, for the quiet-frame view
 // first begin to last end
	_frames: 0,

	init() {

		if ( this.enabled || ! GPU.hasTimestamp || ! perfRequested() ) return false;
		const d = GPU.device;
		this.enabled = true;
		this._qs = d.createQuerySet( { type: 'timestamp', count: MAX_PASSES * 2, label: 'perf timestamps' } );
		this._resolve = d.createBuffer( { size: MAX_PASSES * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC, label: 'perf resolve' } );
		for ( let i = 0; i < RING; i ++ ) this._free.push( d.createBuffer( { size: MAX_PASSES * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: 'perf readback' } ) );

		const P = this;
		const inject = ( desc, kind ) => {

			if ( this !== P || ! desc ) return desc;
			if ( desc.timestampWrites || P._labels.length >= MAX_PASSES ) return desc;
			const i = P._labels.length;
			P._labels.push( desc.label || kind );
			return { ...desc, timestampWrites: { querySet: P._qs, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } };

		};
		const E = GPUCommandEncoder.prototype;
		const br = E.beginRenderPass, bc = E.beginComputePass;
		E.beginRenderPass = function ( desc ) { return br.call( this, this === GPU.encoder ? inject.call( P, desc, 'render' ) : desc ); };
		E.beginComputePass = function ( desc ) { return bc.call( this, this === GPU.encoder ? inject.call( P, desc || {}, 'compute' ) : desc ); };

		// the submit hooks are one-shot: re-arm every frame from beginFrame
		const bf = GPU.beginFrame;
		GPU.beginFrame = function () { const e = bf.call( this ); P._arm(); return e; };

		window.__gpuPerf = { reset: () => this.reset(), report: () => this.report(), frames: () => this._perFrame.map( ( f ) => ( { tag: f.tag, total: f.total, passes: Object.fromEntries( f.sum ) } ) ) };
		Object.defineProperty( window, '__perfGpu', { configurable: true, get: () => {

			const o = {};
			for ( const p of this.report( HISTORY ).passes ) o[ p.label ] = p.median;
			return o;

		} } );
		return true;

	},

	_arm() {

		if ( this._armed ) return;
		this._armed = true;
		let buf = null, labels = null;
		const tag = window.__perfTag; // a caller's label for this frame ( A / B runs that alternate per frame ), kept with it
		GPU.onSubmit( ( enc ) => {

			this._armed = false;
			labels = this._labels;
			this._labels = [];
			const n = labels.length;
			if ( ! n || ! this._free.length ) { labels = null; return; }
			buf = this._free.pop();
			enc.resolveQuerySet( this._qs, 0, n * 2, this._resolve, 0 );
			enc.copyBufferToBuffer( this._resolve, 0, buf, 0, n * 16 );

		}, () => {

			if ( ! labels ) return;
			const b = buf, L = labels;
			b.mapAsync( GPUMapMode.READ, 0, L.length * 16 ).then( () => {

				const t = new BigUint64Array( b.getMappedRange( 0, L.length * 16 ) );
				const sum = new Map();
				// Passes overlap on the GPU ( a tiled GPU starts the next pass's vertex work while the last one shades ), so a
				// pass's own begin..end span counts its neighbours too. Each pass is charged only the time from the later of its
				// begin and the previous pass's end to its own end: the charges add up to the frame's busy time.
				let total = 0, prev = 0n, first = 0n;
				for ( let i = 0; i < L.length; i ++ ) {

					const a = t[ 2 * i ], e = t[ 2 * i + 1 ];
					if ( ! first || ( a && a < first ) ) first = a;
					const s = a > prev ? a : prev;
					const ms = e > s ? Number( e - s ) / 1e6 : 0;
					if ( e > prev ) prev = e;
					sum.set( L[ i ], ( sum.get( L[ i ] ) || 0 ) + ms );
					total += ms;

				}
				this._span.push( prev > first ? Number( prev - first ) / 1e6 : 0 );
				b.unmap();
				this._free.push( b );
				for ( const [ k, v ] of sum ) { let w = this._win.get( k ); if ( ! w ) this._win.set( k, w = [] ); w.push( v ); }
				this._total.push( total );
				this._perFrame.push( { total, sum, tag } );
				if ( this._perFrame.length > 4000 ) this._perFrame.shift();
				this._frames ++;

			}, () => this._free.push( b ) );

		} );

	},

	reset() {

		this._win.clear();
		this._total.length = 0;
		this._span.length = 0;
		this._perFrame.length = 0;
		this._frames = 0;

	},

	report( last = Infinity ) {

		const st = ( arr ) => {

			const a = arr.slice( - last ).sort( ( x, y ) => x - y );
			const q = ( p ) => a.length ? a[ Math.min( a.length - 1, Math.floor( p * a.length ) ) ] : 0;
			return { median: + q( 0.5 ).toFixed( 3 ), p10: + q( 0.1 ).toFixed( 3 ), p90: + q( 0.9 ).toFixed( 3 ), count: a.length };

		};
		const passes = [];
		for ( const [ label, w ] of this._win ) passes.push( { label, ...st( w ) } );
		passes.sort( ( x, y ) => y.median - x.median );
		// quiet: the 30 % of frames with the least GPU time. On a machine shared with other GPU clients the long passes absorb
		// their time slices; the quiet frames show what the frame itself costs
		const fr = this._perFrame.slice( - last ).sort( ( a, b ) => a.total - b.total );
		const q = fr.slice( 0, Math.max( 1, Math.round( fr.length * 0.3 ) ) );
		const quiet = { frames: q.length, totalMs: q.length ? + ( q.reduce( ( a, f ) => a + f.total, 0 ) / q.length ).toFixed( 3 ) : 0, passes: {} };
		for ( const f of q ) for ( const [ k, v ] of f.sum ) quiet.passes[ k ] = ( quiet.passes[ k ] || 0 ) + v / q.length;
		for ( const k in quiet.passes ) quiet.passes[ k ] = + quiet.passes[ k ].toFixed( 3 );
		return { frames: Math.min( this._frames, last ), totalMs: st( this._total ), spanMs: st( this._span ), quiet, passes };

	},

};
