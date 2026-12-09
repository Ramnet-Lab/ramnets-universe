import { Mesh, Vector3, Quaternion, Euler, Matrix4, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { createScreens } from './screens/index.js';
import { MARS, DEG, WIND_R, cockpitView, dirOf } from './layout.js';
import { screenMaterial, letterMaterial } from './CockpitMaterials.js';
import { COCKPIT_EYE } from '../ship/ShipGeometry.js';
import { buildMarsSlab, buildMarsCue, windshieldLoop } from './CockpitBuild.js';

const SCREEN_KEYS = [ 'worlds', 'nav', 'flight', 'galaxy', 'clocks', 'mars' ];
const YAW_LIM = 100 * DEG, PITCH_MIN = - 60 * DEG, PITCH_MAX = 50 * DEG;
const DRAG_RAD_PER_PX = 0.0034; // 0.2 degrees per pixel
const CLICK_SLOP = 5; // px
const UPLOAD_EVERY = 1 / 15; // s, per screen ( a screen uploads only when it repainted )
const UPLOAD_EVERY_ZOOMED = 1 / 30; // the screen being read
const ZOOM_TIME = 1.2; // s
const FILL = 0.85; // the zoomed screen fills this share of the view height
const READ_SCALE = 0.62; // css px per canvas px, at least, for a zoomed screen on a narrow view
const SEAT_NEAR = 0.12, MIN_NEAR = 0.015; // m: the seat's near plane, and its floor while zoomed
// the zoomed eye stands this far in front of the screen's plane, clear of its 1 cm bezel and of the near plane, and the
// field of view narrows to frame the screen ( a lens zoom ): coming in to a few cm put the near plane at 1.5 cm and the
// eye inside the panel's own relief
const ZOOM_DIST = 0.3;

const _v = new Vector3();
const _e = new Euler( 0, 0, 0, 'YXZ' );
const _m = new Matrix4();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _dir = new Vector3();
const _o = new Vector3();

const ease = ( k ) => k < 0.5 ? 4 * k * k * k : 1 - Math.pow( - 2 * k + 2, 3 ) / 2;

function quadGeometry( q, withColor ) {

	const hw = q.w / 2, hh = q.h / 2;
	const P = [];
	const corner = ( sx, sy ) => _v.copy( q.center ).addScaledVector( q.right, sx * hw ).addScaledVector( q.up, sy * hh ).toArray();
	// uv: ( 0, 0 ) is the top left, as in the canvas
	const tl = corner( - 1, 1 ), tr = corner( 1, 1 ), br = corner( 1, - 1 ), bl = corner( - 1, - 1 );
	P.push( ...tl, ...bl, ...br, ...tl, ...br, ...tr );
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( P ), 3 ) );
	const n = [];
	for ( let i = 0; i < 6; i ++ ) n.push( q.normal.x, q.normal.y, q.normal.z );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( n ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( [ 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0 ] ), 2 ) );
	if ( withColor ) g.setAttribute( 'color', new Float32BufferAttribute( new Float32Array( 18 ), 3 ) );
	g.userData.keepUV = true;
	return g;

}

// The first-person cockpit: the windshield cabin ( built by the Ship, see ShipGeometry ), six canvas screens drawn
// by src/cockpit/screens and uploaded to GPU textures when they repaint, Mars, the head, the pointer and the zoom.
//
//   const cockpit = new Cockpit( { ship, camera } );  shipCamera.cockpit = cockpit;
//   each frame ( cockpit mode ):  cockpit.update( dt )
//   pointer:  const { action, consumed } = cockpit.pointerDown / pointerMove / pointerUp( x, y, viewW, viewH, button )
export class Cockpit {

