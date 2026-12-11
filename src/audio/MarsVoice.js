// TARS speaks. A line he has a recording of ( public/voice/tars/manifest.json: the greeting, his replies, the ship's calls, Kokoro
// am_onyx ) plays from that clip; any other line ( the chat's answers, the feed ) is synthesized by Kokoro in a module worker, whose
// model is fetched only on the first cockpit entry or the first click on him. The manifest is a few kilobytes and loads with it.
// Lines queue ( no overlap, a queued line older than 8 s is dropped ), play through SpaceAudio's master gain ( so the Sound button
// and the volume slider apply ) after the TARS filter chain, and duck the music to 35 % while they play. While a line plays the
// screen hears of it ( beginSpeech, setLevel, endSpeech ): its display, his cue light and the segments' speech motion.
import { sanitizeForSpeech, MARS_GREETING, pickLine } from './marsSpeech.js';
import { buildTarsChain } from './tarsChain.js';
import { respell } from './tarsLines.js';

export const MAX_AGE_MS = 8000;
export const DUCK_LEVEL = 0.35;
const MAX_QUEUE = 4;

// Opus in WebM where the browser plays it, else AAC
function pickExt() {

	try {

		const el = document.createElement( 'audio' );
		const r = el.canPlayType ? el.canPlayType( 'audio/webm; codecs="opus"' ) : '';
		return r === 'probably' || r === 'maybe' ? 'webm' : 'm4a';

	} catch { return 'm4a'; }

}

const norm = ( s ) => String( s === null || s === undefined ? '' : s ).replace( /\s+/g, ' ' ).trim();

export class MarsVoice {

	constructor( audio, { makeWorker, base, fetchFn } = {} ) {

		this.audio = audio;
		this.mars = null; // the TARS screen ( MarsScreen ): talk ( cue light ), push ( the loading line ), the speech display
		this.state = 'idle'; // the live voice: idle, loading, ready, failed
		this.queue = []; // { text, raw, t }
		this.current = null;
		this.chain = null;
		this.analyser = null;
		this.worker = null;
		this.makeWorker = makeWorker || ( () => new Worker( new URL( './marsVoice.worker.js', import.meta.url ), { type: 'module' } ) );
		this.base = base || ( typeof document !== 'undefined' ? new URL( 'voice/', document.baseURI ).href : 'voice/' );
		this.fetch = fetchFn || ( ( ...a ) => fetch( ...a ) );
		this.manifest = null; // the recorded lines: 'idle', 'loading', 'ready', 'failed' in this.clipState
		this.clipState = 'idle';
		this.textIndex = new Map(); // line text -> clip id
		this.clips = new Map(); // clip id -> Promise of an AudioBuffer
		this.ext = typeof document !== 'undefined' ? pickExt() : 'm4a';
		this.greeted = false;
		this.lastLine = '';
		this.loadingShown = false;
		this.pending = null; // { id, item }: a line being synthesized or decoded ( the next one is prepared while this one plays )
		this._starting = false;
		this.next = null; // { buffer } or { pcm, sampleRate }: ready, waiting for the current line to end
		this.nextId = 1;
		this.spoken = 0; // lines played, for tests
		this.recorded = 0; // of them, from a clip
		this.dropped = 0;
		this.progress = 0;
		this.loadMs = 0;
		this.modelBytes = 0;
		this._loadStart = 0;
		this._playing = null;
		this._lvl = null;
		this._raf = 0;
		this._gen = 0; // stop() bumps it: a line already on its way to the speakers is then dropped

	}

	attach( mars ) {

		this.mars = mars;

	}

	// the manifest, the model and the worker load here and nowhere earlier
	warm() {

		this._manifest();
		if ( this.state !== 'idle' ) return;
		this.state = 'loading';
		this._loadStart = performance.now();
		try {

			this.worker = this.makeWorker();
			this.worker.onmessage = ( e ) => this._onMessage( e.data || {} );
			this.worker.onerror = () => this._fail( 'worker error' );
			this.worker.postMessage( { type: 'load', base: this.base } );

		} catch ( err ) {

			this._fail( String( err && err.message || err ) );

		}

	}

	_manifest() {

		if ( this.clipState !== 'idle' ) return;
		this.clipState = 'loading';
		( async () => {

			const res = await this.fetch( this.base + 'tars/manifest.json' );
			if ( ! res.ok ) throw new Error( 'manifest ' + res.status );
			const m = await res.json();
			for ( const id in m.clips ) if ( ! this.textIndex.has( m.clips[ id ].text ) ) this.textIndex.set( m.clips[ id ].text, id );
			this.manifest = m;
			this.clipState = 'ready';

		} )().catch( ( err ) => {

			this.clipState = 'failed';
			console.info( 'TARS recorded lines unavailable, every line goes to the live voice: ' + ( err && err.message || err ) );

		} ).then( () => {

			// time spent waiting for the manifest does not count against a line's age
			const now = performance.now();
			for ( const q of this.queue ) q.t = now;
			this._pump();

		} );

	}

