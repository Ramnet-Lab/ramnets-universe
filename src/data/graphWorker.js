// Fetches and parses a whole galaxy graph.json off the main thread. The accounts go back as objects ( the chart and the
// search need every one ); each repo goes back as its own JSON text, parsed on the main thread only when it is read
// ( LazyRepos in galaxy.js ). Cloning 62k repo objects back would block the main thread about as long as parsing them there.
self.onmessage = async ( e ) => {

	const { id, url, cache } = e.data;
	const t0 = performance.now();

	try {

		const res = await fetch( url, { cache: cache || 'default' } );
		if ( ! res.ok ) throw new Error( 'HTTP ' + res.status + ' for ' + url );
		const json = await res.json();
		const t1 = performance.now();
		const repos = new Map();
		for ( const full in json.repos || {} ) repos.set( full, JSON.stringify( json.repos[ full ] ) );
		const entry = performance.getEntriesByName( res.url || url ).pop();
		self.postMessage( {
			id,
			ok: true,
			root: json.root,
			built: json.built,
			accounts: json.accounts || {},
			repos,
			count: Object.keys( json.accounts || {} ).length,
			timing: { fetchParseMs: t1 - t0, prepMs: performance.now() - t1, bytes: entry ? entry.encodedBodySize : null, cached: entry ? entry.transferSize === 0 : null }
		} );
		performance.clearResourceTimings();

	} catch ( err ) {

		self.postMessage( { id, ok: false, error: String( err && err.message || err ) } );

	}

};
