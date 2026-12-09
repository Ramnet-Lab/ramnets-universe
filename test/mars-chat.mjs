// Talking with Mars in the real app, headless Chrome.
//   node test/mars-chat.mjs          fast: embedded visit and cockpit entry fetch no model; the TALK button and M open the box; keys
//                                    typed there move neither the ship nor the walker; offline: a canned reply; ramnet:pause stops a turn
//   MARS_REAL=1 node test/mars-chat.mjs   adds the slow phase: the real models ( ~490 MB LLM + ~80 MB Whisper, cached in MARS_PROFILE,
//                                    default /tmp/mars_profile ): a typed question and a spoken one ( a fake mic plays a `say` clip ),
//                                    answers checked against the live facts, frame rate while he thinks, screenshots
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

const root = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.MARS_PORT || 5412 );
const PROFILE = process.env.MARS_PROFILE || '/tmp/mars_profile';
const SHOTS = process.env.MARS_SHOTS || resolve( root, 'test/.shots/mars-chat' );
const REAL = !! process.env.MARS_REAL;
const server = await createServer( { root, logLevel: 'error', server: { host: '127.0.0.1', port: PORT, strictPort: true, hmr: false } } );
await server.listen();
const ARGS = [ '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required' ];
let failed = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }: ${ detail }` ); if ( ! pass ) failed ++; };
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const HF = /huggingface\.co|hf\.co|cdn-lfs/;
const MODEL_WORKER = /llm\.worker|stt\.worker|marsVoice/;

function watch( page, log ) {

	page.on( 'request', ( r ) => { if ( HF.test( r.url() ) ) log.hf.push( r.url() ); } );
	page.on( 'worker', ( w ) => log.workers.push( w.url() ) );
	page.on( 'pageerror', ( e ) => log.errors.push( e.message ) );

}

// frames per second over ms, from the engine's own frame counter
async function fps( frame, ms ) {

	const a = await frame.evaluate( () => [ __app.engine.frame, performance.now() ] );
	await wait( ms );
	const b = await frame.evaluate( () => [ __app.engine.frame, performance.now() ] );
	return ( b[ 0 ] - a[ 0 ] ) / ( ( b[ 1 ] - a[ 1 ] ) / 1000 );

}

try {

	if ( ! process.env.MARS_ONLY_REAL ) {

	const browser = await chromium.launch( { channel: 'chrome', headless: true, args: ARGS } );

	// ---------------------------------------------------------------- embedded: no download until a question
	console.log( '\n== embedded cockpit: nothing loads before the first question' );
	const cE = await browser.newContext( { viewport: { width: 1280, height: 800 } } );
	const pE = await cE.newPage();
	const logE = { hf: [], workers: [], errors: [] };
	watch( pE, logE );
	await pE.goto( `http://127.0.0.1:${ PORT }/README.md` );
	await pE.evaluate( () => { document.body.style.margin = '0'; document.body.innerHTML = '<iframe id="f" allow="autoplay" style="width:1200px;height:760px;border:0" src="/?embed=1&mode=cockpit"></iframe>'; } );
	const fr = () => pE.frames().find( ( f ) => /embed=1/.test( f.url() ) );
	await pE.waitForFunction( () => { const w = document.getElementById( 'f' ).contentWindow; return w.__app && w.__app.revealed && w.__app.engine.frame > 30; }, null, { timeout: 120000 } );
	const opening = await fr().evaluate( () => ( { prologue: !! __app._prologue, chat: !! __app.marsChat, open: __app.marsChat && __app.marsChat.open() } ) );
	check( 'embed: Talk is disabled during the opening', opening.chat && opening.open === false, JSON.stringify( opening ) );
	await pE.evaluate( () => document.getElementById( 'f' ).contentWindow.postMessage( { type: 'ramnet:resume' }, location.origin ) );
	await wait( 1500 );
	await fr().evaluate( () => __app.skipPrologue() );
	await fr().waitForFunction( () => ! __app._prologue, null, { timeout: 30000 } );
	await wait( 6000 );
	const e1 = await fr().evaluate( () => ( { mode: __app.mode, llm: __app.marsChat.llm.state, stt: __app.marsChat.stt.state, voice: __app.marsVoice.state } ) );
	check( 'embed: visit, cockpit entry and host resume fetch no model and start no model worker', e1.mode === 'cockpit' && e1.llm === 'idle' && e1.stt === 'idle' && e1.voice === 'idle' && logE.hf.length === 0 && ! logE.workers.some( ( u ) => MODEL_WORKER.test( u ) ), JSON.stringify( e1 ) + ', ' + logE.hf.length + ' requests' );

	// the TALK button on his screen ( the screen's own action ), then typing
	await fr().evaluate( () => __app._cockpitAction( { type: 'marsTalk' } ) );
	const opened = await fr().evaluate( () => ( { open: __app.marsChat.box.isOpen, focus: document.activeElement && document.activeElement.className, talking: __app.cockpit.screens.mars.talking } ) );
	check( 'TALK on his screen opens the focused text box', opened.open && opened.focus === 'mc-in' && opened.talking, JSON.stringify( opened ) );
	const t0 = await fr().evaluate( () => ( { thr: __app.ship.throttle, holo: __app.holoOn, walking: __app.cockpit.walking } ) );
	await pE.keyboard.down( 'w' ); await wait( 600 ); await pE.keyboard.up( 'w' );
	await pE.keyboard.type( 'flog toshtw' ); // F ( stand ), L ( labels ), O ( HUD ), G ( chart ), T ( transfer ), S, H, W
	const t1 = await fr().evaluate( () => ( { thr: __app.ship.throttle, holo: __app.holoOn, walking: __app.cockpit.walking, keys: [ ...__app.input.keys ], val: __app.marsChat.box.$in.value, mode: __app.ui.mode } ) );
	check( 'typing in the box: no thrust, no walk, no HUD / label / chart toggles', t1.thr === t0.thr && t1.holo === t0.holo && t1.walking === t0.walking && t1.keys.length === 0 && t1.val === 'wflog toshtw', JSON.stringify( t1 ) );
	check( 'typing in the box still fetches nothing', logE.hf.length === 0, logE.hf.length + ' requests' );
	await pE.keyboard.press( 'Escape' );
	const esc = await fr().evaluate( () => ( { open: __app.marsChat.box.isOpen, zoom: __app.cockpit.zoomName } ) );
	check( 'Esc closes the box', ! esc.open, JSON.stringify( esc ) );

	// walk mode: M ( a tap ) opens the box, W typed there does not walk
	await fr().evaluate( () => __app.setWalking( true ) );
	await wait( 300 );
	const feet0 = await fr().evaluate( () => ( { ...__app.cockpit.feet } ) );
	await pE.mouse.click( 600, 380 ); // focus the frame
	await fr().evaluate( () => __app.setWalking( true ) );
	await pE.keyboard.press( 'm' );
	await wait( 400 );
	const wOpen = await fr().evaluate( () => __app.marsChat.box.isOpen && document.activeElement === __app.marsChat.box.$in );
	await pE.keyboard.down( 'w' ); await wait( 800 ); await pE.keyboard.up( 'w' );
	const feet1 = await fr().evaluate( () => ( { ...__app.cockpit.feet } ) );
	check( 'walk mode: M opens the box, W typed there does not move the walker', wOpen && Math.hypot( feet1.x - feet0.x, feet1.z - feet0.z ) < 1e-6, `open ${ wOpen }, moved ${ Math.hypot( feet1.x - feet0.x, feet1.z - feet0.z ).toFixed( 4 ) }` );
	await pE.keyboard.press( 'Escape' );
	await fr().evaluate( () => __app.setWalking( false ) );
	check( 'embed: no page exceptions', logE.errors.length === 0, logE.errors.join( ' | ' ) || 'none' );
	await cE.close();

	// ---------------------------------------------------------------- offline: a polite canned reply, Sound off, pause
	console.log( '\n== model host blocked: canned replies, actions still work' );
	const c3 = await browser.newContext( { viewport: { width: 1280, height: 800 } } );
	await c3.route( HF, ( r ) => r.abort() );
	const p3 = await c3.newPage();
	const log3 = { hf: [], workers: [], errors: [] };
	watch( p3, log3 );
	await p3.goto( `http://127.0.0.1:${ PORT }/?mode=cockpit` );
	await p3.waitForFunction( () => window.__app && window.__app.revealed && window.__app.marsChat && window.__app.engine.frame > 30, null, { timeout: 120000 } );
	await p3.evaluate( () => { if ( __app._prologue ) __app.skipPrologue(); __app.audio.setMuted( true ); } );
	await p3.waitForFunction( () => ! __app._prologue, null, { timeout: 30000 } );
	await p3.evaluate( () => { __app.marsChat.open(); __app.marsVoice.stop(); window.__said = 0; const s = __app.marsVoice.say.bind( __app.marsVoice ); __app.marsVoice.say = ( t ) => { window.__said ++; return s( t ); }; } );
	await p3.keyboard.type( 'Any advice for a new pilot?' );
	await p3.keyboard.press( 'Enter' );
	await p3.waitForFunction( () => __app.marsChat.llm.state === 'failed' && __app.marsChat.stats.answered >= 1, null, { timeout: 60000 } );
	const off = await p3.evaluate( () => ( { last: __app.cockpit.screens.mars.chat.at( - 1 ).text, cap: __app.marsChat.box.$mars.textContent, st: __app.marsChat.statusText, said: window.__said } ) );
	check( 'offline: a canned reply on his screen and in the captions, "text replies only"', /did not load/.test( off.last ) && /^Mars: My conversation/.test( off.cap ) && off.st === 'text replies only', JSON.stringify( off ) );
	check( 'Sound off: nothing goes to the voice', off.said === 0, off.said + ' lines' );
	await p3.keyboard.type( 'turn the hud off' );
	await p3.keyboard.press( 'Enter' );
	await wait( 300 );
	const hud = await p3.evaluate( () => ( { holo: __app.holoOn, last: __app.cockpit.screens.mars.chat.at( - 1 ).text } ) );
	check( 'offline: "turn the hud off" still works and is confirmed', hud.holo === false && hud.last === 'Holo HUD off. Cleaner glass.', JSON.stringify( hud ) );
	await p3.evaluate( () => __app.setHolo( true ) );
	// a turn in flight when the view pauses ( the host's ramnet:pause path ) stops at once
	const paused = await p3.evaluate( () => { const c = __app.marsChat; c.turn = { id: 999, q: 'x', text: 'Half an ans', spoken: 0, t0: 0, timer: 0 }; __app.setPaused( true ); const r = { turn: c.turn, line: __app.cockpit.screens.mars.chat.at( - 1 ).text, send: c.send( 'during pause' ) }; __app.setPaused( false ); return r; } );
	check( 'pause: the turn stops, nothing is asked while paused', paused.turn === null && /Half an ans …/.test( paused.line ) && paused.send === false, JSON.stringify( paused ) );
	await p3.evaluate( () => __app.setMode( 'chase' ) );
	check( 'leaving the cockpit closes the box', await p3.evaluate( () => ! __app.marsChat.box.isOpen && __app.marsChat.open() === false ), '' );
	check( 'offline: no page exceptions', log3.errors.length === 0, log3.errors.join( ' | ' ) || 'none' );
	await c3.close();
	await browser.close();

	}

	// ---------------------------------------------------------------- the real models
	if ( REAL ) {

		console.log( '\n== real models: a typed and a spoken question' );
		mkdirSync( SHOTS, { recursive: true } );
		const wav = '/tmp/mars_q.wav';
		if ( ! existsSync( wav ) ) execFileSync( 'say', [ '-o', wav, '--data-format=LEI16@16000', 'What is the selected planet about?' ] );
		const ctx = await chromium.launchPersistentContext( PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1280, height: 800 },
			args: [ ...ARGS, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${ wav }%noloop` ] } );
		await ctx.grantPermissions( [ 'microphone' ], { origin: `http://127.0.0.1:${ PORT }` } );
		// MARS_LOCAL_HF: a transformers.js node cache dir ( <dir>/<repo>/<file> ) served in place of the hub, for files it holds
		const LOCAL = process.env.MARS_LOCAL_HF;
		if ( LOCAL ) {

			// a local file server with CORS, and the hub's URLs redirected to it ( a 500 MB body is too big for route.fulfill )
			const http = await import( 'node:http' );
			const fs = await import( 'node:fs' );
			const srv = http.createServer( ( req, res ) => {

				const f = resolve( LOCAL, decodeURIComponent( req.url.slice( 1 ) ) );
				if ( ! f.startsWith( LOCAL ) || ! existsSync( f ) ) { res.writeHead( 404, { 'access-control-allow-origin': '*' } ); res.end(); return; }
				res.writeHead( 200, { 'access-control-allow-origin': '*', 'content-length': fs.statSync( f ).size, 'content-type': /\.json$/.test( f ) ? 'application/json' : 'application/octet-stream' } );
				fs.createReadStream( f ).pipe( res );

			} );
			await new Promise( ( r ) => srv.listen( PORT + 1, '127.0.0.1', r ) );
			await ctx.route( /huggingface\.co\/.+\/resolve\/main\//, ( r ) => {

				const m = r.request().url().match( /huggingface\.co\/(.+?)\/resolve\/main\/([^?]+)/ );
				if ( m && existsSync( resolve( LOCAL, m[ 1 ], m[ 2 ] ) ) ) return r.fulfill( { status: 302, headers: { location: `http://127.0.0.1:${ PORT + 1 }/${ m[ 1 ] }/${ m[ 2 ] }`, 'access-control-allow-origin': '*' } } );
				return r.continue();

			} );

		}

		const p = await ctx.newPage();
		const log = { hf: [], workers: [], errors: [] };
		watch( p, log );
		p.on( 'console', ( m ) => { if ( /Mars/.test( m.text() ) ) console.log( '  [page] ' + m.text() ); } );
		await p.goto( `http://127.0.0.1:${ PORT }/?mode=cockpit${ process.env.MARS_DEVICE ? '&marsllm=' + process.env.MARS_DEVICE : '' }` );
		await p.waitForFunction( () => window.__app && window.__app.revealed && window.__app.marsChat && window.__app.engine.frame > 30, null, { timeout: 120000 } );
		await p.evaluate( () => { if ( __app._prologue ) __app.skipPrologue(); } );
		await p.waitForFunction( () => ! __app._prologue, null, { timeout: 30000 } );
		await p.evaluate( () => { __app.selectByName( 'ramnets-universe' ); __app.cockpit.zoomTo( 'mars' ); } );
		if ( process.env.MARS_MUTE ) await p.evaluate( () => __app.audio.setMuted( true ) ); // no Kokoro on the CPU beside the model
		console.log( '  crossOriginIsolated: ' + await p.evaluate( () => self.crossOriginIsolated ) );
		await wait( 3000 );
		const idle = await fps( p, 5000 );
		const t0 = Date.now();
		await p.evaluate( () => { __app.marsChat.open(); __app.marsChat.send( 'Hello Mars. Who are you?' ); } );
		let seen = '';
		while ( Date.now() - t0 < 1800000 ) {

			const s = await p.evaluate( () => __app.marsChat.statusText );
			if ( s !== seen && /warming/.test( s ) && ( ! seen || s.slice( - 4 ) !== seen.slice( - 4 ) ) ) { seen = s; if ( /0%|5%/.test( s ) ) console.log( '  ' + s ); }
			if ( await p.evaluate( () => __app.marsChat.llm.state !== 'loading' ) ) break;
			await wait( 1000 );

		}

		const info = await p.evaluate( () => ( { ...__app.marsChat.llm, worker: undefined } ) );
		check( 'real: the language model loads', info.state === 'ready', JSON.stringify( info.info ) + ` in ${ ( ( Date.now() - t0 ) / 1000 ).toFixed( 0 ) } s` );
		await p.waitForFunction( () => __app.marsChat.stats.answered >= 1, null, { timeout: 180000 } );
		const a1 = await p.evaluate( () => ( { reply: __app.marsChat.lastReply, stats: __app.marsChat.stats } ) );
		check( 'real: first answer from the model ( who are you ), at most three sentences', a1.reply.length > 5 && a1.reply.split( /[.!?]\s/ ).length <= 3 && a1.stats.quick === 0, a1.reply );
		await p.evaluate( () => __app.marsChat.send( 'Where are we?' ) );
		const live = await p.evaluate( () => __app.marsChat.lastReply );
		check( 'real: a live-state question answered exactly from the app', /Ramnet-Lab/.test( live ) && /M from the black hole/.test( live ), live );
		// frame rate while he thinks: a longer answer, sampled mid-generation
		await p.evaluate( () => __app.marsChat.send( 'Give me your honest opinion of black holes, in detail.' ) );
		await p.waitForFunction( () => __app.marsChat.turn && __app.marsChat.turn.text.length > 0, null, { timeout: 60000 } );
		const busy = await fps( p, 2500 );
		await p.waitForFunction( () => __app.marsChat.stats.answered >= 3, null, { timeout: 180000 } );
		const a2 = await p.evaluate( () => ( { reply: __app.marsChat.lastReply, s: __app.marsChat.stats } ) );
		const tps = a2.s.tokens / ( a2.s.ms / 1000 );
		check( 'real: a longer model answer, tidied to at most three sentences', a2.reply.length > 10 && a2.reply.split( /[.!?]\s/ ).length <= 3, a2.reply );
		console.log( `  fps idle ${ idle.toFixed( 1 ) }, while generating ${ busy.toFixed( 1 ) }; ${ tps.toFixed( 1 ) } tokens/s, first token ${ a2.s.firstTokenMs } ms` );
		check( 'real: the frame rate holds while he thinks ( >= 60 % of idle )', busy >= idle * 0.6, `${ idle.toFixed( 1 ) } -> ${ busy.toFixed( 1 ) } fps` );
		await p.evaluate( () => __app.marsChat.send( 'What did the pilot have for breakfast?' ) );
		await p.waitForFunction( () => __app.marsChat.stats.answered >= 4, null, { timeout: 180000 } );
		const a3 = await p.evaluate( () => __app.marsChat.lastReply );
		check( 'real: says he does not know rather than invent', /not know|don't know|do not have|don't have|no idea|not in|cannot|can't|unknown|no record|not sure/i.test( a3 ), a3 );
		await wait( 600 );
		await p.screenshot( { path: resolve( SHOTS, 'conversation.png' ) } );
		const scr = await p.evaluate( () => __app.cockpit.screens.mars.canvas.toDataURL() );
		const fs = await import( 'node:fs' );
		fs.writeFileSync( resolve( SHOTS, 'mars-screen.png' ), Buffer.from( scr.split( ',' )[ 1 ], 'base64' ) );

		// push-to-talk: the fake mic plays the clip while M is held
		await p.evaluate( () => { __app.marsChat.close(); __app.selectByName( 'ramnets-universe' ); } );
		await p.keyboard.down( 'm' );
		await wait( 3600 );
		await p.keyboard.up( 'm' );
		await p.waitForFunction( () => __app.marsChat.stats.heard >= 1 || __app.marsChat.stt.state === 'failed', null, { timeout: 600000 } );
		const heard = await p.evaluate( () => ( { text: __app.marsChat.lastHeard, stt: __app.marsChat.stt.state, info: __app.marsChat.stt.info, ms: __app.marsChat.stats.sttMs } ) );
		check( 'real: push-to-talk ( held M ) is transcribed by Whisper', /selected planet/i.test( heard.text || '' ), JSON.stringify( heard ) );
		await p.waitForFunction( () => __app.marsChat.stats.answered >= 5, null, { timeout: 180000 } );
		const a4 = await p.evaluate( () => __app.marsChat.lastReply );
		check( 'real: the spoken question is answered from the live state', /Ramnet/.test( a4 ), a4 );
		await wait( 600 );
		await p.screenshot( { path: resolve( SHOTS, 'spoken.png' ) } );
		const bytes = await p.evaluate( () => ( { llm: __app.marsChat.llm.info && __app.marsChat.llm.info.bytes, stt: __app.marsChat.stt.info && __app.marsChat.stt.info.bytes } ) );
		console.log( `  first-use download: LLM ${ ( bytes.llm / 1e6 ).toFixed( 1 ) } MB, Whisper ${ ( bytes.stt / 1e6 ).toFixed( 1 ) } MB` );
		check( 'real: no page exceptions', log.errors.length === 0, log.errors.join( ' | ' ) || 'none' );
		await ctx.close();

	}

} catch ( e ) {

	console.error( 'mars chat test crashed: ' + ( e && e.stack || e ) );
	failed ++;

} finally {

	await server.close();

}

console.log( failed ? `\n${ failed } FAILED` : '\nall passed' );
process.exit( failed ? 1 : 0 );