	// the clip id for a line, null when there is none, undefined while the manifest is still on its way
	_clipFor( raw ) {

		if ( this.clipState === 'loading' ) return undefined;
		return ( this.clipState === 'ready' && this.textIndex.get( raw ) ) || null;

	}

	// a clip, fetched and decoded once ( the other format when the first one fails )
	_clip( id ) {

		if ( this.clips.has( id ) ) return this.clips.get( id );
		const c = this.manifest.clips[ id ];
		const p = ( async () => {

			let last = null;
			for ( const ext of [ this.ext, this.ext === 'webm' ? 'm4a' : 'webm' ] ) {

				try {

					const r = await this.fetch( this.base + 'tars/' + c.files[ ext ] );
					if ( ! r.ok ) throw new Error( c.files[ ext ] + ' ' + r.status );
					const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
					const buf = await new OC( 1, 1, 48000 ).decodeAudioData( await r.arrayBuffer() );
					this.ext = ext;
					return buf;

				} catch ( e ) { last = e; }

			}

			throw last;

		} )();
		this.clips.set( id, p );
		p.catch( () => this.clips.delete( id ) );
		return p;

	}

	// first cockpit entry: start the load and greet once
	enter() {

		this.warm();
		if ( this.greeted ) return;
		this.greeted = true;
		this.say( MARS_GREETING );

	}

	// a click or tap on his body: a line from his set, shown in his feed and spoken
	click() {

		this.warm();
		const line = pickLine( this.lastLine );
		this.lastLine = line;
		if ( this.mars ) this.mars.push( line, 'info' );
		this.say( line );
		return line;

	}

	// queue a line for speech ( the text is sanitized here; the raw text finds its recording )
	say( text ) {

		const raw = norm( text );
		const clean = sanitizeForSpeech( respell( raw ) );
		if ( ! clean ) return false;
		if ( this.state === 'failed' && this.clipState !== 'loading' && ! this._clipFor( raw ) ) return false;
		this.warm();
		this.queue.push( { text: clean, raw, t: performance.now() } );
		while ( this.queue.length > MAX_QUEUE ) { this.queue.shift(); this.dropped ++; }
		this._pump();
		return true;

	}

	_onMessage( m ) {

		if ( m.type === 'progress' ) {

			if ( m.total ) { this.progress = m.loaded / m.total; if ( /\.onnx$/.test( m.file || '' ) ) this.modelBytes = m.total; }

		} else if ( m.type === 'ready' ) {

			this.state = 'ready';
			this.loadMs = Math.round( performance.now() - this._loadStart );
			// time spent waiting for the model does not count against a line's age
			const now = performance.now();
			for ( const q of this.queue ) q.t = now;
			this._pump();

		} else if ( m.type === 'error' ) this._fail( m.message );
		else if ( m.type === 'audio' ) this._ready( m.id, { pcm: m.pcm, sampleRate: m.sampleRate } );
		else if ( m.type === 'failed' ) this._ready( m.id, null ); // one line failed to synthesize: skip it, keep the module

	}

	// a line's audio is ready ( or null: skip it )
	_ready( id, audio ) {

		const p = this.pending;
		if ( ! p || p.id !== id ) return;
		this.pending = null;
		if ( audio ) {

			if ( this._playing || this._starting ) this.next = audio; else this._play( audio );

		}

		this._pump(); // the line after this one is prepared while this one plays

	}

	_fail( message ) {

		if ( this.state === 'failed' ) return;
		this.state = 'failed';
		// the lines that needed the model go; recorded ones still play
		this.queue = this.queue.filter( ( q ) => ! q.live && this._clipFor( q.raw ) !== null );
		if ( this.pending && ! this.pending.clip ) this.pending = null;
		try { if ( this.worker ) this.worker.terminate(); } catch { /* gone */ }
		this.worker = null;
		console.info( 'TARS live voice unavailable, new lines stay text: ' + message );
		this._pump();

	}

	_pump() {

		if ( this.pending || this.next ) return;
		const now = performance.now();
		while ( this.queue.length ) {

			const item = this.queue[ 0 ];
			if ( now - item.t > MAX_AGE_MS ) { this.queue.shift(); this.dropped ++; continue; }
			const clip = item.live ? null : this._clipFor( item.raw );
			if ( clip === undefined ) return; // the manifest is on its way
			const id = this.nextId ++;
			if ( clip ) {

				this.queue.shift();
				this._playClip( id, item, clip );
				return;

			}

			if ( this.state === 'failed' ) { this.queue.shift(); this.dropped ++; continue; }
			if ( this.state !== 'ready' ) {

				if ( this.mars && ! this.loadingShown ) { this.loadingShown = true; this.mars.push( 'Voice module loading', 'info' ); }
				// a recorded line further back need not wait for the model: it goes ahead of the lines that do
				for ( let j = 1; j < this.queue.length; j ++ ) {

					const q = this.queue[ j ];
					if ( now - q.t > MAX_AGE_MS || q.live ) continue;
					const c = this._clipFor( q.raw );
					if ( ! c ) continue;
					this.queue.splice( j, 1 );
					this._playClip( id, q, c );
					return;

				}

				return;

			}

			this.queue.shift();
			this.pending = { id, item };
			this.worker.postMessage( { type: 'speak', id, text: item.text } );
			return;

		}

	}

