// Mars' language model, off the main thread. Fetched from the Hugging Face hub on the first Talk, then cached by the browser.
// Messages in:  { type: 'load', variant? }, { type: 'ask', id, messages, maxTokens }, { type: 'stop' }
// Messages out: { type: 'progress', loaded, total }, { type: 'ready', device, dtype, model, bytes, ms },
//               { type: 'token', id, text }, { type: 'done', id, text, tokens, ms }, { type: 'error', message }, { type: 'failed', id, message }
import { AutoTokenizer, AutoModelForCausalLM, TextStreamer, InterruptableStoppingCriteria, env } from '@huggingface/transformers';
import { pickModel } from './models.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 2; // never the whole CPU ( and one, where the page is not cross-origin isolated )

let tokenizer = null, model = null, loading = null, info = null;

async function hasGPU() {

	try { return !! ( typeof navigator !== 'undefined' && navigator.gpu && await navigator.gpu.requestAdapter() ); } catch { return false; }

}

const stopper = new InterruptableStoppingCriteria();
let busy = Promise.resolve();

function load( want ) {

	if ( loading ) return loading;
	loading = ( async () => {

		const t0 = performance.now();
		const pick = pickModel( want );
		const files = new Map(); // file: [ loaded, total ]
		const progress_callback = ( p ) => {

			if ( ! p || p.status !== 'progress' || ! p.total ) return;
			files.set( p.file, [ p.loaded, p.total ] );
			let loaded = 0, total = 0;
			for ( const [ l, t ] of files.values() ) { loaded += l; total += t; }
			postMessage( { type: 'progress', loaded, total: Math.max( total, pick.bytes ) } );

		};

		tokenizer = await AutoTokenizer.from_pretrained( pick.id, { progress_callback } );
		// WebGPU where there is an adapter, else ( or if its session cannot be made ) the CPU, from the same cached files
		let device = pick.device === 'auto' ? ( await hasGPU() ? 'webgpu' : 'wasm' ) : pick.device;
		try { model = await AutoModelForCausalLM.from_pretrained( pick.id, { dtype: pick.dtype, device, progress_callback } ); } catch ( err ) {

			if ( device !== 'webgpu' || pick.device !== 'auto' ) throw err;
			device = 'wasm';
			model = await AutoModelForCausalLM.from_pretrained( pick.id, { dtype: pick.dtype, device, progress_callback } );

		}

		let bytes = 0;
		for ( const [ , t ] of files.values() ) bytes += t;
		info = { device, dtype: pick.dtype, model: pick.id, bytes, ms: Math.round( performance.now() - t0 ) };
		postMessage( { type: 'ready', ...info } );

	} )().catch( ( e ) => { loading = null; postMessage( { type: 'error', message: String( e && e.message || e ) } ); } );
	return loading;

}

async function ask( m ) {

	await load();
	if ( ! model ) throw new Error( 'no model' );
	stopper.reset();
	const t0 = performance.now();
	let text = '', tokens = 0;
	const inputs = tokenizer.apply_chat_template( m.messages, { add_generation_prompt: true, return_dict: true } );
	const streamer = new TextStreamer( tokenizer, {
		skip_prompt: true, skip_special_tokens: true,
		callback_function: ( t ) => { text += t; postMessage( { type: 'token', id: m.id, text: t } ); },
		token_callback_function: () => { tokens ++; },
	} );
	await model.generate( { ...inputs, max_new_tokens: m.maxTokens || 72, do_sample: false, repetition_penalty: 1.1, streamer, stopping_criteria: stopper } );
	postMessage( { type: 'done', id: m.id, text, tokens, ms: Math.round( performance.now() - t0 ), stopped: stopper.interrupted } );

}

onmessage = ( e ) => {

	const m = e.data || {};
	if ( m.type === 'load' ) { load( m.variant ); return; }
	if ( m.type === 'stop' ) { stopper.interrupt(); return; }
	if ( m.type !== 'ask' ) return;
	busy = busy.then( () => ask( m ).catch( ( err ) => postMessage( { type: 'failed', id: m.id, message: String( err && err.message || err ) } ) ) );

};
