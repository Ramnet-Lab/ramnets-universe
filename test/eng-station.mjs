// The engineering station's holo desk in node ( node test/eng-station.mjs ): its config against the crew desk's clearances, every
// pad key and real key against a mocked app, the panes' clickable toggles and trends, painting every surface, and the station
// staying idle while nobody is near. A stub 2D context stands in for the canvas. Exit code 1 on a failure.

// ---- a canvas stub: every 2D call is accepted, text measures at 0.6 em a character
class Ctx2D {

	constructor() { this.font = '10px x'; this.calls = 0; }
	measureText( s ) { const m = /(\d+(?:\.\d+)?)px/.exec( this.font ); return { width: String( s ).length * ( m ? Number( m[ 1 ] ) : 10 ) * 0.6 }; }
	setLineDash() { this.calls ++; }

}
globalThis.OffscreenCanvas = class { constructor( w, h ) { this.width = w; this.height = h; } getContext() { return new Proxy( new Ctx2D(), { get: ( t, k ) => k in t ? t[ k ] : () => { t.calls ++; }, set: ( t, k, v ) => { t[ k ] = v; return true; } } ); } };

const { config, EngineeringStation, PAD_KEYS, TRENDS, KEY_ACTIONS } = await import( '../src/cockpit/stations/EngineeringScreen.js' );
const { WARP_LEVELS } = await import( '../src/flight/ShipFlight.js' );

let fails = 0;
const check = ( name, pass, detail = '' ) => { console.log( `${ pass ? 'PASS' : 'FAIL' } ${ name }${ pass ? '' : '  ' + detail }` ); if ( ! pass ) fails ++; };

function mockApp() {

	const app = {
		fps: 58, gpuMs: 9.2, renderScale: 0.85, autoWarp: false, holoOn: true, labels: false, warp: 1, warpLevel: 1,
		flight: { dtdtau: 1.004 }, cabinLights: { active: 6, max: 12 }, ship: { doors: { open: [ 0, 1, 0, 0.4, 0, 0, 0.7 ] } }, orbit: { view: { autopilot: { kind: 'orbit' } } },
		cockpit: { keys: [ 'nav', 'sci_spectrum', 'crew_eng' ], scienceNear: false, crew: { isNear: ( k ) => k === 'eng' } },
		_ckFeed: { flightQ: { speedC: 0.12, radiusM: 30, rHorizon: 3, tideGPerM: 0.02, hull: 'OK', spin: 0.6, proximity: 0.3, status: 'FLYING', target: 'Vega', targetDist: 12, throttle: 0.5, firing: true } },
		setHolo( on ) { this.holoOn = on; }, setLabels( on ) { this.labels = on; },
	};
	app.timeWarp = { set( x ) { let L = 1; for ( const w of WARP_LEVELS ) if ( w <= x ) L = w; app.warpLevel = L; return L; } };
	return app;

}