	// a recorded line: its clip decoded, then played; a clip that cannot be fetched or decoded in either format sends the line to
	// the live voice instead ( unless that failed too )
	_playClip( id, item, clip ) {

		this.pending = { id, item, clip: true };
		this._clip( clip ).then( ( buffer ) => this._ready( id, { buffer } ), () => {

			if ( ! this.pending || this.pending.id !== id ) return;
			this.pending = null;
			if ( this.state === 'failed' ) this.dropped ++;
			else { item.live = true; this.queue.unshift( item ); }
			this._pump();

		} );

	}

	async _play( audio ) {

		const a = this.audio;
		const gen = this._gen;
		let started = false;
		this._starting = true;
		try {

			a.prepare();
			await a.start();
			const ctx = a.ctx;
			if ( ctx && a.master && ctx.state !== 'closed' ) {

				if ( ctx.state === 'suspended' ) { try { await ctx.resume(); } catch { /* needs a gesture */ } }
				if ( ctx.state === 'running' && gen === this._gen ) {

					if ( ! this.chain ) {

						this.chain = buildTarsChain( ctx );
						this.chain.output.connect( a.master );
						this.analyser = ctx.createAnalyser();
						this.analyser.fftSize = 512;
						this.chain.output.connect( this.analyser );

					}

					let buf = audio.buffer;
					if ( ! buf ) { buf = ctx.createBuffer( 1, audio.pcm.length, audio.sampleRate ); buf.copyToChannel( audio.pcm, 0 ); }
					const src = ctx.createBufferSource();
					src.buffer = buf;
					src.connect( this.chain.input );
					this._playing = src;
					const done = () => {

						if ( this._playing !== src ) return;
						this._playing = null;
						const nxt = this.next;
						this.next = null;
						if ( nxt ) { this._starting = true; setTimeout( () => this._play( nxt ), 180 ); this._pump(); return; } // the music stays ducked between lines
						this._speechEnd();
						a.duckMusic( 1, 500 );
						this._pump();

					};

					src.onended = done;
					a.duckMusic( DUCK_LEVEL, 200 );
					src.start();
					this.spoken ++;
					if ( audio.buffer ) this.recorded ++;
					this._speechStart( buf.duration );
					started = true;

				}

			}

		} catch ( err ) {

			console.info( 'TARS voice playback skipped: ' + ( err && err.message || err ) );

		}

		this._starting = false;
		if ( ! started ) {

			const nxt = this.next;
			this.next = null;
			if ( nxt ) this._play( nxt );
			else this._speechEnd();
			this._pump();

		}

	}

	// the screen hears that a line is playing: the cue light, the speech display, the level meter and the segments' motion
	_speechStart( duration ) {

		const m = this.mars;
		if ( ! m ) return;
		m.talk = duration + 0.3;
		if ( m.beginSpeech ) m.beginSpeech();
		if ( this._raf || typeof requestAnimationFrame !== 'function' ) return;
		const step = () => {

			this._raf = 0;
			if ( ! this._playing && ! this._starting ) return;
			const an = this.analyser;
			if ( an && m.setLevel ) {

				if ( ! this._lvl ) this._lvl = new Float32Array( an.fftSize );
				an.getFloatTimeDomainData( this._lvl );
				let s = 0;
				for ( let i = 0; i < this._lvl.length; i ++ ) s += this._lvl[ i ] * this._lvl[ i ];
				m.setLevel( Math.min( 1, Math.sqrt( s / this._lvl.length ) * 4 ) );

			}

			this._raf = requestAnimationFrame( step );

		};

		this._raf = requestAnimationFrame( step );

	}

	_speechEnd() {

		const m = this.mars;
		if ( m && m.endSpeech ) m.endSpeech();

	}

	// hush: the queue, the line being prepared and the one playing all go ( the host paused, or a new question cut in ). The model stays
	stop() {

		this._gen ++;
		this.dropped += this.queue.length;
		this.queue.length = 0;
		this.next = null;
		if ( this.pending ) this.pending = null; // its audio arrives later and is ignored ( the id no longer matches )
		const src = this._playing;
		if ( src ) {

			this._playing = null;
			try { src.onended = null; src.stop(); } catch { /* ended */ }
			if ( this.mars ) this.mars.talk = 0;
			this._speechEnd();
			this.audio.duckMusic( 1, 300 );

		}

	}

	dispose() {

		this.queue.length = 0;
		this.next = null;
		try { if ( this.worker ) this.worker.terminate(); } catch { /* gone */ }
		this.worker = null;
		if ( this._playing ) { try { this._playing.stop(); } catch { /* ended */ } this._playing = null; }
		if ( this.chain ) { for ( const n of this.chain.nodes ) { try { n.disconnect(); } catch { /* already */ } } this.chain = null; }
		this._speechEnd();
		this.audio.duckMusic( 1, 1 );
		this.state = 'failed';

	}

}
