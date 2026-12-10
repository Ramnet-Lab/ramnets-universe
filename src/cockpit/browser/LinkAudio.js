// The Quantum Link's sound: the relay's Opus packets ( type 0x02, 48 kHz mono, 20 ms each; PROTOCOL.md "Binary: audio" ) decoded
// with WebCodecs and played through the ship's own audio graph ( SpaceAudio ): into its master, so the Sound panel's mute and volume
// hold, and only once the ship's sound has started ( Engage or the first gesture; packets before that are dropped ). It sounds from
// the holo browser's desk: full when seated there, quieter across the bridge, still a chime from the helm, panned by where the desk
// is in the head's view, through a light speaker voicing ( the low rumble and the top end trimmed, a touch of presence ).
//
//   const s = new LinkAudio( () => app.audio )
//   s.packet( ms, seq, opus )   one packet ( RelayClient.onAudio ): decoded, then scheduled on a ~100 ms jitter buffer ( the relay
//                               batches packets 100 ms apart ); a gap in ms ( silence sends nothing ) restarts the schedule
//   s.place( d, side, k )       each frame: the listener's distance to the desk ( m ), its side ( - 1 left .. 1 right ), and a level
//                               factor ( 0 outside the cockpit )
//   s.on                        the toolbar's speaker toggle ( off: nothing plays, and the relay is asked to stop sending )
//   s.reset()                   a new session: the decoder closed, every scheduled sound stopped and let go
//   s.available                 a decoder exists: WebCodecs' AudioDecoder, or else the WebAssembly fallback ( opusFallback.js, its
//                               chunk fetched only when AudioDecoder is missing and a packet comes with sound on; packets that come
//                               while it loads are dropped )
//   s.live                      nodes alive right now ( scheduled sources ), for tests

import { loadOpusFallback } from './opusFallback.js';

const JITTER = 0.1; // s of buffer ahead of the clock
const GAP_MS = 60; // ms between packets that counts as silence: the schedule starts over

export class LinkAudio {

	constructor( audio, { AudioDecoder: AD = globalThis.AudioDecoder, EncodedAudioChunk: EAC = globalThis.EncodedAudioChunk, fallback = loadOpusFallback } = {} ) {

		this.audio = audio; // a function giving the SpaceAudio ( it is built after the cockpit )
		this.AD = AD; this.EAC = EAC;
		this.fallback = fallback; this._loading = null; this.usingFallback = false;
		this.on = true;
		this.dec = null;
		this.chain = null; // { ctx, input, out ( distance ), pan }
		this.sources = new Set();
		this.nextT = 0; this.lastMs = - 1e9;
		this.gain = 1; this.panV = 0;
		this.received = 0; this.played = 0;

	}

	get native() { return ! this.usingFallback && typeof this.AD === 'function' && typeof this.EAC === 'function'; }
	get available() { return this.native || this.usingFallback || ( !! this.fallback && typeof WebAssembly === 'object' ); }
	get live() { return this.sources.size; }

	// the ship's sound, when it is running ( never before Engage or a gesture )
	_ctx() {

		const a = this.audio && this.audio();
		const ctx = a && a.ctx;
		return ctx && a.master && a.started !== false && ctx.state === 'running' ? ctx : null;

	}

	_build( ctx ) {

		if ( this.chain && this.chain.ctx === ctx ) return this.chain;
		const a = this.audio();
		const input = ctx.createGain(); input.gain.value = 0.9;
		const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 130; hp.Q.value = 0.6;
		const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 2600; pres.Q.value = 0.9; pres.gain.value = 2.5;
		const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9500; lp.Q.value = 0.5;
		const out = ctx.createGain(); out.gain.value = this.gain;
		const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
		input.connect( hp ).connect( pres ).connect( lp ).connect( out );
		if ( pan ) { pan.pan.value = this.panV; out.connect( pan ).connect( a.master ); } else out.connect( a.master );
		this.chain = { ctx, input, out, pan, nodes: [ input, hp, pres, lp, out, pan ].filter( Boolean ) };
		return this.chain;

	}