	constructor( { ship, camera } ) {

		this.ship = ship;
		this.camera = camera;
		this.screens = createScreens();
		this.quads = ship.cockpitQuads;
		this.active = false;

		// head: yaw / pitch ( radians, relative to the ship ), targets and smoothed values
		this.yawT = 0; this.pitchT = 0; this.yaw = 0; this.pitch = 0;
		this.eye = COCKPIT_EYE.clone(); // camera position, ship space metres ( the seat, or the zoom pose )
		this.headQuat = new Quaternion(); // camera orientation relative to the ship
		this.seatQuat = new Quaternion();

		// zoom: toward a screen along its normal, 1.2 s cubic ease
		this.zoomName = null;
		this.zoomDir = 0; // +1 going in, -1 going back, 0 at the seat
		this.zoomK = 0;
		this.zoomPos = new Vector3();
		this.zoomQuat = new Quaternion();
		this.aspect = 16 / 9;
		this.viewH = 900; // css px, from the last pointer event
		this.zoomD = 0; this.zoomPan = 0; this.zoomPanMax = 0; // zoom distance and sideways pan ( m ) of a screen wider than the view
		this.zoomTh = 1; // tan( fov / 2 ) at the zoom pose ( the seat's is cockpitView's )
		this.th = 1; // tan( fov / 2 ) for this frame's head pose, eased between the seat's and zoomTh ( see fov() )
		this.nearM = SEAT_NEAR; // the camera's near plane, ship metres: closer while a screen is zoomed ( ShipCamera reads it )

		this.down = null; // { x, y, moved }
		this.hoverName = null;
		this.cursor = 'grab';
		this.time = 0;
		this.ms = 0;

		// GPU textures, one per screen, created once and refreshed in place
		this.tex = {};
		this.meshes = {};
		this.last = {};
		for ( const k of SCREEN_KEYS ) {

			const s = this.screens[ k ];
			const t = this.tex[ k ] = new Texture( {
				label: 'cockpit ' + k, width: s.canvas.width, height: s.canvas.height, format: 'rgba8unorm-srgb',
				usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'anisoClamp',
			} );
			t.getGPU();
			this.last[ k ] = - 1;
			const q = this.quads[ k ];
			const mat = k === 'mars' ? screenMaterial( k, t, { seam: MARS.gap, width: q.w } ) : screenMaterial( k, t );
			this.meshes[ k ] = ship.addInterior( 'cockpit_screen_' + k, new Mesh( quadGeometry( q, false ), mat ) );

		}

		// MARS lettering: baked once into a small canvas ( Michroma ), amber paint on the second slab
		this._buildLettering();

		this._buildMarsSlabs();
		this._updateHead( 0 );

	}

	// Mars as four meshes instead of the ship's merged one, so two slabs can slide a few millimetres at idle
	_buildMarsSlabs() {

		const ship = this.ship;
		const merged = ship.parts.cockpit_mars;
		if ( ! merged ) { this.slabs = []; return; }
		ship.group.remove( merged );
		delete ship.parts.cockpit_mars;
		this.slabs = [ 0, 1, 2, 3 ].map( ( i ) => ship.addInterior( 'cockpit_mars_' + i, new Mesh( buildMarsSlab( i ), merged.material ) ) );
		const lamps = ship.cockpitMaterials.lamps;
		this.cueRest = ship.addInterior( 'cockpit_mars_cue_rest', new Mesh( buildMarsCue( 0.2 ), lamps ) );
		this.cueLit = ship.addInterior( 'cockpit_mars_cue_lit', new Mesh( buildMarsCue( 1 ), lamps ) );
		this.idle = { next: 6 + Math.random() * 4, t: - 1, sign: 1, a: 0, b: 3 }; // seconds to the next shift, progress of the current one

	}

	// Mars' idle: every 8 to 12 s the two outer slabs slide against each other ( up to 4 mm, eased, out and back )
	_marsIdle( dt ) {

		const m = this.idle;
		if ( ! m || ! this.slabs.length ) return;
		if ( m.t < 0 ) {

			m.next -= dt;
			if ( m.next > 0 ) return;
			m.t = 0;
			m.sign = - m.sign;

		}

		m.t += dt / 2.4;
		const k = Math.min( 1, m.t );
		const w = Math.sin( k * Math.PI ); // 0 -> 1 -> 0
		const e = w * w * ( 3 - 2 * w );
		this.slabs[ m.a ].position.y = m.sign * 0.004 * e;
		this.slabs[ m.b ].position.y = - m.sign * 0.0025 * e;
		if ( k >= 1 ) { m.t = - 1; m.next = 8 + Math.random() * 4; this.slabs[ m.a ].position.y = 0; this.slabs[ m.b ].position.y = 0; }

	}

