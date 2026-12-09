// Push-to-talk recording: the microphone opens on press ( the browser asks for permission the first time only ) and closes on
// release. MediaRecorder works in every browser; the clip is decoded and resampled to the 16 kHz mono Whisper wants.
export const MIN_S = 0.35; // a shorter press is a tap, not speech
export const MAX_S = 20;

export class Mic {

	constructor() {

		this.stream = null;
		this.rec = null;
		this.chunks = [];
		this.t0 = 0;
		this.state = 'idle'; // idle, asking, recording
		this._stopTimer = 0;

	}

	static supported() {

		return typeof navigator !== 'undefined' && !! ( navigator.mediaDevices && navigator.mediaDevices.getUserMedia ) && typeof MediaRecorder !== 'undefined';

	}

	async start() {

		if ( this.state !== 'idle' ) return false;
		this.state = 'asking';
		try {

			this.stream = await navigator.mediaDevices.getUserMedia( { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } } );

		} catch ( err ) {

			this.state = 'idle';
			throw err;

		}

		if ( this.state !== 'asking' ) { this._release(); return false; } // released while the permission prompt was up
		this.chunks = [];
		this.rec = new MediaRecorder( this.stream );
		this.rec.ondataavailable = ( e ) => { if ( e.data && e.data.size ) this.chunks.push( e.data ); };
		this.rec.start();
		this.t0 = performance.now();
		this.state = 'recording';
		this._stopTimer = setTimeout( () => { if ( this.onMax ) this.onMax(); }, MAX_S * 1000 );
		return true;

	}

	// the clip as 16 kHz mono samples, or null for a press too short to be speech
	async stop() {

		clearTimeout( this._stopTimer );
		if ( this.state === 'asking' ) { this.state = 'idle'; return null; }
		if ( this.state !== 'recording' ) return null;
		const rec = this.rec, secs = ( performance.now() - this.t0 ) / 1000;
		const ended = new Promise( ( r ) => { rec.onstop = r; } );
		rec.stop();
		await ended;
		this._release();
		this.state = 'idle';
		if ( secs < MIN_S || ! this.chunks.length ) return null;
		const blob = new Blob( this.chunks, { type: rec.mimeType || 'audio/webm' } );
		return toMono16k( await blob.arrayBuffer() );

	}

	cancel() {

		clearTimeout( this._stopTimer );
		if ( this.rec && this.rec.state !== 'inactive' ) { try { this.rec.stop(); } catch { /* stopped */ } }
		this._release();
		this.state = 'idle';

	}

	_release() {

		if ( this.stream ) for ( const t of this.stream.getTracks() ) t.stop();
		this.stream = null;

	}

}

export async function toMono16k( buf ) {

	const AC = window.AudioContext || window.webkitAudioContext;
	const ctx = new AC();
	let audio;
	try { audio = await ctx.decodeAudioData( buf ); } finally { ctx.close().catch( () => {} ); }
	const len = Math.max( 1, Math.ceil( audio.duration * 16000 ) );
	const off = new OfflineAudioContext( 1, len, 16000 );
	const src = off.createBufferSource();
	src.buffer = audio;
	src.connect( off.destination );
	src.start();
	const out = await off.startRendering();
	return out.getChannelData( 0 ).slice();

}