// ---- config: the contract's fields and the bay's clearances ( seated eye, desk top 0.68 below it, its front 0.54 ahead, bulkhead 1.44 ahead )
{

	const D = Math.PI / 180, DESK = - 0.68, FRONT = 0.575, WALL = 1.44, BAY = 1.3;
	const box = ( p ) => {

		const h = p.w * p.canvas[ 1 ] / p.canvas[ 0 ], t = p.yaw * D, cx = p.dist * Math.sin( t ), cz = p.dist * Math.cos( t ), cy = p.dist * Math.tan( p.elev * D );
		const rx = Math.cos( t ), rz = - Math.sin( t ); // the pane's right, in ( x right, z forward )
		const ends = [ - 1, 1 ].map( ( s ) => [ cx + s * rx * p.w / 2, cz + s * rz * p.w / 2 ] );
		return { h, cy, bottom: cy - h / 2, ends, angles: ends.map( ( [ x, z ] ) => Math.atan2( x, z ) / D ) };

	};
	const ids = config.panes.map( ( p ) => p.id );
	check( 'config: panes main and bus, a pad, the contract fields', ids.join() === 'main,bus' && config.panes.every( ( p ) => p.canvas && p.w > 0 && 'yaw' in p && 'elev' in p && p.dist > 0 ) && config.pad.canvas && config.pad.reach > 0, JSON.stringify( config ) );
	for ( const p of config.panes ) {

		const b = box( p );
		check( `config: ${ p.id } pane clears the desk top by 0.08 m`, b.bottom - DESK >= 0.08, ( b.bottom - DESK ).toFixed( 3 ) );
		check( `config: ${ p.id } pane stays inside the bay and short of the bulkhead`, b.ends.every( ( [ x, z ] ) => Math.abs( x ) <= BAY && z <= WALL - 0.05 ), JSON.stringify( b.ends ) );

	}
	const [ m, s ] = config.panes.map( box );
	check( 'config: the bus pane sits clear of the main pane from the eye', Math.min( ...s.angles ) > Math.max( ...m.angles ), `${ m.angles } ${ s.angles }` );
	const pd = config.pad.w * config.pad.canvas[ 1 ] / config.pad.canvas[ 0 ];
	check( 'config: the pad lies on the desk top, behind its front edge and short of the bulkhead', config.pad.reach - pd / 2 >= FRONT && config.pad.reach + pd / 2 <= WALL - 0.05, `${ config.pad.reach } ±${ pd / 2 }` );
	check( 'config: the main pane reads from the seat ( lettering at least 18 px of a 1536 px canvas 1.5 m wide at under a metre )', config.panes[ 0 ].dist <= 1.1 && config.panes[ 0 ].canvas[ 0 ] / config.panes[ 0 ].w <= 1100 );

}

// ---- the crew desk framework's own clearance check at the engineering position
{

	const { checkConfig } = await import( '../src/cockpit/Stations.js' );
	const { STATIONS } = await import( '../src/cockpit/layout.js' );
	const bad = checkConfig( STATIONS.list.find( ( s ) => s.key === 'eng' ), config );
	check( 'config: Stations.checkConfig finds nothing at the engineering position', ! bad.length, bad.join( '; ' ) );

}

// ---- the pad's layout: every key inside the pad, none overlapping
{

	const [ W, H ] = config.pad.canvas;
	check( 'pad: every key inside the projected field', PAD_KEYS.every( ( k ) => k.x >= 10 && k.y >= 8 && k.x + k.w <= W - 10 && k.y + k.h <= H - 8 ), PAD_KEYS.filter( ( k ) => k.x + k.w > W - 10 || k.y + k.h > H - 8 ).map( ( k ) => k.code ).join() );
	const over = [];
	for ( let i = 0; i < PAD_KEYS.length; i ++ ) for ( let j = i + 1; j < PAD_KEYS.length; j ++ ) {

		const a = PAD_KEYS[ i ], b = PAD_KEYS[ j ];
		if ( a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h ) over.push( a.code + '/' + b.code );

	}
	check( 'pad: no two keys overlap', ! over.length, over.join() );
	check( 'pad: codes unique, a key per toggle, warp notch and trend', new Set( PAD_KEYS.map( ( k ) => k.code ) ).size === PAD_KEYS.length && PAD_KEYS.filter( ( k ) => k.notch != null ).length === WARP_LEVELS.length && PAD_KEYS.filter( ( k ) => k.trend != null ).length === TRENDS.length );

}