	_buildLettering() {

		const w = 64, h = 512;
		const canvas = document.createElement( 'canvas' );
		canvas.width = w;
		canvas.height = h;
		const draw = () => {

			const c = canvas.getContext( '2d' );
			c.clearRect( 0, 0, w, h );
			c.save();
			c.translate( w / 2, h / 2 );
			c.rotate( - Math.PI / 2 );
			c.fillStyle = '#fff';
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			c.font = "400 38px 'Michroma', 'Barlow', sans-serif";
			c.letterSpacing = '18px';
			c.fillText( 'MARS', 9, 2 );
			c.restore();

		};

		draw();
		const t = this.letterTex = new Texture( { label: 'mars lettering', width: w, height: h, format: 'rgba8unorm', usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'anisoClamp' } );
		const up = () => {

			GPU.queue.copyExternalImageToTexture( { source: canvas }, { texture: t.getGPU() }, [ w, h ] );
			generateMipmaps( t );

		};

		t.getGPU();
		this._letterUpload = () => { draw(); up(); };
		this._letterPending = true;
		document.fonts?.load( "400 38px 'Michroma'" ).then( () => { this._letterPending = true; } ).catch( () => {} );

		// a strip on slab 2, lower half, reading upward
		const slabX = ( 1 - 1.5 ) * MARS.pitch;
		const c = MARS.base.clone().addScaledVector( MARS.right, slabX ).addScaledVector( MARS.normal, MARS.d / 2 + 0.0008 );
		c.y = MARS.base.y + MARS.h * ( 1 - 0.78 );
		const q = { center: c, right: MARS.right, up: new Vector3( 0, 1, 0 ), normal: MARS.normal, w: 0.056, h: 0.448 };
		this.ship.addInterior( 'cockpit_lettering', new Mesh( quadGeometry( q, true ), letterMaterial( t ) ) );

	}

	// ---- activation ---------------------------------------------------------------------------------

	setActive( on ) {

		this.active = !! on;
		if ( ! on ) {

			this.zoomName = null; this.zoomDir = 0; this.zoomK = 0; this.down = null;
			this._hover( null, 0, 0 );

		} else {

			for ( const k of SCREEN_KEYS ) { this.screens[ k ].dirty = true; this.last[ k ] = - 1; }
			this._letterPending = true;

		}

	}

	// ---- zoom ---------------------------------------------------------------------------------------

	get zoomed() {

		return this.zoomName !== null && this.zoomDir > 0;

	}

	zoomTo( name ) {

		if ( ! name || ! this.quads[ name ] ) {

			if ( this.zoomName !== null ) this.zoomDir = - 1;
			return;

		}

		// target pose: in front of the screen along its normal, the screen filling FILL of the view height
		// ( or of the width, whichever limits ). On a narrow portrait view ( a phone ) a wide screen fit to the width would print its
		// text at a few px: there it comes in closer, to at least READ_SCALE css px per canvas px ( but never past the full height ),
		// starts at its left edge and pans sideways with a drag
		const q = this.quads[ name ];
		const th = this._seatTh(); // framed as at the seat's fov, then the same view from ZOOM_DIST through a narrower one
		let d = Math.max( q.h / FILL / ( 2 * th ), q.w / 0.92 / ( 2 * th * this.aspect ) );
		const cw = this.screens[ name ].canvas.width;
		const f = this.viewH / 2 / th; // css px per metre at 1 m
		const dRead = q.w * f / ( cw * READ_SCALE ), dTall = q.h / 0.96 / ( 2 * th );
		if ( dRead < d ) d = Math.max( dRead, dTall );
		this.zoomPanMax = Math.max( 0, q.w / 2 - 0.96 * d * th * this.aspect );
		this.zoomTh = th * d / ZOOM_DIST;
		this.zoomD = d = ZOOM_DIST;
		this.zoomPan = - this.zoomPanMax;
		this.zoomPos.copy( q.center ).addScaledVector( q.normal, d ).addScaledVector( q.right, this.zoomPan );
		_m.makeBasis( q.right, q.up, q.normal );
		this.zoomQuat.setFromRotationMatrix( _m );
		this.zoomName = name;
		this.zoomDir = 1;

	}

