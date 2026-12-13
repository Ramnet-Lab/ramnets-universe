// Boot: WebGPU present and ?nogpu=1 absent -> the App ( imported only then ); otherwise the static project list.
import { xrAdapterOptions, xrAdapterRefused } from './xr/detect.js';

const root = document.getElementById( 'app' );

async function fallback() {

	// embedded ( ?embed=1 ): the host page shows its own 2D view instead of this list
	if ( new URLSearchParams( location.search ).get( 'embed' ) === '1' && window.parent !== window ) window.parent.postMessage( { type: 'ramnet:nogpu' }, location.origin );

	const [ { renderFallback }, { loadHome } ] = await Promise.all( [ import( './ui/Fallback.js' ), import( './data/home.js' ) ] );
	let home;

	try {

		home = await loadHome();

	} catch {

		home = await ( await fetch( './data/home.json' ) ).json();

	}

	root.replaceChildren();
	renderFallback( root, home );

}

async function boot() {

	const nogpu = new URLSearchParams( location.search ).get( 'nogpu' ) === '1';
	let adapter = null;

	if ( ! nogpu && navigator.gpu ) {

		try {

			// a VR headset with the WebXR/WebGPU binding: the adapter must be XR compatible ( src/xr ); otherwise as before. A headset is
			// no promise of an XR compatible adapter: without one, an ordinary adapter, and no VR on this device
			const opts = await xrAdapterOptions();
			adapter = await navigator.gpu.requestAdapter( opts );
			if ( ! adapter && opts.xrCompatible ) { xrAdapterRefused(); adapter = await navigator.gpu.requestAdapter(); }

		} catch {

			adapter = null;

		}

	}

	if ( ! adapter ) return fallback();

	try {

		const { App } = await import( './App.js' );
		await new App( root ).init();

	} catch ( e ) {

		console.error( e );
		await fallback();

	}

}

boot();
