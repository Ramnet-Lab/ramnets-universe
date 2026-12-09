// The orbit worker: predictions and transfer searches off the main thread ( jobs.js ).
import { runJob } from './jobs.js';

self.onmessage = ( e ) => {

	const { id, type, args } = e.data;
	try {

		self.postMessage( { id, result: runJob( type, args ) } );

	} catch ( err ) {

		self.postMessage( { id, error: String( err && err.message || err ) } );

	}

};