// ---- every pad key acts
{

	const app = mockApp(), st = new EngineeringStation( { app } ), pad = st.screens.pad;
	st.setActive( true );
	const [ W, H ] = config.pad.canvas;
	const tap = ( code ) => { const k = PAD_KEYS.find( ( q ) => q.code === code ); return pad.hit( ( k.x + k.w / 2 ) / W, ( k.y + k.h / 2 ) / H ); };
	let a = tap( 'KeyQ' );
	check( 'pad: AUTO WARP toggles app.autoWarp', app.autoWarp === true && a.op === 'autowarp' && tap( 'KeyQ' ) && app.autoWarp === false );
	a = tap( 'KeyW' );
	check( 'pad: HUD toggles through setHolo', app.holoOn === false && a.op === 'hud' );
	a = tap( 'KeyE' );
	check( 'pad: LABELS toggles through setLabels', app.labels === true && a.op === 'labels' );
	const lv = [];
	WARP_LEVELS.forEach( ( w, i ) => { tap( 'Warp' + i ); lv.push( app.warpLevel ); } );
	check( 'pad: every warp notch sets its level', lv.join() === WARP_LEVELS.join(), lv.join() );
	tap( 'ArrowLeft' );
	check( 'pad: ◀ steps the warp down', app.warpLevel === WARP_LEVELS[ WARP_LEVELS.length - 2 ], app.warpLevel );
	tap( 'ArrowRight' ); tap( 'ArrowRight' );
	check( 'pad: ▶ steps it up and holds at the top', app.warpLevel === WARP_LEVELS[ WARP_LEVELS.length - 1 ], app.warpLevel );
	app.warpLevel = 1; tap( 'ArrowLeft' );
	check( 'pad: ◀ holds at ×1', app.warpLevel === 1 );
	const tr = [];
	TRENDS.forEach( ( t, i ) => { tap( 'Digit' + ( i + 1 ) ); tr.push( st.model.trend ); } );
	check( 'pad: every trend key selects its trend', tr.join() === TRENDS.map( ( t, i ) => i ).join() );
	check( 'pad: a tap between keys still answers ( no zoom )', pad.hit( 0.99, 0.99 ) !== null );
	check( 'pad: a tapped key glows', pad.lit.has( 'Digit6' ) );

}

// ---- the real keyboard while seated
{

	const app = mockApp(), st = new EngineeringStation( { app } );
	st.setActive( true );
	const k = ( code, mods = {} ) => st.key( { code, ...mods } );
	check( 'keys: Q W E switch auto warp, HUD, labels', k( 'KeyQ' ) && app.autoWarp && k( 'KeyW' ) && ! app.holoOn && k( 'KeyE' ) && app.labels );
	check( 'keys: 1-6 pick the trend', TRENDS.every( ( t, i ) => k( 'Digit' + ( i + 1 ) ) && st.model.trend === i ) );
	st.model.trend = 0;
	check( 'keys: ▲ ▼ cycle the trend round', k( 'ArrowUp' ) && st.model.trend === TRENDS.length - 1 && k( 'ArrowDown' ) && st.model.trend === 0 );
	check( 'keys: ◀ ▶ step the warp', k( 'ArrowRight' ) && app.warpLevel === 2 && k( 'ArrowLeft' ) && app.warpLevel === 1 );
	check( 'keys: other keys and Ctrl / Cmd / Alt combos pass through', ! k( 'KeyZ' ) && ! k( 'Escape' ) && ! k( 'F5' ) && ! k( 'KeyQ', { ctrlKey: true } ) && ! k( 'KeyW', { metaKey: true } ) && ! k( 'Digit1', { altKey: true } ) );
	check( 'keys: every action key has a pad legend or is an arrow', Object.keys( KEY_ACTIONS ).every( ( c ) => PAD_KEYS.some( ( p ) => p.code === c ) || /^Arrow/.test( c ) ) );

}