	_decoder() {

		if ( this.dec ) return this.dec;
		if ( ! this.native && ! this.usingFallback ) { this._loadFallback(); return null; }
		try {

			this.dec = new this.AD( { output: ( d ) => this._play( d ), error: () => { this.dec = null; } } );
			this.dec.configure( { codec: 'opus', sampleRate: 48000, numberOfChannels: 1 } );

		} catch { this.dec = null; }
		return this.dec;

	}

	// no AudioDecoder: fetch the WebAssembly one ( once ) and decode with it from then on
	_loadFallback() {

		if ( this._loading || ! this.fallback || typeof WebAssembly !== 'object' ) return;
		this._loading = Promise.resolve().then( () => this.fallback() ).then( ( AD ) => {

			this.AD = AD; this.usingFallback = true;
			this.EAC = class { constructor( o ) { Object.assign( this, o ); } }; // { type, timestamp, data }

		} ).catch( () => { this.fallback = null; } );

	}

	packet( ms, seq, opus ) {

		this.received ++;
		if ( ! this.on || ! this._ctx() ) return; // muted by the toggle, or the ship's sound not started: dropped, not queued
		const dec = this._decoder();
		if ( ! dec ) return;
		if ( ms - this.lastMs > GAP_MS || ms < this.lastMs ) this.nextT = 0; // after silence ( or a new session's clock ): start over
		this.lastMs = ms;
		try { dec.decode( new this.EAC( { type: 'key', timestamp: ms * 1000, data: opus } ) ); } catch { /* a bad packet: skipped */ }

	}

	_play( data ) {

		const ctx = this._ctx();
		try {

			if ( ! ctx || ! this.on ) return;
			const n = data.numberOfFrames, sr = data.sampleRate;
			const buf = ctx.createBuffer( 1, n, sr );
			const f = new Float32Array( n );
			data.copyTo( f, { planeIndex: 0, format: 'f32-planar' } );
			buf.copyToChannel( f, 0 );
			const ch = this._build( ctx ), src = ctx.createBufferSource();
			src.buffer = buf;
			src.connect( ch.input );
			const now = ctx.currentTime;
			if ( this.nextT < now + 0.01 ) this.nextT = now + JITTER; // the first after a gap, or an underrun
			src.start( this.nextT );
			this.nextT += n / sr;
			this.sources.add( src );
			src.onended = () => { src.disconnect(); this.sources.delete( src ); };
			this.played ++;

		} finally { if ( data.close ) data.close(); }

	}

	// where the listener is: the desk's distance ( m ) and side; full seated, about a quarter at the helm, never below a whisper
	place( d, side = 0, k = 1 ) {

		this.gain = k * Math.max( 0.1, 1 / ( 1 + Math.max( 0, d - 0.8 ) ** 2 / 5 ) );
		this.panV = Math.max( - 0.7, Math.min( 0.7, side ) );
		const ch = this.chain;
		if ( ! ch ) return;
		const t = ch.ctx.currentTime;
		ch.out.gain.setTargetAtTime( this.gain, t, 0.08 );
		if ( ch.pan ) ch.pan.pan.setTargetAtTime( this.panV, t, 0.08 );

	}

	setOn( on ) {

		this.on = !! on;
		if ( ! this.on ) this._stopAll();

	}

	_stopAll() {

		for ( const s of this.sources ) { try { s.onended = null; s.stop(); } catch { /* not started */ } s.disconnect(); }
		this.sources.clear();
		this.nextT = 0; this.lastMs = - 1e9;

	}

	// a new session ( or none ): nothing of the last one carries over
	reset() {

		this._stopAll();
		if ( this.dec ) { try { this.dec.close(); } catch { /* closed */ } this.dec = null; }

	}

	dispose() {

		this.reset();
		if ( this.chain ) { for ( const n of this.chain.nodes ) n.disconnect(); this.chain = null; }

	}

}