	escape() {

		if ( this.zoomName === null || this.zoomDir < 0 ) return false;
		this.zoomTo( null );
		return true;

	}

	// ---- per frame ----------------------------------------------------------------------------------

	_seatTh() {

		return Math.tan( cockpitView( this.aspect ).fov * DEG / 2 );

	}

	// the camera's vertical fov ( degrees ) for this frame: the seat's, narrowing toward the zoom's as the eye comes in
	fov() {

		return 2 * Math.atan( this.th ) / DEG;

	}

	_updateHead( dt ) {

		const k = dt > 0 ? 1 - Math.exp( - dt * 12 ) : 1;
		this.yaw += ( this.yawT - this.yaw ) * k;
		this.pitch += ( this.pitchT - this.pitch ) * k;
		this.seatQuat.setFromEuler( _e.set( this.pitch + cockpitView( this.aspect ).pitch, this.yaw, 0 ) );
		const z = ease( this.zoomK );
		this.headQuat.copy( this.seatQuat );
		this.eye.copy( COCKPIT_EYE );
		// fov eased in log space, so the screen grows at a steady rate
		const ts = this._seatTh();
		this.th = this.zoomName !== null && z > 0 ? ts * Math.pow( this.zoomTh / ts, z ) : ts;
		if ( z > 0 ) {

			this.headQuat.slerp( this.zoomQuat, z );
			this.eye.lerp( this.zoomPos, z );

		}

		// the near plane stays at most half the eye's distance from the zoomed screen's plane ( at ZOOM_DIST it keeps the seat's )
		const q = this.zoomName !== null && this.zoomK > 0 ? this.quads[ this.zoomName ] : null;
		this.nearM = q ? Math.max( MIN_NEAR, Math.min( SEAT_NEAR, 0.5 * _v.copy( this.eye ).sub( q.center ).dot( q.normal ) ) ) : SEAT_NEAR;

	}

	update( dt ) {

		if ( ! this.active ) return;
		this.time += dt;
		if ( this.camera.aspect ) this.aspect = this.camera.aspect;

		if ( this.zoomDir !== 0 ) {

			this.zoomK = Math.min( 1, Math.max( 0, this.zoomK + this.zoomDir * dt / ZOOM_TIME ) );
			if ( this.zoomDir < 0 && this.zoomK <= 0 ) { this.zoomName = null; this.zoomDir = 0; }

		}

		this._updateHead( dt );
		this._marsIdle( dt );
		if ( this.cueLit ) {

			const m = this.screens.mars, lit = m.talk > 0 && m.blink;
			this.cueLit.visible = lit;
			this.cueRest.visible = ! lit;

		}

		const t0 = performance.now();
		for ( const k of SCREEN_KEYS ) {

			const s = this.screens[ k ];
			s.update( dt );
			const gap = k === this.zoomName ? UPLOAD_EVERY_ZOOMED : UPLOAD_EVERY;
			if ( this.time - this.last[ k ] < gap && this.last[ k ] >= 0 ) continue;
			if ( ! s.draw() ) continue;
			this.last[ k ] = this.time;
			GPU.queue.copyExternalImageToTexture( { source: s.canvas }, { texture: this.tex[ k ].getGPU() }, [ s.canvas.width, s.canvas.height ] );
			generateMipmaps( this.tex[ k ] );

		}

		if ( this._letterPending ) { this._letterPending = false; this._letterUpload(); }
		this.ms += ( performance.now() - t0 - this.ms ) * 0.05; // smoothed ms per frame: the screens' paints and uploads

	}

	// the windshield opening on screen ( CSS px, [ x0, y0, x1, y1, ... ] into out ), for the camera's fov, this head pose and the
	// eye ( which moves up to a metre toward a zoomed screen ); points behind the eye are pushed far out along their direction
	windowPolygon( w, h, fov, out = [] ) {

		const loop = this._win || ( this._win = windshieldLoop( 72 ).map( ( p ) => dirOf( p[ 0 ], p[ 1 ] ).multiplyScalar( WIND_R ) ) );
		const f = ( h / 2 ) / Math.tan( fov * DEG / 2 );
		_q.copy( this.headQuat ).invert();
		out.length = 0;
		for ( const d of loop ) {

			_v.copy( d ).sub( this.eye ).applyQuaternion( _q );
			const z = Math.min( _v.z, - 0.02 );
			out.push( w / 2 + _v.x / - z * f, h / 2 - _v.y / - z * f );

		}

		return out;

	}

