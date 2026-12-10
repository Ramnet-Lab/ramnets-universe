// The survey station on the crew desk in the live app ( src/cockpit/stations/SurveyScreen.js, survey/*; node test/run.mjs survey-station ):
// its three panes and its pad mount as holograms where config puts them, facing the seated eye; seated, the view faces the plot; a
// click on a contact row works the pane ( it selects the world ), a click on a body in the plot too; the pad's keys work through the
// cockpit's picking; the real keyboard steps the contacts, scans, plots, filters, zooms and targets anomalies and lights the pad; the
// panes repaint while seated and sleep when the walker leaves; the station's screens cost little.
import { paneQuad, padQuad } from '../src/cockpit/layout.js';

const checks = [];
const check = ( name, pass, detail ) => checks.push( { name, pass: !! pass, detail } );
window.__checks = checks;
const wait = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const until = async ( fn, ms = 90000 ) => { const t = performance.now(); while ( performance.now() - t < ms ) { const v = fn(); if ( v ) return v; await wait( 50 ); } return null; };

async function run() {

	const fr = document.createElement( 'iframe' );
	fr.src = '/?prologue=0&mode=cockpit';
	document.body.appendChild( fr );
	const app = await until( () => { const a = fr.contentWindow.__app; return a && a.revealed && a.cockpit && a.engine.frame > 30 && a; } );
	if ( ! app ) throw new Error( 'app did not start' );
	const W = fr.contentWindow, c = app.cockpit;
	app.setHolo( false );
	app.setWalking( true );
	await until( () => c.crew.deck && c.crew.holo.length, 20000 );
	const st = c.crew.deck.stations.survey, cfg = st.config;
	const ids = cfg.panes.map( ( p ) => p.id ).concat( 'pad' ), keys = ids.map( ( id ) => 'crew_survey_' + id );

	// ---- mounted
	check( 'mount: the survey station is the holo desk ( three panes and the pad ), no legacy screen', ! st.legacy && st.model && keys.every( ( k ) => c.screens[ k ] && c.meshes[ k ] && c.meshes[ k ].material.blending === 'additive' ), keys.filter( ( k ) => ! c.meshes[ k ] ).join( ',' ) );
	{

		const pose = c.crew.poses.survey, bad = [];
		for ( const p of cfg.panes ) {

			const q = c.quads[ 'crew_survey_' + p.id ], want = paneQuad( pose, p );
			const eye = pose.eye.clone().sub( app.cockpit.seat || { x: 0, y: 0.71, z: - 3.4 } );
			if ( ! q ) { bad.push( p.id + ' none' ); continue; }
			if ( Math.abs( q.w - want.w ) > 1e-6 || Math.abs( q.h - want.h ) > 1e-6 ) bad.push( p.id + ' size' );
			const to = c.crew.poses.survey.eye.clone().sub( want.center ).normalize();
			// a hinged side pane turns up to 30 degrees off the line to the eye ( checkConfig )
			if ( to.dot( want.normal ) < Math.cos( 30 * Math.PI / 180 ) - 1e-9 ) bad.push( p.id + ' facing ' + to.dot( want.normal ).toFixed( 2 ) );
			void eye;

		}
		const pq = c.quads.crew_survey_pad, pw = padQuad( pose, cfg.pad );
		if ( ! pq || Math.abs( pq.w - pw.w ) > 1e-6 || Math.abs( pw.normal.y - 1 ) > 1e-9 ) bad.push( 'pad' );
		check( 'mount: each pane its config size, facing the seated eye; the pad flat on the desk', ! bad.length, bad.join( ',' ) );

	}

	// ---- seated
	const pose = c.crew.poses.survey;
	c.feet.set( pose.base.x - pose.forward.x * 0.75, c.feet.y, pose.base.z - pose.forward.z * 0.75 );
	await wait( 300 );
	app.setWalking( false );
	await wait( 500 );
	check( 'seat: F beside the stool sits at SURVEY', c.station === 'crew:survey' && ! c.walking, c.station );
	{

		const v = c.quads.crew_survey_scan.center.clone().sub( c.eye ).normalize().applyQuaternion( c.headQuat.clone().invert() );
		check( 'seat: the view faces the system plot', v.z < - 0.95, `${ v.x.toFixed( 2 ) } ${ v.y.toFixed( 2 ) } ${ v.z.toFixed( 2 ) }` );

	}
	await until( () => st.model.list.length, 10000 );
	const m = st.model;
	check( 'live: the contacts are the system\'s worlds and throats, nearest first', m.list.length > 3 && m.list.every( ( e, i ) => ! i || e.dist >= m.list[ i - 1 ].dist ), m.list.length + ' contacts' );

	// a click through the cockpit's picking: the point at ( u, v ) on a surface, projected to the window
	const click = async ( k, u, v ) => {

		const q = c.quads[ k ];
		const p = q.center.clone().addScaledVector( q.right, ( u - 0.5 ) * q.w ).addScaledVector( q.up, ( 0.5 - v ) * q.h );
		const d = p.sub( c.eye ).applyQuaternion( c.headQuat.clone().invert() ), f = W.innerHeight / 2 / c.th;
		const x = W.innerWidth / 2 + d.x / - d.z * f, y = W.innerHeight / 2 - d.y / - d.z * f, w = W.innerWidth, h = W.innerHeight;
		c.pointerMove( x, y, w, h ); c.pointerDown( x, y, w, h ); c.pointerUp( x, y, w, h );
		await wait( 120 );

	};
	const sp = st.screens.scan;
	{

		app.selectByName( null );
		sp.dirty = true; sp.draw();
		const r = sp.rows.find( ( q ) => q.id.startsWith( 'b:' ) && q !== sp.rows[ 0 ] && q.data.b.repo ) || sp.rows.find( ( q ) => q.id.startsWith( 'b:' ) );
		await click( 'crew_survey_scan', ( r.x + r.w / 2 ) / sp.width, ( r.y + r.h / 2 ) / sp.height );
		check( 'click: a contact row on the scan pane selects its world', app.selected === r.data.b.index, `${ r.data.name } -> ${ app.selected }` );
		if ( c.zoomName ) { c.escape(); await until( () => c.zoomName === null, 4000 ); }
		sp.dirty = true; sp.draw();
		const dot = sp.rows.find( ( q ) => q.id.startsWith( 'p:' ) && q.data.b.index !== app.selected );
		if ( dot ) await click( 'crew_survey_scan', ( dot.x + dot.w / 2 ) / sp.width, ( dot.y + dot.h / 2 ) / sp.height );
		check( 'click: a body on the plot selects it', dot && app.selected === dot.data.b.index, dot ? dot.data.name : 'no body on the plot' );
		if ( c.zoomName ) { c.escape(); await until( () => c.zoomName === null, 4000 ); }

	}

	// the pad through the cockpit's picking: PLOT lays the course to the target, CLEAR takes it off, ▼ steps
	{

		const pad = st.screens.pad, at = ( id ) => { const k = pad.keys.find( ( q ) => q.id === id ); return [ ( k.x + k.w / 2 ) / pad.width, ( k.y + k.h / 2 ) / pad.height ]; };
		const sel = m.selected();
		await click( 'crew_survey_pad', ...at( 'plot' ) );
		const plotted = app.course === ( sel && sel.name );
		await click( 'crew_survey_pad', ...at( 'clear' ) );
		const cleared = ! app.course;
		const before = app.selected;
		await click( 'crew_survey_pad', ...at( 'next' ) );
		check( 'pad: tapping PLOT, CLEAR and ▼ on the desk works them ( and never zooms )', plotted && cleared && app.selected !== before && c.zoomName === null, `plot ${ plotted } clear ${ cleared } step ${ before } -> ${ app.selected } zoom ${ c.zoomName }` );

	}

	// the real keyboard
	{

		const key = ( code ) => W.document.body.dispatchEvent( new W.KeyboardEvent( 'keydown', { code, key: code, bubbles: true, cancelable: true } ) ); // from the page, as a real key: the station's capture listener sees it first
		let leaked = 0;
		const spy = ( e ) => { if ( /^(Arrow|Digit|Bracket|Key[ST]|Equal|Minus|Enter|Space)/.test( e.code ) ) leaked ++; };
		W.addEventListener( 'keydown', spy );
		const lit = [];
		const light0 = st.screens.pad.light.bind( st.screens.pad );
		st.screens.pad.light = ( code ) => { lit.push( code ); light0( code ); };
		const r = {};
		m.setFilter( 'all' ); m.refresh();
		const names = m.contacts().map( ( e ) => e.name ), i0 = names.indexOf( m.selected() && m.selected().name );
		key( 'ArrowDown' ); r.down = m.selected().name === names[ ( i0 + 1 ) % names.length ];
		key( 'ArrowUp' ); r.up = m.selected().name === names[ i0 ];
		key( 'Enter' ); r.plot = app.course === m.selected().name;
		key( 'Backspace' ); r.clear = ! app.course;
		key( 'Digit2' ); r.filter = m.filter === 'world';
		key( 'Digit1' );
		key( 'Equal' ); r.zoom = m.zoom === 1;
		key( 'Digit0' ); r.fit = m.zoom === 0;
		const logN = m.log.length;
		key( 'Space' ); r.scan = m.log.length > logN || m.log[ 0 ].t > Date.now() - 1000;
		key( 'KeyS' ); r.sweep = /SWEEP/.test( m.log[ 0 ].text );
		key( 'BracketRight' ); r.anom = m.acursor === 1 || m.anoms.length < 2;
		key( 'BracketLeft' );
		r.seated = c.station === 'crew:survey' && app.mode === 'cockpit' && ! c.walking; // Digit1..3 change the view elsewhere: not here
		W.removeEventListener( 'keydown', spy );
		st.screens.pad.light = light0;
		const bad = Object.entries( r ).filter( ( [ , v ] ) => ! v ).map( ( [ k ] ) => k );
		check( 'keys: seated, the real keyboard works the station ( none reach the flight keys ) and lights the pad', ! bad.length && leaked === 0 && lit.includes( 'ArrowDown' ) && lit.includes( 'Space' ), `failed ${ bad.join( ',' ) } leaked ${ leaked } lit ${ lit.length }` );

	}

	// repaint: the plot's sweep turns while seated and scanning; nothing once the walker is far
	{

		if ( c.station !== 'crew:survey' || c.walking ) { app.setWalking( false, 'crew:survey' ); await wait( 500 ); }
		const busy0 = m.busy;
		m.busy = () => true;
		let n = 0;
		const paint = sp.paint.bind( sp );
		sp.paint = ( ctx ) => { n ++; paint( ctx ); };
		await wait( 1500 );
		const seated = n;
		m.busy = busy0;
		app.setWalking( true );
		c.feet.set( 0, c.feet.y, - 1.5 ); // back by the helm
		await wait( 800 );
		n = 0;
		await wait( 1500 );
		sp.paint = paint;
		check( 'repaint: the plot\'s sweep turns while seated and scanning, the panes sleep once the walker is gone', seated >= 4 && n === 0 && ! c.crew.deck.on.survey, `seated ${ seated } / 1.5 s, away ${ n }` );

	}

	app.setWalking( false, 'crew:survey' );
	await wait( 3000 );
	check( 'cost: seated and idle, the cockpit screens cost little', c.ms < 4, c.ms.toFixed( 3 ) + ' ms' );
	app.setWalking( false, 'helm' );

}

try {

	await run();
	window.__result = { checks };

} catch ( e ) {

	window.__result = { checks, error: String( e && e.stack || e ) };

}
