import { Color, CylinderGeometry, Euler, Group, Mesh, Quaternion, SphereGeometry, Vector3 } from '../engine/index.js';
import { Material } from '../engine/render/Material.js';

// Bits in the xr-standard Gamepad.buttons array.
const TRIGGER = 1 << 0, GRIP = 1 << 1, STICK = 1 << 3, PRIMARY = 1 << 4, SECONDARY = 1 << 5;
const DEAD = 0.16, SNAP = 0.72, REARM = 0.24, TURN = Math.PI / 6;
const SCROLL_INTERVAL = 0.08, SCROLL_REACH = 5; // metres, including the far end of the lounge sofa
const UP = new Vector3( 0, 1, 0 ), angles = new Euler( 0, 0, 0, 'YXZ' );
const aim = new Vector3();

function axis( value ) {

	const a = Math.min( 1, Math.abs( value ) );
	return a <= DEAD ? 0 : Math.sign( value ) * ( a - DEAD ) / ( 1 - DEAD );

}

class Hand {

	constructor( side ) {

		this.side = side;
		this.origin = new Vector3(); this.dir = new Vector3();
		this.lastOrigin = new Vector3(); this.lastDir = new Vector3();
		this.grip = new Vector3(); this.quat = new Quaternion();
		this.reset();

	}

	reset() {

		this.source = null;
		this.buttons = this.pressed = this.released = this.initialButtons = 0;
		this.x = this.y = this.snap = 0;
		this.armed = true;
		this.hit = this.rayPose = this.gripPose = null;
		this.tracked = this.gripped = this.scrolling = this.canScroll = this.wasOver = false;
		this.wall = Infinity;

	}

	read( source, xr, poses ) {

		// A replacement source starts with its own edges and snap latch.
		const changed = source !== this.source;
		if ( changed ) this.reset();
		this.source = source;
		const pad = source?.gamepad, rawX = pad?.axes[ 2 ] || 0, rawY = pad?.axes[ 3 ] || 0;
		this.wasOver = !! this.hit;
		this.x = axis( rawX ); this.y = axis( rawY );
		let bits = 0;
		if ( pad ) for ( let i = 0; i < 6; i ++ ) if ( pad.buttons[ i ]?.pressed ) bits |= 1 << i;
		if ( changed ) { this.buttons = this.initialButtons = bits; this.armed = false; }
		this.pressed = bits & ~ this.buttons;
		this.released = this.buttons & ~ bits & ~ this.initialButtons;
		this.initialButtons &= bits;
		this.buttons = bits;
		this.snap = 0;
		if ( Math.hypot( rawX, rawY ) < REARM ) this.armed = true;
		if ( this.armed && Math.abs( rawX ) >= SNAP ) { this.snap = - Math.sign( rawX ) * TURN; this.armed = false; }
		this.rayPose = poses && source?.targetRaySpace && xr.frame.getPose( source.targetRaySpace, xr.refSpace );
		this.gripPose = poses && source?.gripSpace && xr.frame.getPose( source.gripSpace, xr.refSpace );

	}

	locate( xr, cockpit, table, live, rigMoved = false ) {

		const wasTracked = this.tracked;
		this.tracked = !! this.rayPose && xr.poseToWorld( this.rayPose, this.origin, this.dir ) !== false;
		this.gripped = !! this.gripPose && xr.poseToWorld( this.gripPose, this.grip, aim, this.quat ) !== false;
		this.hit = null;
		this.usable = this.canScroll = false;
		this.wall = Infinity;
		if ( ! this.tracked ) return;
		this.wall = cockpit.wallDistance( this.origin, this.dir );
		if ( ! live ) return;
		// A deliberate aim can take hover from the other hand. Ignore tracking jitter
		// and motion of the rig itself ( a walk or snap moves both lasers together ).
		this.aimMoved = wasTracked && ! rigMoved && ( this.origin.distanceToSquared( this.lastOrigin ) > 0.015 ** 2 || this.dir.dot( this.lastDir ) < 0.9994 );
		if ( ! wasTracked || rigMoved || this.aimMoved ) { this.lastOrigin.copy( this.origin ); this.lastDir.copy( this.dir ); }
		const screen = cockpit.pickRay( this.origin, this.dir, cockpit.viewH, this.wall );
		const chart = table?.pickRay( cockpit, this.origin, this.dir, this.wall );
		this.hit = chart && ( ! screen || chart.t < screen.t ) ? chart : screen;
		this.usable = !! this.hit && ! this.hit.scrim;
		if ( this.hit?.kind === 'button' ) this.usable = !! table.btn.get( this.hit.id )?.on;
		if ( this.hit?.kind === 'bill' ) this.usable = this.hit.on;
		if ( cockpit.walking ? this.side === 'right' && this.hit?.t <= SCROLL_REACH : cockpit.station !== 'helm' ) {

			this.canScroll = !! this.hit?.kind || cockpit.canScrollHit( this.hit );

		}

	}

