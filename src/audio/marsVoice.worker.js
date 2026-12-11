// TARS' live voice, off the main thread: Kokoro-82M ( q8, wasm so it never competes with the renderer's GPU device ) with the
// am_onyx voice the pre-recorded lines were rendered with ( public/voice/tars ). Only lines that are not pre-recorded come here.
// The model is fetched from the Hugging Face hub on first use; the voice's style vectors are served with the app
// ( public/voice/kokoro/voices/am_onyx.bin ), with the hub's copy as the fallback.
// Messages in: { type: 'load', base }, { type: 'speak', id, text }. Out: progress, ready, error, audio ( Float32Array PCM ), failed.
import { KokoroTTS } from 'kokoro-js';
import { phonemize } from 'phonemizer';
import { Tensor, env } from '@huggingface/transformers';
import { toPhonemes, TARS_VOICE } from './tarsPhonemes.js';

env.backends.onnx.wasm.numThreads = 2; // never take the whole CPU
const REPO = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let tts = null, loading = null, style = null, busy = Promise.resolve();

async function voiceBin( base ) {

	for ( const url of [ base + 'kokoro/voices/' + TARS_VOICE.voice + '.bin', `https://huggingface.co/${ REPO }/resolve/main/voices/${ TARS_VOICE.voice }.bin` ] ) {

		try {

			const res = await fetch( url );
			if ( res.ok ) return new Float32Array( await res.arrayBuffer() );

		} catch { /* the next source */ }

	}

	throw new Error( 'voice ' + TARS_VOICE.voice + ' unavailable' );

}

function load( base ) {

	if ( ! loading ) {

		loading = ( async () => {

			const [ model, bin ] = await Promise.all( [
				KokoroTTS.from_pretrained( REPO, {
					dtype: 'q8', device: 'wasm',
					progress_callback: ( p ) => { if ( p && p.status === 'progress' ) postMessage( { type: 'progress', file: p.file, loaded: p.loaded, total: p.total } ); }
				} ),
				voiceBin( base )
			] );
			tts = model;
			style = bin;
			postMessage( { type: 'ready' } );

		} )().catch( ( e ) => { loading = null; postMessage( { type: 'error', message: String( e && e.message || e ) } ); } );

	}

	return loading;

}

async function synth( text ) {

	const ph = await toPhonemes( text, phonemize );
	const { input_ids } = tts.tokenizer( ph, { truncation: true } );
	const off = 256 * Math.min( Math.max( input_ids.dims.at( - 1 ) - 2, 0 ), 509 );
	const out = await tts.model( { input_ids, style: new Tensor( 'float32', style.slice( off, off + 256 ), [ 1, 256 ] ), speed: new Tensor( 'float32', [ TARS_VOICE.speed ], [ 1 ] ) } );
	return out.waveform.data;

}

// level the line to roughly the pre-recorded clips ( about minus eighteen LUFS ): an RMS target, peak limited
function level( pcm ) {

	let s = 0, peak = 0;
	for ( let i = 0; i < pcm.length; i ++ ) { s += pcm[ i ] * pcm[ i ]; peak = Math.max( peak, Math.abs( pcm[ i ] ) ); }
	const rms = Math.sqrt( s / Math.max( 1, pcm.length ) );
	if ( ! ( rms > 0 ) ) return;
	const g = Math.min( 0.07 / rms, 0.89 / peak );
	for ( let i = 0; i < pcm.length; i ++ ) pcm[ i ] *= g;

}

onmessage = ( e ) => {

	const m = e.data || {};
	if ( m.type === 'load' ) { load( m.base || '' ); return; }
	if ( m.type !== 'speak' ) return;
	busy = busy.then( async () => {

		try {

			await loading;
			if ( ! tts || ! style ) throw new Error( 'no model' );
			const pcm = Float32Array.from( await synth( m.text ) );
			level( pcm );
			postMessage( { type: 'audio', id: m.id, pcm, sampleRate: 24000 }, [ pcm.buffer ] );

		} catch ( err ) {

			postMessage( { type: 'failed', id: m.id, message: String( err && err.message || err ) } );

		}

	} );

};
