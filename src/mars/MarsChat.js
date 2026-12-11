// Two-way talk with Mars, all in the browser: typed or spoken ( push-to-talk, Whisper ) questions, a small language model for the
// answers ( streamed onto his screen and into captions ), Kokoro for his voice. Nothing loads before the first Talk: the language
// model then, the speech model on the first push-to-talk. If a model cannot load, he stays text: a canned reply, or text only.
import { snapshot } from './context.js';
import { buildMessages, tidyReply, OFFLINE_REPLY } from './persona.js';
import { parseRequest, describe, confirm } from './actions.js';
import { quickAnswer } from './answers.js';
import { Mic } from './mic.js';

export const MAX_TOKENS = 60;
export const ANSWER_TIMEOUT_MS = 45000;
const HOLD_MS = 280; // M held this long is push-to-talk; a shorter press opens the text box

const pct = ( a, b ) => Math.max( 0, Math.min( 99, Math.floor( ( a / Math.max( 1, b ) ) * 100 ) ) );

export class MarsChat {

	// app: the App ( read for the context, written only through onAction ). box: a ChatBox ( or a stub in tests ).
	// opts: { home, screen, voice, onAction( a ), canTalk(), isMuted(), makeLLM(), makeSTT(), makeMic() }
	constructor( app, box, opts = {} ) {

		this.app = app;
		this.box = box;
		this.o = opts;
		this.screen = opts.screen || null;
		this.voice = opts.voice || null;
		this.llm = { state: 'idle', worker: null, progress: 0, info: null };
		this.stt = { state: 'idle', worker: null, progress: 0, info: null };
		this.history = []; // { q, a }
		this.turn = null; // { id, q, text, spoken, t0, timer }
		this.nextId = 1;
		this.mic = opts.makeMic ? opts.makeMic() : new Mic();
		this.mic.onMax = () => this.ptt( false );
		this.listening = false;
		this.hearing = 0; // clips being transcribed
		this.stats = { asked: 0, answered: 0, quick: 0, tokens: 0, ms: 0, firstTokenMs: 0, heard: 0, sttMs: 0 };
		this._keyT = 0;
		this._keyHeld = false;
		this._pendingQ = null; // a question asked while the model warms up
		if ( this.box ) this.box.setMic( Mic.supported() || opts.makeMic ? '' : 'none' );

	}

	get allowed() {

		return ! this.o.canTalk || this.o.canTalk();

	}

	// ------------------------------------------------------------------ the box and the keys

	open() {

		if ( ! this.allowed ) return false;
		this.box.open();
		if ( this.screen ) this.screen.setTalking( true );
		this._status();
		return true;

	}

	close() {

		this.box.close();

	}

	// M: a tap opens the box, a hold talks. Called by the App's key handler with keydown / keyup of KeyM
	key( down, repeat ) {

		if ( down ) {

			if ( repeat || this._keyT || this._keyHeld ) return;
			if ( ! this.allowed ) return;
			this._keyT = setTimeout( () => { this._keyT = 0; this._keyHeld = true; this.ptt( true ); }, HOLD_MS );
			return;

		}

		if ( this._keyT ) { clearTimeout( this._keyT ); this._keyT = 0; this.open(); return; }
		if ( this._keyHeld ) { this._keyHeld = false; this.ptt( false ); }

	}

	// ------------------------------------------------------------------ the language model

	_makeLLM() {

		return this.o.makeLLM ? this.o.makeLLM() : new Worker( new URL( './llm.worker.js', import.meta.url ), { type: 'module' } );

	}

	warm() {

		const L = this.llm;
		if ( L.state !== 'idle' ) return;
		L.state = 'loading';
		try {

			L.worker = this._makeLLM();
			L.worker.onmessage = ( e ) => this._onLLM( e.data || {} );
			L.worker.onerror = ( e ) => { if ( e && e.preventDefault ) e.preventDefault(); this._llmFail( 'worker error' ); };
			L.worker.postMessage( { type: 'load', variant: this.o.variant } );

		} catch ( err ) { this._llmFail( String( err && err.message || err ) ); }

		this._status();

	}

