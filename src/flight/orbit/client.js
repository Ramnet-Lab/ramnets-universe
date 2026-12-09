// The main thread's side of the orbit worker: run( type, args ) -> Promise of the job's result. Jobs run one at a time in the order
// asked. Without Worker support ( or with { worker: false }, the tests ) each job runs on the main thread in a task of its own.

import { runJob } from './jobs.js';
import { shipParams } from '../../physics/kerrCPU.js';

export class OrbitClient {

	constructor( { worker = true } = {} ) {

		this._id = 0;
		this._wait = new Map();
		this.worker = null;
		if ( worker && typeof Worker !== 'undefined' ) {

			try {

				this.worker = new Worker( new URL( './orbit.worker.js', import.meta.url ), { type: 'module' } );
				this.worker.onmessage = ( e ) => this._done( e.data );
				this.worker.onerror = () => { this.worker = null; for ( const [ id ] of this._wait ) this._done( { id, error: 'orbit worker failed' } ); };

			} catch { this.worker = null; }

		}

	}

	get busy() {

		return this._wait.size > 0;

	}

	run( type, args ) {

		const id = ++ this._id;
		args = { ...args, rSurface: shipParams.rSurface || 0 }; // the worker's copy of the star's radius ( jobs.js )
		return new Promise( ( resolve, reject ) => {

			this._wait.set( id, { resolve, reject } );
			if ( this.worker ) this.worker.postMessage( { id, type, args } );
			else setTimeout( () => {

				try { this._done( { id, result: runJob( type, args ) } ); } catch ( err ) { this._done( { id, error: String( err && err.message || err ) } ); }

			}, 0 );

		} );

	}

	_done( { id, result, error } ) {

		const w = this._wait.get( id );
		if ( ! w ) return;
		this._wait.delete( id );
		if ( error ) w.reject( new Error( error ) ); else w.resolve( result );

	}

	dispose() {

		if ( this.worker ) this.worker.terminate();
		this.worker = null;

	}

}
