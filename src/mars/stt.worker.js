// Push-to-talk speech to text: Whisper, in the browser ( Firefox has no SpeechRecognition ). Loaded on the first push-to-talk only.
// Messages in:  { type: 'load' }, { type: 'hear', id, pcm ( Float32Array, 16 kHz mono ) }
// Messages out: { type: 'progress', loaded, total }, { type: 'ready', bytes, ms }, { type: 'text', id, text, ms },
//               { type: 'error', message }, { type: 'failed', id, message }
import { pipeline, env } from '@huggingface/transformers';
import { STT } from './models.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 2;

let asr = null, loading = null;
let busy = Promise.resolve();

function load() {

	if ( loading ) return loading;
	loading = ( async () => {

		const t0 = performance.now();
		const files = new Map();
		asr = await pipeline( 'automatic-speech-recognition', STT.id, {
			dtype: STT.dtype, device: 'wasm', // short clips: wasm is quick enough and leaves the GPU to the renderer
			progress_callback: ( p ) => {

				if ( ! p || p.status !== 'progress' || ! p.total ) return;
				files.set( p.file, [ p.loaded, p.total ] );
				let loaded = 0, total = 0;
				for ( const [ l, t ] of files.values() ) { loaded += l; total += t; }
				postMessage( { type: 'progress', loaded, total: Math.max( total, STT.bytes ) } );

			},
		} );
		let bytes = 0;
		for ( const [ , t ] of files.values() ) bytes += t;
		postMessage( { type: 'ready', bytes, ms: Math.round( performance.now() - t0 ) } );

	} )().catch( ( e ) => { loading = null; postMessage( { type: 'error', message: String( e && e.message || e ) } ); } );
	return loading;

}

onmessage = ( e ) => {

	const m = e.data || {};
	if ( m.type === 'load' ) { load(); return; }
	if ( m.type !== 'hear' ) return;
	busy = busy.then( async () => {

		try {

			await load();
			if ( ! asr ) throw new Error( 'no model' );
			const t0 = performance.now();
			const out = await asr( m.pcm );
			const text = String( ( out && out.text ) || '' ).replace( /\[[^\]]*\]|\([^)]*\)/g, ' ' ).replace( /\s+/g, ' ' ).trim();
			postMessage( { type: 'text', id: m.id, text, ms: Math.round( performance.now() - t0 ) } );

		} catch ( err ) {

			postMessage( { type: 'failed', id: m.id, message: String( err && err.message || err ) } );

		}

	} );

};
