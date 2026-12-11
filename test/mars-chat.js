// Talking with Mars, without any model download: the context builder, the persona prompt, the reply tidy-up, the actions
// whitelist, the chat controller against fake workers ( streaming, actions, Sound off, interrupt, failures ), key isolation in the
// text box, and his screen's conversation pane. Run: node test/run.mjs mars-chat
import { snapshot, facts } from '../src/mars/context.js';
import { buildMessages, systemPrompt, tidyReply, OFFLINE_REPLY, MAX_TURNS } from '../src/mars/persona.js';
import { parseRequest, matchPlanet, describe, confirm } from '../src/mars/actions.js';
import { quickAnswer, planetIn } from '../src/mars/answers.js';
import { MarsChat } from '../src/mars/MarsChat.js';
import { ChatBox } from '../src/mars/ChatBox.js';
import { Input } from '../src/core/Input.js';
import { MarsScreen } from '../src/cockpit/screens/MarsScreen.js';
import { ready } from '../src/cockpit/screens/theme.js';

const checks = [];
window.__live = checks;
const check = ( name, pass, detail = '' ) => checks.push( { name, pass: !! pass, detail: String( detail ) } );
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const NAMES = [ 'ramnets-universe', 'ramnet-lab.github.io', 'kerr-notes', 'dotfiles', 'tinygpt', 'sat-tracker' ];

// a stand-in App with the fields the context reads
function fakeApp() {

	const bodies = NAMES.map( ( n ) => ( { kind: 'planet', name: n, repo: { name: n } } ) );
	return {
		world: { login: 'Ramnet-Lab', bodies, isPrologue: false },
		_repoList: () => NAMES.map( ( n, i ) => ( { name: n, description: n === 'kerr-notes' ? 'Notes on the Kerr metric' : '', language: 'JavaScript', stars: i } ) ),
		_bodyName: ( b ) => b.name,
		selected: 0, _cardName: 'ramnets-universe',
		projects: new Map( [ [ 'ramnets-universe', { repo: 'ramnets-universe', name: 'Ramnets Universe', desc: 'A WebGPU Kerr black hole you can fly around', status: 'Live', stack: [ 'WebGPU', 'Vite' ] } ], [ 'tinygpt', { repo: 'tinygpt', classified: true, desc: 'secret stuff' } ] ] ),
		flight: { speedC: 0.3123, radiusM: 18.24, rHorizon: 1.44, state: 'flying' },
		orbit: { view: { orbit: { rPeri: 12.04, rApo: 25.4, ecc: 0.357, fate: 'bound' }, target: { name: 'kerr-notes' }, autopilot: null }, target: { name: 'kerr-notes' } },
		course: null, galaxy: { total: 1204 }, holoOn: true, mode: 'cockpit', cockpit: { walking: false },
	};

}