// ---- the panes: paint, toggles and trend tabs clickable
{

	const app = mockApp(), st = new EngineeringStation( { app } );
	st.setActive( true );
	const { main, bus, pad } = st.screens;
	for ( let i = 0; i < 4; i ++ ) main.update( 0.5 );
	let ok = true, err = '';
	for ( const [ n, s ] of Object.entries( st.screens ) ) try { s.dirty = true; if ( ! s.draw() ) { ok = false; err += n + ' did not paint; '; } } catch ( e ) { ok = false; err += n + ': ' + e.message + '; '; }
	check( 'panes: main, bus and pad all paint', ok, err );
	check( 'panes: the model kept history while active', st.model.hist.frame.length === 4 && Math.abs( st.model.hist.frame[ 0 ] - 1000 / 58 ) < 1e-9 );
	const r = st.model.read();
	check( 'model: the bus reads the drive, warp, screens, lights and HUD', r.bus.map( ( b ) => b.id ).join() === 'drive,warp,screens,lights,hud' && r.bus[ 2 ].value === '2 / 3 live' && r.bus[ 3 ].k === 0.5 && r.bus[ 0 ].value === 'FIRING 50%', JSON.stringify( r.bus ) );
	check( 'model: hull, dilation, proximity ( in horizon radii ) and the doors', r.hull === 'OK' && r.dil === 1.004 && r.rH === 10 && r.doors.length === 7 && r.doors[ 1 ].open === 1 && r.doors[ 6 ].name === 'GALLEY' && r.doors[ 6 ].open === 0.7 );
	const center = ( s, id ) => { const h = s.hits.find( ( q ) => q.id === id ); return h ? [ ( h.x + h.w / 2 ) / s.width, ( h.y + h.h / 2 ) / s.height ] : null; };
	const at = center( main, 'tg:warp' );
	check( 'main: the AUTO WARP chip toggles', at && main.hit( ...at ).op === 'autowarp' && app.autoWarp );
	const hu = center( main, 'tg:hud' ), la = center( main, 'tg:labels' );
	check( 'main: HUD and LABELS chips toggle', hu && la && main.hit( ...hu ).op === 'hud' && main.hit( ...la ).op === 'labels' && ! app.holoOn && app.labels );
	const tabs = TRENDS.map( ( t, i ) => center( main, 'trend:' + i ) );
	check( 'main: every trend tab selects its trend', tabs.every( ( p, i ) => p && main.hit( ...p ).op === 'trend' && st.model.trend === i ) );
	check( 'main: empty space answers null ( a click there may zoom )', main.hit( 0.5, 0.45 ) === null );
	main.draw(); bus.dirty = true; bus.draw();
	const bh = center( bus, 'bus:hud' );
	check( 'bus: the HOLO HUD row switches the HUD', bh && bus.hit( ...bh ).op === 'hud' && app.holoOn );
	const bw = center( bus, 'bus:warp' );
	check( 'bus: the TIME WARP row switches auto warp', bw && bus.hit( ...bw ).op === 'autowarp' );
	main.hover( ...tabs[ 2 ] );
	check( 'main: hover marks the region and repaints', main.hoverId === 'trend:2' && main.dirty );
	pad.hover( 0.05, 0.2 );
	check( 'pad: hover finds the key', pad.hoverId === 'KeyQ' );

}

// ---- idle: nothing ticks or repaints away from the station
{

	const app = mockApp(), st = new EngineeringStation( { app } );
	for ( const s of Object.values( st.screens ) ) { s.dirty = true; s.draw(); }
	for ( let i = 0; i < 10; i ++ ) { st.screens.main.update( 0.5 ); st.screens.bus.update( 0.5 ); st.screens.pad.update( 0.5 ); }
	app.autoWarp = true;
	st.screens.pad.update( 0.1 );
	check( 'idle: no samples, no repaints while not active', st.model.hist.frame.length === 0 && Object.values( st.screens ).every( ( s ) => ! s.dirty ) );
	st.setActive( true );
	check( 'idle: waking marks every surface for a picture', Object.values( st.screens ).every( ( s ) => s.dirty ) );
	st.screens.main.update( 0.01 );
	check( 'idle: a sample at once on waking', st.model.hist.frame.length === 1 );

}

console.log( fails ? `${ fails } FAILED` : 'all passed' );
process.exit( fails ? 1 : 0 );
