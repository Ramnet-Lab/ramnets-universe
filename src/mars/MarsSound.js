// Mars' footfalls and servos, synthesised on the space audio's context: a soft low thud with a short metallic tick when a
// pair of slabs takes the load, a brief rising whine when a pair lifts, a damped hiss when the rails settle. Quiet, and
// fading with distance from the listener. A handful of nodes per event ( about three events a second while he walks ).
//   const s = new MarsSound( spaceAudio );  marsBody.onStep = ( type, pair, k, hip ) => s.play( type, k, hip, listenerPos );

export class MarsSound {

	constructor( audio ) {

		this.audio = audio; // SpaceAudio: ctx, master ( built on the first gesture )
		this.noise = null;
		this.volume = 0.5;

	}

	_ready() {

		const a = this.audio, ctx = a && a.ctx;
		if ( ! ctx || ctx.state !== 'running' || ! a.master ) return null;
		if ( ! this.noise ) {

			const n = ctx.sampleRate * 0.5, b = ctx.createBuffer( 1, n, ctx.sampleRate ), d = b.getChannelData( 0 );
			for ( let i = 0; i < n; i ++ ) d[ i ] = Math.random() * 2 - 1;
			this.noise = b;

		}

		return ctx;

	}

	// type: 'strike' | 'lift' | 'settle'; k: 0..1 strength; at: his hip, ear: the listener ( same frame )
	play( type, k, at, ear ) {

		const ctx = this._ready();
		if ( ! ctx ) return;
		const d = ear ? Math.hypot( at.x - ear.x, at.z - ear.z ) : 2;
		const g0 = this.volume * Math.min( 1, 1.6 / ( 1 + d * d * 0.25 ) );
		if ( g0 < 0.004 ) return;
		const t = ctx.currentTime, out = ctx.createGain();
		out.gain.value = g0;
		out.connect( this.audio.master );
		const stop = [];
		if ( type === 'strike' ) {

			// the thud: a sine dropping from 95 to 55 Hz, 0.16 s
			const o = ctx.createOscillator(), og = ctx.createGain();
			o.frequency.setValueAtTime( 95, t ); o.frequency.exponentialRampToValueAtTime( 55, t + 0.14 );
			og.gain.setValueAtTime( 0, t ); og.gain.linearRampToValueAtTime( 0.55 * k, t + 0.008 ); og.gain.exponentialRampToValueAtTime( 0.0005, t + 0.16 );
			o.connect( og ).connect( out ); o.start( t ); o.stop( t + 0.18 ); stop.push( o, og );
			// the tick: band-passed noise at 2.4 kHz, 25 ms
			this._noise( ctx, out, t, 2400, 6, 0.12 * k, 0.025, stop );

		} else if ( type === 'lift' ) {

			// the servo: a filtered saw rising 210 -> 330 Hz
			const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), og = ctx.createGain();
			o.type = 'sawtooth';
			o.frequency.setValueAtTime( 210, t ); o.frequency.linearRampToValueAtTime( 330, t + 0.22 );
			f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 2;
			og.gain.setValueAtTime( 0, t ); og.gain.linearRampToValueAtTime( 0.045 * ( 0.5 + k ), t + 0.05 ); og.gain.linearRampToValueAtTime( 0, t + 0.26 );
			o.connect( f ).connect( og ).connect( out ); o.start( t ); o.stop( t + 0.28 ); stop.push( o, f, og );

		} else if ( type === 'settle' ) {

			this._noise( ctx, out, t, 700, 1.2, 0.06 * k, 0.35, stop );

		}

		setTimeout( () => { for ( const n of stop ) n.disconnect(); out.disconnect(); }, 600 );

	}

	_noise( ctx, out, t, freq, q, peak, dur, list ) {

		const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
		s.buffer = this.noise;
		f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
		g.gain.setValueAtTime( 0, t ); g.gain.linearRampToValueAtTime( peak, t + 0.004 ); g.gain.exponentialRampToValueAtTime( 0.0005, t + dur );
		s.connect( f ).connect( g ).connect( out ); s.start( t, Math.random() * 0.3 ); s.stop( t + dur + 0.02 );
		list.push( s, f, g );

	}

}
