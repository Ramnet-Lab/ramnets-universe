// The orbit game's jobs, by name: run in the orbit worker ( orbit.worker.js ) or, without one, on the main thread. Each takes plain data
// ( states, body descriptors, the spin ) and returns plain data, so it crosses postMessage as is.

import * as K from '../../physics/kerrCPU.js';
import { predict } from './predict.js';
import { solveTransfer, correction } from './transfer.js';

export function runJob( type, args ) {

	// the worker has its own copy of the Kerr parameters: follow the app's spin
	if ( args.spin != null && args.spin !== K.cpuParams.spin ) K.setSpinCPU( args.spin );
	// ... and its star: a path ends at the star's surface ( 0 for a hole )
	if ( args.rSurface != null ) K.cpuParams.rSurface = K.shipParams.rSurface = args.rSurface;
	if ( type === 'predict' ) return predict( args );
	if ( type === 'transfer' ) return solveTransfer( args );
	if ( type === 'correct' ) return correction( args );
	throw new Error( `unknown orbit job ${ type }` );

}