	// A patch of the windshield glass for the holo card ( a combiner HUD ): the rect ( left, top, width, height, CSS px ) as seen
	// from the seat looking straight ahead, laid on the glass WIND_R in front of the eye and facing it, then projected for the
	// current head pose. Its four corners ( top left, top right, bottom right, bottom left ) go into out, or null when one is
	// behind the eye. Fixed in the craft: the card stays on the glass while the head turns.
	glassQuad( x, y, wPx, hPx, w, h, fov, out = [] ) {

		const th = Math.tan( fov * DEG / 2 ), f = ( h / 2 ) / th, a = w / h;
		_q.setFromEuler( _e.set( cockpitView( a ).pitch, 0, 0 ) ); // the seat, looking ahead
		const cx = x + wPx / 2, cy = y + hPx / 2;
		_dir.set( ( cx / w * 2 - 1 ) * th * a, ( 1 - cy / h * 2 ) * th, - 1 ).normalize().multiplyScalar( WIND_R );
		const m = - _dir.z / f; // metres per CSS px at the patch
		_q2.copy( this.headQuat ).invert();
		out.length = 0;
		for ( let k = 0; k < 4; k ++ ) {

			const sx = k === 1 || k === 2 ? 1 : - 1, sy = k >= 2 ? - 1 : 1;
			_v.set( _dir.x + sx * wPx / 2 * m, _dir.y + sy * hPx / 2 * m, _dir.z ).applyQuaternion( _q ).add( COCKPIT_EYE ).sub( this.eye ).applyQuaternion( _q2 );
			if ( _v.z > - 0.05 ) return null;
			out.push( w / 2 + _v.x / - _v.z * f, h / 2 - _v.y / - _v.z * f );

		}

		return out;

	}

	// a screen's centre in CSS px for this head pose, or null when it is behind the eye or off the view ( tests and shots )
	screenCenter( name, w, h ) {

		const q = this.quads[ name ];
		if ( ! q ) return null;
		const f = ( h / 2 ) / this.th;
		_q.copy( this.headQuat ).invert();
		_v.copy( q.center ).sub( this.eye ).applyQuaternion( _q );
		if ( _v.z > - 1e-3 ) return null;
		const x = w / 2 + _v.x / - _v.z * f, y = h / 2 - _v.y / - _v.z * f;
		return x >= 0 && x <= w && y >= 0 && y <= h ? [ x, y ] : null;

	}

	// ---- picking ------------------------------------------------------------------------------------

	// ray through the pointer, ship space ( origin = the camera, direction unit )
	_ray( x, y, w, h ) {

		this.aspect = w / h;
		this.viewH = h;
		const th = this.th;
		_dir.set( ( x / w * 2 - 1 ) * th * this.aspect, ( 1 - y / h * 2 ) * th, - 1 ).normalize().applyQuaternion( this.headQuat );
		_o.copy( this.eye );

	}

	// nearest screen under the ray, with ( u, v ) from the top left; Mars' body counts as the 'mars' screen
	_pick( x, y, w, h ) {

		this._ray( x, y, w, h );
		let best = null, bt = 1e9;
		for ( const k of SCREEN_KEYS ) {

			const q = this.quads[ k ];
			const dn = _dir.dot( q.normal );
			if ( dn >= - 1e-4 ) continue;
			const t = _v.copy( q.center ).sub( _o ).dot( q.normal ) / dn;
			if ( t <= 0 || t >= bt ) continue;
			_v.copy( _o ).addScaledVector( _dir, t ).sub( q.center );
			const lx = _v.dot( q.right ), ly = _v.dot( q.up );
			if ( Math.abs( lx ) > q.w / 2 || Math.abs( ly ) > q.h / 2 ) continue;
			bt = t;
			best = { name: k, u: lx / q.w + 0.5, v: 0.5 - ly / q.h, t, body: false };

		}

		// Mars' body: the front plane of the four slabs
		{

			const dn = _dir.dot( MARS.normal );
			if ( dn < - 1e-4 ) {

				_v.copy( MARS.base ).addScaledVector( MARS.normal, MARS.d / 2 );
				const t = _v.sub( _o ).dot( MARS.normal ) / dn;
				if ( t > 0 && t < bt ) {

					_v.copy( _o ).addScaledVector( _dir, t ).sub( MARS.base );
					const lx = _v.dot( MARS.right ), ly = _v.y;
					if ( Math.abs( lx ) <= MARS.pitch * 2 && ly >= 0 && ly <= MARS.h ) best = { name: 'mars', u: - 1, v: - 1, t, body: true };

				}

			}

		}

		return best;

	}