function contextTests() {

	const app = fakeApp();
	const s = snapshot( app, { home: 'Ramnet-Lab' } );
	const f = facts( s );
	check( 'context: system, home flag and repo count', s.system === 'Ramnet-Lab' && s.home && s.repoCount === 6 && /System: Ramnet-Lab \(home system/.test( f ), f.split( '\n' )[ 0 ] );
	check( 'context: every planet named', NAMES.every( ( n ) => f.includes( n ) ), '' );
	check( 'context: selected planet with its curated project info', /Selected planet: Ramnets Universe\. About: A WebGPU Kerr black hole you can fly around\. Stack: WebGPU, Vite\. Status: Live\./.test( f ), f.split( '\n' )[ 2 ] );
	check( 'context: ship speed, r and horizon', /speed 0\.31 c, 18\.2 M from the black hole \(horizon at 1\.44 M\)/.test( f ), '' );
	check( 'context: orbit Pe / Ap / e', /periapsis 12\.0 M, apoapsis 25\.4 M, eccentricity 0\.36\./.test( f ), f.match( /Orbit:.*/ )[ 0 ] );
	check( 'context: target, autopilot, galaxy, HUD', /Target: kerr-notes\. Autopilot: off\./.test( f ) && /1204 systems/.test( f ) && /Holo HUD: on/.test( f ), '' );
	check( 'context: small ( under 1200 characters )', f.length < 1200, f.length + ' chars' );
	app._cardName = 'tinygpt';
	const c = facts( snapshot( app, { home: 'Ramnet-Lab' } ) );
	check( 'context: a classified project gives no details', /tinygpt\. Its project file is classified/.test( c ) && ! /secret/.test( c ), c.match( /Selected.*/ )[ 0 ] );
	app._cardName = null; app.selected = - 1;
	app.orbit.view.orbit.rApo = Infinity; app.orbit.view.orbit.fate = 'escape';
	const u = facts( snapshot( app, { home: 'Ramnet-Lab' } ) );
	check( 'context: no selection, unbound orbit', /Selected planet: none/.test( u ) && /apoapsis none \(unbound\).*fate: escape/.test( u ), u.match( /Orbit:.*/ )[ 0 ] );
	const other = fakeApp(); other.world.login = 'someone';
	check( 'context: another account is not home', /System: someone \(a GitHub account we visited\)/.test( facts( snapshot( other, { home: 'Ramnet-Lab' } ) ) ), '' );
	const many = fakeApp(); const big = Array.from( { length: 60 }, ( _, i ) => ( { name: 'repo' + i } ) ); many._repoList = () => big;
	check( 'context: a long repo list is cut, with a count of the rest', /repo23, and 36 more/.test( facts( snapshot( many ) ) ), '' );
	check( 'context: a broken app does not throw', !! facts( snapshot( { get world() { throw new Error( 'x' ); } } ) ), '' );

	const msgs = buildMessages( s, [ { q: 'a1', a: 'b1' }, { q: 'a2', a: 'b2' }, { q: 'a3', a: 'b3' } ], 'Where are we?', 'Selected the planet x.' );
	check( 'persona: system first, last exchanges kept, question last', msgs[ 0 ].role === 'system' && msgs.length === 2 + 4 + MAX_TURNS * 2 && msgs[ 5 ].content === 'a2' && msgs.at( - 1 ).content === 'Where are we?', msgs.length + ' messages' );
	{

		// the craft follows the ship choice ( src/ranger/shipChoice.js ): a swap changes the ship his next prompt names
		const fakeApp = { shipChoice: { current: 'asterline' } };
		const before = buildMessages( snapshot( fakeApp ), [], 'Which ship is this?' )[ 0 ].content;
		fakeApp.shipChoice.current = 'ranger';
		const after = buildMessages( snapshot( fakeApp ), [], 'Which ship is this?' )[ 0 ].content;
		check( 'persona: the ship he names follows a swap ( Asterline 07, then Ranger )', /starship Asterline 07,/.test( before ) && /starship Ranger,/.test( after ) && ! /Asterline/.test( after ), '' );

	}
	check( 'persona: TARS of the ship being flown, short answers, say he does not know, facts and the action note', /You are TARS, the co-pilot robot of the starship Asterline 07/.test( msgs[ 0 ].content ) && /starship Ranger,/.test( buildMessages( { ...s, craft: 'Ranger' }, [], 'Hi' )[ 0 ].content ) && /one or two short sentences/.test( msgs[ 0 ].content ) && /you do not know/.test( msgs[ 0 ].content ) && /FACTS:\n/.test( msgs[ 0 ].content ) && /Just done: Selected the planet x\./.test( msgs[ 0 ].content ), systemPrompt( s ).length + ' chars' );

	check( 'tidy: role prefix, markup and extra sentences go', tidyReply( 'Mars: **Yes.** One. Two. Three. Four.' ) === 'Yes. One. Two.', tidyReply( 'Mars: **Yes.** One. Two. Three. Four.' ) );
	check( 'tidy: decimals stay whole', tidyReply( 'We are at 0.31 c. Fast enough.' ) === 'We are at 0.31 c. Fast enough.', tidyReply( 'We are at 0.31 c. Fast enough.' ) );
	check( 'tidy: special tokens dropped', tidyReply( 'Fine.<|im_end|>' ) === 'Fine.', '' );

}

function quickTests() {

	const s = snapshot( fakeApp(), { home: 'Ramnet-Lab' } );
	const cases = [
		[ 'How fast are we going?', /^0\.31 c\. / ],
		[ 'what is our periapsis?', /^Periapsis 12\.0 M, the horizon is at 1\.44 M\./ ],
		[ 'And the apoapsis?', /^Apoapsis 25\.4 M\.$/ ],
		[ 'what is the eccentricity', /^Eccentricity 0\.36\. An honest ellipse\.$/ ],
		[ 'How far are we from the black hole?', /^18\.2 M from the black hole; the horizon is at 1\.44 M\.$/ ],
		[ 'Where are we?', /^Ramnet-Lab, the home system\. 18\.2 M from the black hole\.$/ ],
		[ 'Is the autopilot on?', /^Autopilot is off\. Say "start the transfer" and I will fly us to kerr-notes\.$/ ],
		[ 'what is our target?', /^Target: kerr-notes\.$/ ],
		[ 'How many systems are in the galaxy?', /^1204 systems charted/ ],
		[ 'how many planets are there?', /^6 planets in Ramnet-Lab/ ],
		[ 'What is the selected planet about?', /^Ramnets Universe: A WebGPU Kerr black hole you can fly around\. Built with WebGPU, Vite\. Status: Live\.$/ ],
		[ 'Tell me about kerr-notes', /^kerr-notes: Notes on the Kerr metric\. Written in JavaScript\./ ],
		[ 'what is tinygpt about?', /^tinygpt\? Classified\./ ],
		[ 'what is dotfiles about?', /^dotfiles has no description on file\. Written in JavaScript\. 3 stars\.$/ ],
		[ 'Who wrote kerr-notes?', /^kerr-notes lives in the Ramnet-Lab GitHub account\. Who typed which line, my records do not say\.$/ ],
		[ 'Tell me a joke', null ], [ 'Who are you?', null ], [ 'What is the weather on Earth?', null ], [ 'hello', null ],
	];
	const bad = [];
	for ( const [ q, want ] of cases ) {

		const a = quickAnswer( q, s );
		if ( want === null ? a !== null : ! ( a && want.test( a ) ) ) bad.push( `${ q } => ${ a }` );

	}

	check( 'quick answers: ' + cases.length + ' questions, exact from the live state or left to the model', bad.length === 0, bad.join( ' | ' ) || 'all as expected' );
	check( 'quick answers: a named planet is found in a sentence', planetIn( 'so what does sat tracker do', NAMES ) === 'sat-tracker' && planetIn( 'what is this', NAMES ) === null, '' );
	const u = facts( s, { about: 'kerr-notes' } );
	check( 'context: a planet asked about gets its own line', /Planet kerr-notes: Notes on the Kerr metric, JavaScript\./.test( u ), '' );
	check( 'actions: confirmations and refusals in fixed words', confirm( { type: 'transfer' }, false ).startsWith( 'I cannot fly a transfer' ) && confirm( { type: 'course', name: 'x' }, true ) === 'Course laid in for x.', '' );

}

function actionTests() {

	const cases = [
		[ 'select kerr-notes', [ { type: 'select', name: 'kerr-notes' } ] ],
		[ 'Mars, show me the tinygpt planet please.', [ { type: 'select', name: 'tinygpt' } ] ],
		[ 'target sat tracker', [ { type: 'select', name: 'sat-tracker' } ] ],
		[ 'focus on ramnets universe', [ { type: 'select', name: 'ramnets-universe' } ] ],
		[ 'fly to dotfiles', [ { type: 'course', name: 'dotfiles' } ] ],
		[ 'set a course for kerr', [ { type: 'course', name: 'kerr-notes' } ] ],
		[ 'select ramnet', [] ], // two planets start with it: no guess
		[ 'select the moon', [] ],
		[ 'clear the selection', [ { type: 'deselect' } ] ],
		[ 'start the transfer', [ { type: 'transfer' } ] ],
		[ 'autopilot, take us there', [ { type: 'transfer' } ] ],
		[ 'stop the autopilot', [ { type: 'stop' } ] ],
		[ 'autopilot off', [ { type: 'stop' } ] ],
		[ 'turn the hud off', [ { type: 'hud', on: false } ] ],
		[ 'show the HUD', [ { type: 'hud', on: true } ] ],
		[ 'toggle hud', [ { type: 'hud', on: null } ] ],
		[ 'what is the hud?', [] ],
		[ 'how fast are we going?', [] ],
		[ 'tell me about kerr-notes', [] ],
		[ 'what does the transfer do', [] ],
	];
	let bad = [];
	for ( const [ q, want ] of cases ) {

		const got = parseRequest( q, { names: NAMES, target: 'kerr-notes' } );
		if ( JSON.stringify( got ) !== JSON.stringify( want ) ) bad.push( `${ q } => ${ JSON.stringify( got ) }` );

	}

	check( 'actions: whitelist parse of ' + cases.length + ' requests', bad.length === 0, bad.join( ' | ' ) || 'all as expected' );
	check( 'actions: no transfer without a target', parseRequest( 'start the transfer', { names: NAMES, target: '' } ).length === 0, '' );
	check( 'actions: planet match exact, case, prefix, unique only', matchPlanet( 'Kerr-Notes', NAMES ) === 'kerr-notes' && matchPlanet( 'sat', NAMES ) === 'sat-tracker' && matchPlanet( 'ramnet', NAMES ) === null && matchPlanet( '', NAMES ) === null, '' );
	check( 'actions: each has a line for the model', [ 'select', 'course', 'deselect', 'transfer', 'stop', 'hud' ].every( ( t ) => describe( { type: t, name: 'x', on: false } ) ), '' );

}

// a fake model worker: answers each ask with the scripted reply, token by token
class FakeWorker {

	constructor( script ) { this.script = script; this.sent = []; this.stopped = 0; setTimeout( () => {}, 0 ); }
	postMessage( m ) {

		this.sent.push( m );
		const s = this.script;
		if ( m.type === 'load' ) setTimeout( () => { if ( s.fail ) this.onmessage( { data: { type: 'error', message: 'no webgpu' } } ); else { this.onmessage( { data: { type: 'progress', loaded: 37, total: 100 } } ); setTimeout( () => this.onmessage( { data: { type: 'ready', device: 'wasm', dtype: 'q8', model: 'fake', bytes: 1, ms: 1 } } ), s.loadMs || 20 ); } }, 5 );
		if ( m.type === 'stop' ) this.stopped ++;
		if ( m.type === 'ask' ) {

			const toks = ( s.reply || 'Fine.' ).match( /\S+\s*/g );
			let i = 0;
			const tick = () => {

				if ( this.stopped ) { this.onmessage( { data: { type: 'done', id: m.id, text: toks.slice( 0, i ).join( '' ), tokens: i, ms: 1 } } ); return; }
				if ( i < toks.length ) { this.onmessage( { data: { type: 'token', id: m.id, text: toks[ i ++ ] } } ); setTimeout( tick, s.tokMs || 5 ); } else this.onmessage( { data: { type: 'done', id: m.id, text: toks.join( '' ), tokens: i, ms: 1 } } );

			};

			setTimeout( tick, 5 );

		}

	}

	terminate() { this.dead = true; }

}

const fakeBox = () => ( { isOpen: false, caps: [], st: '', mic: '', open() { this.isOpen = true; }, close() { this.isOpen = false; }, status( s ) { this.st = s; }, setMic( m ) { this.mic = m; }, caption( w, t ) { this.caps.push( [ w, t ] ); }, dispose() {} } );
const fakeVoice = () => ( { said: [], stops: 0, say( t ) { this.said.push( t ); return true; }, stop() { this.stops ++; } } );

async function chatTests() {

	const app = fakeApp();
	const screen = new MarsScreen();
	const acted = [];
	let muted = false, allowed = true;
	const script = { reply: 'We are in the Ramnet-Lab system. Speed 0.31 c, steady. Nothing is on fire.' };
	let made = 0, worker = null;
	const box = fakeBox(), voice = fakeVoice();
	const chat = new MarsChat( app, box, { home: 'Ramnet-Lab', screen, voice, onAction: ( a ) => { acted.push( a ); return true; }, canTalk: () => allowed, isMuted: () => muted, makeLLM: () => { made ++; return ( worker = new FakeWorker( script ) ); } } );
	check( 'chat: nothing created before the first question', made === 0 && chat.llm.state === 'idle', chat.llm.state );
	check( 'chat: a question on the live numbers is answered at once, no model', chat.send( 'How fast are we going?' ) && made === 0 && /^0\.31 c\./.test( screen.chat.at( - 1 ).text ) && voice.said.length === 1, screen.chat.at( - 1 ).text );
	voice.said.length = 0;
	chat.send( 'Any advice for a new pilot?' );
	check( 'chat: first open question starts the model load and shows "warming up"', made === 1 && chat.llm.state === 'loading', box.st );
	await wait( 12 );
	check( 'chat: progress line reads "warming up: 37%"', box.st === 'warming up: 37%' && screen.status === 'warming up: 37%', box.st );
	await wait( 400 );
	check( 'chat: the answer streamed, finished and is on his screen', chat.stats.answered === 2 && screen.chat.at( - 1 ).text === script.reply && screen.chat.at( - 2 ).text === 'Any advice for a new pilot?', screen.chat.map( ( c ) => c.who + ':' + c.text ).join( ' / ' ) );
	check( 'chat: captions show the question then the answer', box.caps[ 0 ][ 0 ] === 'you' && box.caps.at( - 1 )[ 1 ] === script.reply && box.caps.filter( ( c ) => c[ 0 ] === 'mars' ).length > 3, box.caps.length + ' caption updates' );
	check( 'chat: spoken sentence by sentence as they complete', voice.said.length === 3 && voice.said[ 0 ] === 'We are in the Ramnet-Lab system.' && voice.said[ 1 ] === 'Speed 0.31 c, steady.', JSON.stringify( voice.said ) );
	const ask = worker.sent.find( ( m ) => m.type === 'ask' );
	check( 'chat: the prompt carries the live facts', /Selected planet: Ramnets Universe/.test( ask.messages[ 0 ].content ) && ask.messages.at( - 1 ).content === 'Any advice for a new pilot?' && /I do not know\. That is not in my records\./.test( ask.messages[ 2 ].content ), '' );

	// an action: done once, confirmed in fixed words, no model turn
	acted.length = 0;
	const asks = worker.sent.filter( ( m ) => m.type === 'ask' ).length;
	chat.send( 'select kerr-notes' );
	await wait( 50 );
	check( 'chat: an asked-for action runs once and is confirmed without the model', acted.length === 1 && acted[ 0 ].name === 'kerr-notes' && screen.chat.at( - 1 ).text === 'kerr-notes selected. It is on the screens.' && worker.sent.filter( ( m ) => m.type === 'ask' ).length === asks, JSON.stringify( acted ) );
	chat.send( 'tell me a joke' );
	await wait( 300 );
	const ask2 = worker.sent.filter( ( m ) => m.type === 'ask' ).at( - 1 );
	check( 'chat: earlier exchanges ride along in the prompt', ask2.messages.some( ( m ) => m.content === 'kerr-notes selected. It is on the screens.' ) && ask2.messages.length === 1 + 4 + 2 * MAX_TURNS + 1, ask2.messages.length + ' messages' );

	// Sound off: captions only
	muted = true; voice.said.length = 0;
	chat.send( 'How fast?' );
	chat.send( 'Say something wise.' );
	await wait( 300 );
	check( 'chat: Sound off speaks nothing, captions still show', voice.said.length === 0 && box.caps.at( - 1 )[ 1 ] === script.reply && box.caps.some( ( c ) => /^0\.31 c/.test( c[ 1 ] ) ), voice.said.length + ' spoken' );
	muted = false;

	// interrupt mid-answer ( the host pause )
	script.reply = 'One two three four five six seven eight nine ten eleven twelve thirteen.'; script.tokMs = 30;
	chat.send( 'Count.' );
	await wait( 80 );
	const stops0 = voice.stops;
	chat.interrupt();
	check( 'chat: interrupt stops the model and the voice', worker.stopped >= 1 && voice.stops === stops0 + 1 && chat.turn === null, 'stop posted ' + worker.stopped );
	check( 'chat: the cut answer stays on screen, marked', /…$|\(interrupted\)/.test( screen.chat.at( - 1 ).text ), screen.chat.at( - 1 ).text );
	worker.stopped = 0; script.tokMs = 5;

	// not allowed ( the opening, another view ): nothing happens
	allowed = false;
	const n = screen.chat.length;
	check( 'chat: disabled during the opening or outside the cockpit', chat.send( 'hello' ) === false && chat.open() === false && screen.chat.length === n, '' );
	allowed = true;

	// a model that cannot load: a polite canned reply
	const box2 = fakeBox(), screen2 = new MarsScreen(), info = [];
	const ci = console.info; console.info = ( m ) => info.push( m );
	const chat2 = new MarsChat( app, box2, { screen: screen2, voice: fakeVoice(), makeLLM: () => new FakeWorker( { fail: true } ), onAction: () => true } );
	chat2.send( 'Any advice?' );
	await wait( 60 );
	check( 'chat: no model, a canned reply and "text replies only"', screen2.chat.at( - 1 ).text === OFFLINE_REPLY && box2.st === 'text replies only' && info.length === 1, screen2.chat.at( - 1 ).text );
	chat2.send( 'hud off' );
	check( 'chat: no model, an action still runs and is confirmed', screen2.chat.at( - 1 ).text === 'Holo HUD off. Cleaner glass.', screen2.chat.at( - 1 ).text );
	const chat3 = new MarsChat( app, fakeBox(), { screen: new MarsScreen(), makeLLM: () => { throw new Error( 'Worker blocked' ); } } );
	chat3.send( 'hi' );
	check( 'chat: a worker that cannot start fails quietly', chat3.llm.state === 'failed' && chat3.lastReply === OFFLINE_REPLY, chat3.llm.state );
	console.info = ci;

	// push-to-talk with a fake mic and a fake Whisper
	const pcm = new Float32Array( 16000 );
	const mic = { onMax: null, async start() { this.on = true; return true; }, async stop() { this.on = false; return pcm; }, cancel() { this.on = false; } };
	const stt = { sent: [], postMessage( m ) { this.sent.push( m ); if ( m.type === 'load' ) setTimeout( () => this.onmessage( { data: { type: 'ready', bytes: 1, ms: 1 } } ), 5 ); if ( m.type === 'hear' ) setTimeout( () => this.onmessage( { data: { type: 'text', id: m.id, text: ' What do you think of pilots?', ms: 3 } } ), 10 ); }, terminate() {} };
	script.reply = 'Twelve M. Comfortably above the horizon.';
	const box4 = fakeBox(), screen4 = new MarsScreen();
	const chat4 = new MarsChat( app, box4, { screen: screen4, voice: fakeVoice(), makeLLM: () => new FakeWorker( script ), makeSTT: () => stt, makeMic: () => mic } );
	await chat4.ptt( true );
	check( 'ptt: press opens the box, records, warms both models', mic.on && box4.isOpen && box4.mic === 'rec' && chat4.stt.state === 'loading' && chat4.llm.state === 'loading', box4.st );
	await wait( 20 );
	await chat4.ptt( false );
	await wait( 300 );
	check( 'ptt: release transcribes and sends the words', stt.sent.some( ( m ) => m.type === 'hear' && m.pcm.length === 16000 ) && screen4.chat.some( ( c ) => c.who === 'you' && c.text === 'What do you think of pilots?' ) && screen4.chat.at( - 1 ).text === script.reply, screen4.chat.map( ( c ) => c.text ).join( ' / ' ) );

	// the M key: tap opens, hold talks
	const box5 = fakeBox();
	const mic5 = { async start() { this.on = true; return true; }, async stop() { this.on = false; return null; }, cancel() {} };
	const chat5 = new MarsChat( app, box5, { screen: new MarsScreen(), makeLLM: () => new FakeWorker( script ), makeSTT: () => stt, makeMic: () => mic5 } );
	chat5.key( true ); await wait( 60 ); chat5.key( false );
	check( 'M tap opens the text box, no recording', box5.isOpen && ! mic5.on && ! chat5.listening, '' );
	box5.isOpen = false;
	chat5.key( true ); await wait( 400 );
	const rec = mic5.on && chat5.listening;
	chat5.key( false ); await wait( 30 );
	check( 'M held records, release stops ( a too-short clip sends nothing )', rec && ! chat5.listening && ! mic5.on, '' );

}

function boxTests() {

	// key isolation: keys typed in the box reach neither the flight input nor window listeners
	const root = document.createElement( 'div' );
	root.className = 'ru-ui';
	document.body.appendChild( root );
	const sent = [];
	const box = new ChatBox( root, { onSend: ( t ) => sent.push( t ) } );
	const input = new Input( document.createElement( 'canvas' ) );
	const seen = [];
	window.addEventListener( 'keydown', ( e ) => seen.push( e.code ) );
	box.open();
	check( 'box: opens focused', box.isOpen && document.activeElement === box.$in && box.typing, '' );
	for ( const code of [ 'KeyW', 'KeyS', 'KeyF', 'KeyM', 'KeyT', 'Space', 'ShiftLeft' ] ) {

		box.$in.dispatchEvent( new KeyboardEvent( 'keydown', { code, key: code.replace( 'Key', '' ).toLowerCase(), bubbles: true } ) );

	}

	check( 'box: typed keys never reach the flight / walk input or window handlers', input.keys.size === 0 && input.pressed.size === 0 && seen.length === 0, `keys ${ [ ...input.keys ] } window ${ seen }` );
	box.$in.value = 'hello Mars';
	box.$bar.requestSubmit();
	check( 'box: Enter ( submit ) sends and clears', sent[ 0 ] === 'hello Mars' && box.$in.value === '', JSON.stringify( sent ) );
	box.$in.dispatchEvent( new KeyboardEvent( 'keydown', { code: 'Escape', key: 'Escape', bubbles: true } ) );
	check( 'box: Esc closes it and Esc does not reach the app', ! box.isOpen && box.$bar.hidden && seen.length === 0, '' );
	window.dispatchEvent( new KeyboardEvent( 'keydown', { code: 'KeyW', key: 'w' } ) );
	check( 'box: closed, flight keys work again', input.keys.has( 'KeyW' ), [ ...input.keys ].join() );
	box.caption( 'you', 'hi' ); box.caption( 'mars', 'Hello.' );
	check( 'box: captions for both sides', box.$you.textContent === 'You: hi' && box.$mars.textContent === 'TARS: Hello.' && box.el.classList.contains( 'caps' ), '' );
	box.dispose();

}

async function screenTests() {

	await ready;
	const s = new MarsScreen();
	s.setFeed( [ { text: 'feed line', tone: 'info' } ] );
	s.draw();
	check( 'screen: feed shows with no conversation', ! s.chatShown, '' );
	s.setTalking( true );
	s.chatLine( 'you', 'What is our periapsis, and are we going to be fine out here near this thing?' );
	s.chatLine( 'mars', 'Twelve', true );
	s.chatLine( 'mars', 'Twelve M. We are fine. Probably.', false );
	s.setStatus( 'ready' );
	s.update( 0.1 );
	s.draw();
	check( 'screen: streaming replaces the live line, a long line wraps', s.chat.length === 2 && s.chat[ 1 ].text === 'Twelve M. We are fine. Probably.' && s.chatShown, s.chat.length + ' lines' );
	const hit = s.hit( 130 / 188, 89 / 138 ), miss = s.hit( 0.2, 0.2 );
	check( 'screen: TALK button hit, elsewhere none', hit && hit.type === 'marsTalk' && miss === null, JSON.stringify( hit ) );
	s.setTalking( false );
	s.update( 91 );
	check( 'screen: back to the feed 90 s after the last word', ! s.chatShown, '' );
	window.__shot = s.canvas.toDataURL();

}

( async () => {

	try {

		contextTests();
		actionTests();
		quickTests();
		await chatTests();
		boxTests();
		await screenTests();
		window.__result = { checks };

	} catch ( e ) {

		window.__result = { checks, error: String( e && e.stack || e ) };

	}

} )();
