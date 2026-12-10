// The Quantum Link's Opus decoder for browsers without WebCodecs' AudioDecoder ( Safari before 26 ): opus-decoder ( libopus built to
// WebAssembly, run in a web worker ) behind the small part of AudioDecoder's shape that LinkAudio uses. The library is only imported
// ( a separate chunk, fetched on demand ) by loadOpusFallback(), which LinkAudio calls when AudioDecoder is missing and sound is on.
//
//   const AD = await loadOpusFallback()   a class like AudioDecoder: new AD( { output, error } ), configure(), decode( chunk ), close()
//   output( data ) gets { numberOfFrames, sampleRate, copyTo( f32 ), close() }, in the order the packets were decoded

export async function loadOpusFallback() {

	const { OpusDecoderWebWorker, OpusDecoder } = await import( 'opus-decoder' );
	const Impl = typeof Worker === 'function' ? OpusDecoderWebWorker : OpusDecoder;

	return class OpusFallbackDecoder {

		constructor( { output, error } ) {

			this.output = output; this.error = error;
			this.dec = null; this.chain = Promise.resolve(); this.closed = false;

		}

		configure( { sampleRate = 48000, numberOfChannels = 1 } = {} ) {

			this.dec = new Impl( { sampleRate, channels: numberOfChannels } );
			this.chain = this.dec.ready;

		}

		// one chunk ( an EncodedAudioChunk-like { data } ): decoded after the ones before it
		decode( chunk ) {

			const dec = this.dec, data = new Uint8Array( chunk.data );
			if ( ! dec ) return;
			this.chain = this.chain.then( () => this.closed ? null : dec.decodeFrame( data ) ).then( ( r ) => {

				if ( ! r || this.closed || ! r.samplesDecoded ) return;
				const pcm = r.channelData[ 0 ];
				this.output( { numberOfFrames: r.samplesDecoded, sampleRate: r.sampleRate, copyTo: ( f ) => f.set( pcm.subarray( 0, f.length ) ), close() {} } );

			} ).catch( ( e ) => { if ( ! this.closed && this.error ) this.error( e ); } );

		}

		close() {

			this.closed = true;
			const dec = this.dec;
			this.dec = null;
			if ( dec ) this.chain.finally( () => { try { const f = dec.free(); if ( f && f.catch ) f.catch( () => {} ); } catch { /* freed */ } } );

		}

	};

}