	_onLLM( m ) {

		const L = this.llm;
		if ( m.type === 'progress' ) { L.progress = m.loaded / Math.max( 1, m.total ); this._status(); return; }
		if ( m.type === 'ready' ) {

			L.state = 'ready';
			L.info = { device: m.device, dtype: m.dtype, model: m.model, bytes: m.bytes, ms: m.ms };
			this._status();
			const q = this._pendingQ;
			this._pendingQ = null;
			if ( q ) this._ask( q.q, q.note );
			return;

		}

		if ( m.type === 'error' ) { this._llmFail( m.message ); return; }
		const t = this.turn;
		if ( ! t || m.id !== t.id ) return;
		if ( m.type === 'token' ) {

			if ( ! t.text ) this.stats.firstTokenMs = Math.round( performance.now() - t.t0 );
			t.text += m.text;
			this._show( tidyReply( t.text ) || '…', false );
			this._speakSentences( false );
			if ( ( t.text.match( /[.!?]["')\]]?\s/g ) || [] ).length >= 3 ) this._stopLLM(); // three sentences said: enough

		} else if ( m.type === 'done' ) {

			this.stats.tokens += m.tokens || 0;
			this.stats.ms += m.ms || 0;
			this._finish( tidyReply( m.text ) || 'I do not know.' );

		} else if ( m.type === 'failed' ) this._finish( 'Something in my head misfired. Ask me again.' );

	}

	_llmFail( message ) {

		const L = this.llm;
		if ( L.state === 'failed' ) return;
		L.state = 'failed';
		try { if ( L.worker ) L.worker.terminate(); } catch { /* gone */ }
		L.worker = null;
		console.info( 'TARS conversation unavailable, canned replies only: ' + message );
		this._status();
		const q = this._pendingQ;
		this._pendingQ = null;
		if ( q ) this._finish( q.note ? q.note : OFFLINE_REPLY );
		else if ( this.turn ) this._finish( OFFLINE_REPLY );

	}

	// ------------------------------------------------------------------ one turn

	send( text ) {

		const q = String( text || '' ).replace( /\s+/g, ' ' ).trim().slice( 0, 200 );
		if ( ! q || ! this.allowed ) return false;
		if ( this.turn || this._pendingQ ) this.interrupt();
		this.stats.asked ++;
		if ( this.screen ) { this.screen.setTalking( true ); this.screen.chatLine( 'you', q ); }
		this.box.caption( 'you', q );
		// a request Mars can carry out ( src/mars/actions.js ): done, and confirmed in his own fixed words
		const app = this.app;
		const names = app && typeof app._repoList === 'function' ? app._repoList().map( ( r ) => r.name ) : [];
		const target = app && app.orbit && app.orbit.target ? app.orbit.target.name : '';
		const acts = parseRequest( q, { names, target } );
		this.actions = acts;
		this.turn = { id: this.nextId ++, q, text: '', spoken: 0, t0: performance.now(), note: '', timer: 0 };
		if ( acts.length ) {

			// done or refused, he says so himself: a small model only blurs a plain confirmation
			const lines = [], notes = [];
			for ( const a of acts ) {

				let ok;
				try { ok = this.o.onAction ? this.o.onAction( a ) !== false : false; } catch { ok = false; }
				lines.push( confirm( a, ok ) );
				if ( ok ) notes.push( describe( a ) );

			}

			this.turn.note = notes.join( ' ' );
			this.stats.quick ++;
			this._finish( lines.join( ' ' ) );
			return true;

		}

		// the ship's own numbers: read straight from the live state
		const quick = quickAnswer( q, snapshot( app, { home: this.o.home } ) );
		if ( quick ) { this.stats.quick ++; this._finish( quick ); return true; }
		const note = '';
		if ( this.screen ) this.screen.chatLine( 'mars', '…', true );
		this.warm();
		if ( this.llm.state === 'failed' ) { this._finish( OFFLINE_REPLY ); return true; }
		if ( this.llm.state !== 'ready' ) { this._pendingQ = { q, note }; this._status(); return true; }
		this._ask( q, note );
		return true;

	}

	_ask( q, note ) {

		const t = this.turn;
		if ( ! t || ! this.llm.worker ) return;
		t.t0 = performance.now();
		const snap = snapshot( this.app, { home: this.o.home } );
		const messages = buildMessages( snap, this.history, q, note );
		this.lastMessages = messages;
		this.llm.worker.postMessage( { type: 'ask', id: t.id, messages, maxTokens: MAX_TOKENS } );
		t.timer = setTimeout( () => { if ( this.turn === t ) this._stopLLM(); }, ANSWER_TIMEOUT_MS );
		this._status( 'thinking' );

	}

	// the answer so far, on the screen and in the captions
	_show( text, final ) {

		if ( this.screen ) this.screen.chatLine( 'mars', text, ! final );
		this.box.caption( 'mars', text );

	}

	// whole sentences go to the voice as they complete, so he starts talking before the answer is finished
	_speakSentences( final ) {

		const t = this.turn;
		if ( ! t ) return;
		const text = final ? t.final : tidyReply( t.text );
		const rest = text.slice( t.spoken );
		let cut = final ? rest.length : 0;
		if ( ! final ) {

			// a sentence is over once a space follows its mark ( so "3." of "3.5" waits )
			const re = /[.!?]["')\]]?\s/g;
			let m;
			while ( ( m = re.exec( rest ) ) ) cut = m.index + m[ 0 ].length;

		}

		const piece = rest.slice( 0, cut ).trim();
		t.spoken += cut;
		if ( piece ) this._say( piece );

	}

	_say( text ) {

		if ( ! this.voice || ( this.o.isMuted && this.o.isMuted() ) ) return; // Sound off: captions only
		this.voice.say( text );

	}

	_finish( text ) {

		const t = this.turn;
		if ( ! t ) return;
		clearTimeout( t.timer );
		t.final = text;
		this._show( text, true );
		this._speakSentences( true );
		this.turn = null;
		this.stats.answered ++;
		this.lastReply = text;
		this.history.push( { q: t.q, a: text } );
		if ( this.history.length > 6 ) this.history.shift();
		this._status();
		if ( this.onReply ) this.onReply( text );

	}

	_stopLLM() {

		if ( this.llm.worker ) this.llm.worker.postMessage( { type: 'stop' } );

	}

	// the host paused the view, a new question came, or the cockpit closed: stop the answer and the speech now
	interrupt() {

		this._pendingQ = null;
		const t = this.turn;
		if ( t ) {

			clearTimeout( t.timer );
			this._stopLLM();
			this.turn = null;
			const shown = tidyReply( t.text );
			if ( this.screen ) this.screen.chatLine( 'mars', shown ? shown + ' …' : '(interrupted)', false );

		}

		if ( this.listening ) { this.mic.cancel(); this.listening = false; }
		if ( this.voice && this.voice.stop ) this.voice.stop();
		this._status();

	}

	// ------------------------------------------------------------------ push-to-talk

	_makeSTT() {

		return this.o.makeSTT ? this.o.makeSTT() : new Worker( new URL( './stt.worker.js', import.meta.url ), { type: 'module' } );

	}

	_warmSTT() {

		const S = this.stt;
		if ( S.state !== 'idle' ) return;
		S.state = 'loading';
		try {

			S.worker = this._makeSTT();
			S.worker.onmessage = ( e ) => this._onSTT( e.data || {} );
			S.worker.onerror = ( e ) => { if ( e && e.preventDefault ) e.preventDefault(); this._sttFail( 'worker error' ); };
			S.worker.postMessage( { type: 'load' } );

		} catch ( err ) { this._sttFail( String( err && err.message || err ) ); }

	}

	_onSTT( m ) {

		const S = this.stt;
		if ( m.type === 'progress' ) { S.progress = m.loaded / Math.max( 1, m.total ); this._status(); }
		else if ( m.type === 'ready' ) { S.state = 'ready'; S.info = { bytes: m.bytes, ms: m.ms }; this._status(); }
		else if ( m.type === 'error' ) this._sttFail( m.message );
		else if ( m.type === 'text' ) {

			this.hearing = Math.max( 0, this.hearing - 1 );
			this.stats.heard ++;
			this.stats.sttMs = m.ms;
			this.lastHeard = m.text;
			if ( m.text && /[a-z0-9]/i.test( m.text ) ) this.send( m.text );
			else { this.box.status( 'I did not catch that.' ); this._status(); }

		} else if ( m.type === 'failed' ) { this.hearing = Math.max( 0, this.hearing - 1 ); this._status(); }

	}

	_sttFail( message ) {

		const S = this.stt;
		if ( S.state === 'failed' ) return;
		S.state = 'failed';
		try { if ( S.worker ) S.worker.terminate(); } catch { /* gone */ }
		S.worker = null;
		this.hearing = 0;
		console.info( 'TARS hearing unavailable, typing only: ' + message );
		this.box.setMic( 'none' );
		this._status();

	}

	async ptt( down ) {

		if ( down ) {

			if ( this.listening || ! this.allowed ) return;
			if ( this.stt.state === 'failed' || ! ( Mic.supported() || this.o.makeMic ) ) { this.open(); this.box.status( 'No microphone here: type instead.' ); return; }
			if ( ! this.box.isOpen ) this.open();
			this.listening = true;
			if ( this.voice && this.voice.stop ) this.voice.stop(); // he stops talking when you do
			this._warmSTT();
			this.warm(); // the answer's model warms while you speak
			this.box.setMic( 'rec' );
			this._status();
			try { await this.mic.start(); } catch ( err ) {

				this.listening = false;
				this.box.setMic( '' );
				this.box.status( err && err.name === 'NotAllowedError' ? 'Microphone blocked: type instead.' : 'No microphone: type instead.' );
				return;

			}

			return;

		}

		if ( ! this.listening ) return;
		this.listening = false;
		this.box.setMic( '' );
		let pcm = null;
		try { pcm = await this.mic.stop(); } catch { pcm = null; }
		if ( ! pcm ) { this._status(); return; }
		if ( this.stt.state === 'failed' || ! this.stt.worker ) { this._status(); return; }
		this.hearing ++;
		this.stt.worker.postMessage( { type: 'hear', id: this.nextId ++, pcm }, [ pcm.buffer ] );
		this._status();

	}

	// ------------------------------------------------------------------ status line ( his screen and the box )

	_status( force ) {

		const L = this.llm, S = this.stt;
		let s = '';
		if ( this.listening ) s = S.state === 'loading' ? `listening ( ears warming up: ${ pct( S.progress, 1 ) }% )` : 'listening';
		else if ( this.hearing ) s = S.state === 'loading' ? `ears warming up: ${ pct( S.progress, 1 ) }%` : 'hearing you';
		else if ( L.state === 'loading' ) s = `warming up: ${ pct( L.progress, 1 ) }%`;
		else if ( force === 'thinking' || ( this.turn && L.state === 'ready' ) ) s = 'thinking';
		else if ( L.state === 'failed' ) s = 'text replies only';
		else if ( L.state === 'ready' ) s = 'ready';
		this.statusText = s;
		this.box.status( s );
		if ( this.screen ) this.screen.setStatus( s );

	}

	dispose() {

		this.interrupt();
		for ( const w of [ this.llm.worker, this.stt.worker ] ) { try { if ( w ) w.terminate(); } catch { /* gone */ } }
		this.llm.worker = this.stt.worker = null;
		this.box.dispose();

	}

}