	_hover( name, u, v ) {

		if ( this.hoverName && this.hoverName !== name ) this.screens[ this.hoverName ].hover( - 1, - 1 );
		this.hoverName = name;
		if ( name ) this.screens[ name ].hover( u, v );

	}

	pointerDown( x, y, w, h, button = 0 ) {

		if ( ! this.active || button !== 0 ) return { action: null, consumed: false };
		this.down = { x, y, px: x, py: y, moved: 0 };
		return { action: null, consumed: true };

	}

	pointerMove( x, y, w, h ) {

		if ( ! this.active ) return { action: null, consumed: false, cursor: '' };
		const d = this.down;
		if ( d ) {

			d.moved = Math.max( d.moved, Math.hypot( x - d.x, y - d.y ) );
			if ( this.zoomName && this.zoomDir > 0 && this.zoomPanMax > 0 && d.moved >= 3 ) {

				// a zoomed screen wider than the view: drag pans along it ( the content follows the finger )
				const q = this.quads[ this.zoomName ];
				const mpp = this.zoomD * 2 * this.zoomTh / h;
				this.zoomPan = Math.min( this.zoomPanMax, Math.max( - this.zoomPanMax, this.zoomPan - ( x - d.px ) * mpp ) );
				this.zoomPos.copy( q.center ).addScaledVector( q.normal, this.zoomD ).addScaledVector( q.right, this.zoomPan );

			}

			if ( ! this.zoomName && d.moved >= 3 ) {

				// grab the view: dragging right turns the head left, like a panorama
				this.yawT = Math.min( YAW_LIM, Math.max( - YAW_LIM, this.yawT - ( x - d.px ) * DRAG_RAD_PER_PX ) );
				this.pitchT = Math.min( PITCH_MAX, Math.max( PITCH_MIN, this.pitchT + ( y - d.py ) * DRAG_RAD_PER_PX ) );

			}

			d.px = x; d.py = y;
			this.cursor = this.zoomName ? 'default' : 'grabbing';
			return { action: null, consumed: true, cursor: this.cursor };

		}

		const hit = this._pick( x, y, w, h );
		if ( hit && ! hit.body ) this._hover( hit.name, hit.u, hit.v ); else this._hover( null, 0, 0 );
		this.cursor = hit ? 'pointer' : this.zoomName ? 'default' : 'grab';
		return { action: null, consumed: true, cursor: this.cursor };

	}

	pointerUp( x, y, w, h, button = 0 ) {

		const d = this.down;
		this.down = null;
		if ( ! this.active || ! d || button !== 0 ) return { action: null, consumed: !! d };
		if ( d.moved >= CLICK_SLOP ) return { action: null, consumed: true };

		const hit = this._pick( x, y, w, h );
		if ( ! hit ) {

			// empty: a click on no screen with the view at the seat, which the App passes through the windshield to the planets
			if ( this.zoomName ) { this.zoomTo( null ); return { action: null, consumed: true }; }
			return { action: null, consumed: true, empty: true };

		}

		if ( ! hit.body ) {

			const action = this.screens[ hit.name ].hit( hit.u, hit.v );
			if ( action ) return { action, consumed: true };

		}

		if ( this.zoomName !== hit.name || this.zoomDir < 0 ) this.zoomTo( hit.name );
		return { action: null, consumed: true };

	}

	// wheel over the worlds screen scrolls it
	wheel( x, y, dy, w, h ) {

		if ( ! this.active ) return false;
		const hit = this._pick( x, y, w, h );
		if ( ! hit || hit.name !== 'worlds' ) return false;
		this.screens.worlds.wheel( dy );
		return true;

	}

}

void _q;
