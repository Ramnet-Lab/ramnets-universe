// Refreshes the bundled fallback for ghzgod's rack in the engineering bay.
//
//   node tools/ghz-rack-snapshot.mjs [ saved-page.html ]
//
// Reads https://ghzgod.github.io/ ( or a saved copy ) with the same parser the app uses ( src/cockpit/GhzRackData.js, which
// never runs his script ), adds his status.json, copies his small images ( thumbnails, avatar, plugin icons ) into
// public/ghz/, and writes src/data/ghzRack.json. The app shows this snapshot only when the live page cannot be read.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGhzPage, GHZ_URL } from '../src/cockpit/GhzRackData.js';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const MAX_IMAGE = 64 * 1024; // bytes: larger images are left out of the fallback ( the units draw a plain screen instead )

const html = process.argv[ 2 ] ? await readFile( process.argv[ 2 ], 'utf8' ) : await ( await fetch( GHZ_URL ) ).text();
const data = parseGhzPage( html, GHZ_URL );
try {

	const s = await ( await fetch( GHZ_URL + 'status.json' ) ).json();
	if ( s && s.status ) { data.status = s.status; data.checkedAt = s.t; }

} catch { console.warn( 'status.json unavailable: units start unchecked' ); }

await mkdir( join( root, 'public/ghz' ), { recursive: true } );
let bytes = 0;
async function local( url ) {

	if ( ! url || ! url.startsWith( GHZ_URL ) ) return null;
	try {

		const r = await fetch( url );
		const b = Buffer.from( await r.arrayBuffer() );
		if ( ! r.ok || b.length > MAX_IMAGE ) return null;
		const name = basename( new URL( url ).pathname );
		await writeFile( join( root, 'public/ghz', name ), b );
		bytes += b.length;
		return 'ghz/' + name;

	} catch { return null; }

}
data.profile.avatarLocal = await local( data.profile.avatar );
for ( const s of data.servers ) s.thumbLocal = await local( s.thumb );
for ( const p of data.plugins ) p.iconLocal = await local( p.icon );
for ( const u of data.upstream ) u.thumbLocal = await local( u.thumb );

data.source = 'snapshot';
await writeFile( join( root, 'src/data/ghzRack.json' ), JSON.stringify( data, null, '\t' ) + '\n' );
console.log( `ghzRack.json: ${ data.servers.length } servers, ${ data.plugins.length } plugins, ${ data.upstream.length } contributions; ${ ( bytes / 1024 ).toFixed( 0 ) } KB of images in public/ghz` );
