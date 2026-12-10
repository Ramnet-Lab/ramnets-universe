import { readBuffer } from '../../engine/gpu/Readback.js';

// One auto exposure readback for every holo station: the post's exposure ( a GPU value ) read a few times a second, only while some
// station asks ( a station near the operator calls adapt( app, dt ) from its frame; several calls in one frame cost one readback ).
// gain(): the scale for a hologram's base gain so its exposed brightness holds at what it shows under an exposure of AE_REF, never
// brighter than its base.

export const AE_REF = 2.0;
const S = { exposure: 1, gain: 1, t: 0, busy: false, frame: - 1 };

export function adapt( app, dt ) {

	const post = app && app.post, f = app && app.cockpit && typeof app.cockpit.time === 'number' ? app.cockpit.time : null;
	if ( f !== null && f === S.frame ) return S.gain; // already stepped this frame ( the cockpit's clock moves once a frame )
	S.frame = f;
	if ( post && post.exposure ) {

		S.t -= dt;
		if ( S.t <= 0 && ! S.busy ) {

			S.t = 0.25; S.busy = true;
			readBuffer( post.exposure, 4 ).then( ( b ) => { const e = new Float32Array( b )[ 0 ]; if ( e > 0 && isFinite( e ) ) S.exposure = e; } ).catch( () => {} ).finally( () => { S.busy = false; } );

		}

	}
	const want = Math.min( 1, AE_REF / Math.max( 1e-3, S.exposure ) );
	S.gain += ( want - S.gain ) * Math.min( 1, dt * 4 );
	return S.gain;

}

export const gain = () => S.gain;
export const exposure = () => S.exposure;