	draw( group ) {

		if ( ! this.model && ! this.tracked && ! this.gripped ) return;
		if ( ! this.model ) {

			// ScreenOverlay treats depth within 1.5% of a pane as part of its lettering.
			// Pull the beam toward each eye along its sight line so its dot stays on that pixel.
			const light = new Material( { name: 'controller laser', lit: false, receiveShadows: false,
				vertex: 'v.worldOffset = ( frame.cameraPos - ( v.model * vec4f( v.position, 1.0 ) ).xyz ) * 0.02;' } );
			const shell = new Material( { name: 'controller grip', color: new Color( 0.17, 0.24, 0.3 ), roughness: 0.65, emissive: new Color( 0.045, 0.07, 0.09 ), receiveShadows: false } );
			const beam = new Mesh( new CylinderGeometry( 0.0016, 0.0016, 1, 6 ), light );
			const sphere = new SphereGeometry( 1, 12, 8 ), dot = new Mesh( sphere, light ), grip = new Mesh( sphere, shell );
			dot.scale.setScalar( 0.008 ); grip.scale.set( 0.033, 0.048, 0.062 );
			for ( const [ name, mesh ] of [ [ 'laser', beam ], [ 'dot', dot ], [ 'grip', grip ] ] ) {

				mesh.name = this.side + ' controller ' + name;
				mesh.castShadow = false; mesh.frustumCulled = false;
				group.add( mesh );

			}
			this.model = { beam, dot, grip, light };

		}
		const { beam, dot, grip, light } = this.model;
		grip.visible = this.gripped;
		if ( this.gripped ) { grip.position.copy( this.grip ); grip.quaternion.copy( this.quat ); }
		beam.visible = this.tracked;
		dot.visible = this.tracked && ( !! this.hit || Number.isFinite( this.wall ) );
		if ( ! this.tracked ) return;
		const length = Math.max( 0.003, this.hit?.t ?? ( Number.isFinite( this.wall ) ? this.wall : 1.5 ) );
		beam.position.copy( this.origin ).addScaledVector( this.dir, length / 2 );
		beam.quaternion.setFromUnitVectors( UP, this.dir );
		beam.scale.y = length;
		if ( dot.visible ) dot.position.copy( this.origin ).addScaledVector( this.dir, Math.max( 0, length - 0.003 ) );
		if ( this.usable ) light.color.setRGB( 0.22, 1.5, 1.9 ); else light.color.setRGB( 0.034, 0.1, 0.13 );

	}

	pulse() {

		const pad = this.source?.gamepad;
		const motor = pad?.hapticActuators?.[ 0 ] || pad?.vibrationActuator;
		if ( motor?.pulse ) motor.pulse( 0.35, 22 )?.catch?.( () => {} );
		else motor?.playEffect?.( 'dual-rumble', { duration: 22, weakMagnitude: 0.35, strongMagnitude: 0 } )?.catch?.( () => {} );

	}

}

export class XRControls {

	constructor( app ) {

		this.app = app;
		this.left = new Hand( 'left' ); this.right = new Hand( 'right' );
		this.hands = [ this.left, this.right ];
		this.models = new Group();
		this.eye = new Vector3(); this.facing = new Quaternion();
		this.axes = { throttle: 0, roll: 0, pitch: 0, yaw: 0, afterburner: false };
		this.cockpit = this.table = this.pointer = this.capture = null;
		this.run = false;
		app.xr.addEventListener( 'end', () => this.end() );

	}

	_cancelPointer() {

		if ( this.cockpit?.down?.ray ) this.cockpit.down = null;
		if ( this.table ) {

			if ( this.table.down?.ray ) this.table.down = null;
			this.table.gripDrag = this.table.rayHover = null;

		}
		this.cockpit?.pointerLeave();
		this.cockpit?.viewer.hover( null );
		if ( this.pointer ) this.pointer.scrolling = false;
		this.capture = null;
		this.scrollIn = 0;

	}

