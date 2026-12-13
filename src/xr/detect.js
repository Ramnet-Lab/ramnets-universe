// Is a VR headset there, and can this browser draw to it with WebGPU ( the WebXR/WebGPU binding )? Asked once at startup by
// main.js and the GPU setup ( only where the binding exists: elsewhere the adapter is requested at once, as before ) and by app.xr
// after startup and on the 'devicechange' event.
let _first = null;

export function xrDetect( fresh = false ) {

	if ( _first && ! fresh ) return _first;
	const p = ( async () => {

		const binding = typeof window !== 'undefined' && typeof window.XRGPUBinding === 'function';
		const xr = typeof navigator !== 'undefined' ? navigator.xr : null;
		if ( ! xr || typeof xr.isSessionSupported !== 'function' ) return { headset: false, binding };
		// without the binding the headset is still reported ( the host greys its option out with a hint ), so it is asked either way
		let headset = false;
		try { headset = !! await xr.isSessionSupported( 'immersive-vr' ); } catch { headset = false; }
		return { headset, binding };

	} )();
	if ( ! fresh || ! _first ) _first = p;
	return p;

}

// the adapter needs xrCompatible only when the session could start: a headset and the binding. Without the binding nothing is
// awaited, so startup is unchanged
export async function xrAdapterOptions() {

	if ( typeof window === 'undefined' || typeof window.XRGPUBinding !== 'function' ) return {};
	const s = await xrDetect();
	return s.headset && s.binding ? { xrCompatible: true } : {};

}