	_setCockpit( cockpit ) {

		if ( cockpit === this.cockpit ) return;
		if ( this.lasers ) this._cancelPointer();
		if ( this.cockpit ) {

			const c = this.cockpit;
			c.xrRig = null;
			if ( this.zoom && c.active && ! c.walking && c.station === this.zoom.station ) Object.assign( c, this.zoom );
			c._updateHead( 0 );

		}
		this.models.removeFromParent();
		this.cockpit = cockpit;
		this.pointer = this.table = this.zoom = null;
		this.lasers = !! cockpit && this.app.shipChoice.current === 'asterline';
		if ( cockpit ) {

			if ( cockpit.zoomName != null ) this.zoom = { station: cockpit.station, zoomName: cockpit.zoomName, zoomDir: cockpit.zoomDir, zoomK: cockpit.zoomK };
			cockpit.zoomName = null; cockpit.zoomDir = cockpit.zoomK = 0;
			cockpit.xrRig = this.app.xr;
			cockpit._updateHead( 0 );
			if ( this.lasers ) {

				cockpit.ship.group.add( this.models );
				if ( cockpit.ship === this.app.holoTable?.ship ) this.table = this.app.holoTable;

			} else this._levelRanger();

		}

	}

	end() {

		this._setCockpit( null );
		if ( this.talking ) this.app.marsTalkKey?.( 'X', false );
		this.talking = false;
		for ( const hand of this.hands ) hand.reset();
		this.pointer = this.flight = null;
		this.forward = this.strafe = 0;
		this.run = false;

	}

	update( dt ) {

		const a = this.app, xr = a.xr, l = this.left, r = this.right;
		this.forward = this.strafe = 0; this.flight = null;
		this._setCockpit( a.mode === 'cockpit' && a.cockpit?.active ? a.cockpit : null );
		const c = this.cockpit;
		let left = null, right = null;
		if ( xr.frame ) for ( const source of xr.inputSources() ) {

			if ( source.gamepad?.mapping !== 'xr-standard' ) continue;
			if ( source.handedness === 'left' ) left = source;
			if ( source.handedness === 'right' ) right = source;

		}
		if ( this.pointer?.source && this.pointer.source !== ( this.pointer === l ? left : right ) ) { this._cancelPointer(); this.pointer = null; }
		if ( l.source !== left && this.talking ) { a.marsTalkKey?.( 'X', false ); this.talking = false; }
		l.read( left, xr, this.lasers ); r.read( right, xr, this.lasers );
		if ( r.pressed & STICK ) xr.recenter();
		const asterline = a.shipChoice.current === 'asterline';
		if ( asterline && ( l.pressed & SECONDARY ) ) a.xrPanels?.toggleMenu();
		if ( ( r.pressed & SECONDARY ) && ! ( asterline && a.xrPanels?.closeMenu() ) ) a.input.back();
		if ( l.pressed & PRIMARY ) { a.marsTalkKey?.( 'X', true ); this.talking = true; }
		if ( l.released & PRIMARY ) { a.marsTalkKey?.( 'X', false ); this.talking = false; }
		if ( ! c ) return;
		const live = a.input.enabled && ! a.nav.map.active;
		if ( ! this.lasers ) this._levelRanger();
		if ( live && ( r.pressed & PRIMARY ) && ! this.capture && ! c.down && ! this.table?.down && ! this.table?.gripDrag ) a._interact( true );
		this.eye.copy( c.eye ); this.facing.copy( c.headQuat );
		const near = c.walking && this.table && this.table.distance( c ) < 2;
		if ( this.lasers ) {

			for ( const h of this.hands ) { h.locate( xr, c, this.table, live ); h.draw( this.models ); }
			if ( live ) this._pointerFrame( dt, near );
			else if ( this.pointer ) { this._cancelPointer(); this.pointer = null; }

		}
		if ( ! live ) return;
		if ( c.walking ) {

			if ( l.pressed & STICK ) this.run = ! this.run;
			if ( near && ( r.hit?.kind || this.table.gripDrag ) ) this.table.turn( r.x, dt );
			else if ( ! this.lasers || ! r.canScroll ) c.walkYaw += r.snap;
			const yaw = angles.setFromQuaternion( xr.head.quaternion, 'YXZ' ).y, cs = Math.cos( yaw ), sn = Math.sin( yaw );
			this.forward = - l.y * cs + l.x * sn;
			this.strafe = l.x * cs + l.y * sn;

		} else if ( c.station === 'helm' ) {

			this.run = false;
			const f = this.flight = this.axes;
			f.throttle = - l.y; f.roll = l.x; f.pitch = r.y; f.yaw = - r.x; f.afterburner = !! ( l.buttons & GRIP );
			if ( l.x || r.x || r.y ) a._centre = null;
			if ( ( l.x || l.y || r.x || r.y || f.afterburner ) && a.orbit?.autopilot.active ) {

				a.orbit.autopilot.cancel( 'pilot input' );
				a.orbit.say( 'Autopilot off: you have the controls', 'warn', 4 );

			}

		}

	}

	_pointerFrame( dt, near ) {

		const c = this.cockpit, ht = this.table, a = this.app;
		let hand = this.pointer;
		if ( hand && ( hand.released & TRIGGER ) ) {

			const hit = hand.hit;
			let result;
			if ( hand.tracked && this.capture === ht && ht ) {

				result = ht.pointerUpRay( c, hand.origin, hand.dir, hit?.kind ? hit : null, a );
				a._holoTableAct( result.action );

			} else if ( hand.tracked && this.capture === c ) {

				result = c.pointerUpRay( hand.origin, hand.dir, hit?.kind ? null : hit );
				if ( ! result.empty ) a._cockpitResult( result );

			}
			if ( result?.clicked && hand.usable ) hand.pulse();
			this.capture = null;

		}
		if ( hand && ! hand.tracked ) { this._cancelPointer(); hand = null; }
		const gesture = this.capture || ( ht?.gripDrag && ( hand?.buttons & GRIP ) ) || ( hand?.scrolling && hand.canScroll && hand.y );
		if ( ! gesture ) {

			let priority = 0;
			for ( const h of this.hands ) {

				if ( ! h.tracked ) continue;
				let p = ! hand || ( ! hand.hit && h.hit ) ? 1 : 0;
				if ( h.hit && ( ! h.wasOver || h.aimMoved ) ) p = 2;
				if ( ( h.canScroll && h.y ) || ( near && ( h.pressed & GRIP ) ) ) p = 3;
				if ( h.usable && ( h.pressed & TRIGGER ) ) p = 4;
				if ( p > priority ) { hand = h; priority = p; }

			}

		}
		if ( hand !== this.pointer ) { this._cancelPointer(); this.pointer = hand; }
		if ( ! hand ) return;
		const hit = hand.hit, chart = hit?.kind ? hit : null, screen = chart ? null : hit;
		if ( ( hand.pressed & TRIGGER ) && hand.usable && ! c.down && ! ht?.down ) {

			if ( chart && ht.pointerDownRay( c, hand.origin, hand.dir, chart ) ) this.capture = ht;
			if ( screen && c.pointerDownRay( hand.origin, hand.dir, screen ).consumed ) this.capture = c;

		}
		const grabbing = near && ( hand.buttons & GRIP ) && ! ( hand.initialButtons & GRIP ) && ( ! screen || ht.gripDrag );
		ht?.pointerMoveRay( c, hand.origin, hand.dir, chart, grabbing );
		c.pointerMoveRay?.( hand.origin, hand.dir, screen );
		hand.scrolling = !! ( hand.canScroll && hand.y );
		if ( hand.scrolling ) {

			this.scrollIn -= dt;
			if ( this.scrollIn <= 0 ) {

				if ( chart ) ht.wheelRay( hand.origin, hand.dir, hand.y * 65 );
				else c.wheelRay( hand.origin, hand.dir, hand.y * 65, screen );
				this.scrollIn = SCROLL_INTERVAL;

			}

		} else this.scrollIn = 0;

	}

	_levelRanger() {

		const c = this.cockpit;
		// Ranger's walker sets the eye under its sloping ceiling. Only its body yaw
		// belongs in the rig; WebXR adds the tracked pitch, roll and seated eye offset.
		if ( ! c.walking ) c.eye.copy( c.ship.cockpitEye );
		c.headQuat.setFromAxisAngle( UP, c.walking ? c.walkYaw : 0 );

	}

	// Ranger's existing E path picks the centre of its camera. Give it the tracked
	// eye for that pick, then put the level rig back for the stereo renderer.
	rangerGaze( method, w, h ) {

		const c = this.cockpit, head = c.xrRig.head;
		this.eye.copy( c.eye ); this.facing.copy( c.headQuat );
		c.eye.copy( head.position ).applyQuaternion( this.facing ).add( this.eye );
		c.headQuat.multiply( head.quaternion );
		try { return c[ method ]( w, h ); }
		finally { c.eye.copy( this.eye ); c.headQuat.copy( this.facing ); }

	}

	// Walking and a snap can move the rig after input. Draw the beams and hover at the
	// current pose in both eyes, without replaying a button edge or a wheel step.
	afterMove() {

		const c = this.cockpit;
		if ( ! c ) return;
		if ( ! this.lasers ) { this._levelRanger(); return; }
		if ( c.eye.equals( this.eye ) && c.headQuat.equals( this.facing ) ) return;
		const live = this.app.input.enabled && ! this.app.nav.map.active;
		for ( const h of this.hands ) { h.locate( this.app.xr, c, this.table, live, true ); h.draw( this.models ); }
		const h = this.pointer;
		if ( ! live || ! h?.tracked ) return;
		const chart = h.hit?.kind ? h.hit : null;
		if ( this.table ) this.table.rayHover = chart;
		c.hoverRay?.( h.origin, h.dir, chart ? null : h.hit );

	}

}
