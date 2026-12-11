import { Mesh, Vector3, Quaternion, Matrix4, BufferGeometry, Float32BufferAttribute } from '../engine/index.js';
import { BufferAttribute } from '../engine/geometry/BufferAttribute.js';
import { Texture } from '../engine/gpu/Texture.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { loadGLB, decodeImage } from '../engine/loaders/GLTF.js';
import { MARS, DEG } from './layout.js';
import { basisMatrix } from './Soup.js';
import { tarsGlbMaterial } from './CockpitMaterials.js';

// TARS' model and his speech motion ( after ghzgod's rig ). The model is public/tars/tars.glb ( metres, +Y up, facing -Z, origin at
// the floor centre; mesh nodes tars_s0_top, tars_s0_bot ... tars_s3_bot with their pivots at the top and the foot of each bar,
// tars_display; materials tars_metal, tars_dark, tars_display ). Segment i is the bar the cockpit calls slab i ( layout MARS ).
//
// Every part is baked into the docked pose in the eye frame, like the slabs it replaces, so MarsBody carries it wherever he walks
// with the same transform as its bar ( MarsBody.applyParts ). The display node is left out: the cockpit's screen quad covers the
// same window ( layout MARS.screen ) and draws his screen there.
//
// While he speaks the bars shift a little: each top and bottom half turns a few degrees about its bar's vertical centre line and
// slides a couple of centimetres sideways, eased in and out, never while he is silent. It is driven by the voice's audio start and
// level ( the screen's speaking and level ), never by a text push, and he never turns to face the player. Each part's motion is a
// turn rq about the vertical and an offset off ( docked frame ): the part's point x goes to rq * x + off.

export const TARS_GLB = 'tars/tars.glb';
const TURN = 3.2 * DEG; // peak turn of a half about its centre line
const SLIDE = 0.018; // peak slide, metres
const _up = new Vector3( 0, 1, 0 );
const _v = new Vector3();

// the model's file and its textures, fetched, decoded and uploaded once however many cockpits build him ( the Asterline's and the
// Ranger's ). Each image is decoded, uploaded and let go: a Texture drops its pixels once they are on the GPU
const _files = new Map();
const texKey = ( src, srgb ) => src + ( srgb ? 's' : 'l' );
const fetchModel = ( url ) => {

	if ( ! _files.has( url ) ) _files.set( url, ( async () => {

		const gltf = await loadGLB( url );
		if ( ! gltf.nodes.some( ( n ) => /^tars_s0_top$/.test( n.name || '' ) ) ) throw new Error( 'no tars segments' );
		// which images the materials read, and as colour ( sRGB ) or as data
		const uses = new Map();
		const use = ( info, srgb, label ) => { if ( info ) uses.set( texKey( gltf.textures[ info.index ].source, srgb ), { src: gltf.textures[ info.index ].source, srgb, label } ); };
		for ( const gm of gltf.materials || [] ) {

			const pbr = gm.pbrMetallicRoughness || {}, name = gm.name || 'tars_metal';
			use( pbr.baseColorTexture, true, name + ' base' ); use( gm.normalTexture, false, name + ' normal' ); use( pbr.metallicRoughnessTexture, false, name + ' orm' );

		}

		const textures = new Map();
		for ( const [ key, u ] of uses ) {

			const im = gltf.images[ u.src ];
			const px = await decodeImage( im.bytes, im.mimeType );
			const t = new Texture( { label: 'tars ' + u.label, width: px.width, height: px.height, format: u.srgb ? 'rgba8unorm-srgb' : 'rgba8unorm', data: px.data, mips: true, usage: [ 'sample', 'copyDst' ], sampler: 'anisoRepeat' } );
			t.getGPU();
			generateMipmaps( t );
			textures.set( key, t );
			await new Promise( ( r ) => setTimeout( r, 30 ) );

		}

		return { gltf, textures };

	} )().catch( ( e ) => { _files.delete( url ); throw e; } ) ); // a failed fetch is tried again by the next cockpit
	return _files.get( url );

};

const toFloat = ( a ) => ( a.array instanceof Float32Array ? a.array : Float32Array.from( a.array ) );

export class TarsRig {

	// layout: his docked pose ( base, right, normal ), the Asterline's MARS unless another cockpit gives its own
	constructor( { reduced = false, layout = MARS } = {} ) {

		this.reduced = reduced;
		this.layout = layout;
		this.amp = 0; // 0..1, eased
		this.t = 0;
		this.parts = []; // { mesh, i ( bar ), sign ( +1 top, -1 bottom ), phase, pivot, rq, off }
		this.materials = [];
		this.pose = { turn: 0, slide: 0 }; // the current peak values, for tests
		this.loaded = false;

	}

	// speaking: a line's audio is playing, level: 0..1
	update( dt, speaking, level = 0 ) {

		this.t += dt;
		const goal = this.reduced ? 0 : speaking ? 1 : 0;
		this.amp += ( goal - this.amp ) * ( 1 - Math.exp( - dt * 5 ) );
		if ( Math.abs( this.amp - goal ) < 1e-3 ) this.amp = goal;
		const drive = this.amp * ( 0.55 + 0.45 * Math.min( 1, level * 1.5 ) );
		this.pose.turn = drive * TURN;
		this.pose.slide = drive * SLIDE;
		for ( const p of this.parts ) {

			const w = Math.sin( this.t * 1.7 + p.phase ) * drive;
			p.rq.setFromAxisAngle( _up, p.sign * TURN * w );
			// about the pivot's vertical: x -> rq ( x - pivot ) + pivot + slide
			p.off.copy( p.pivot ).sub( _v.copy( p.pivot ).applyQuaternion( p.rq ) ).addScaledVector( this.layout.right, - p.sign * SLIDE * w );

		}

	}

	// fetch, decode and build tars.glb; resolves to the parts or null ( missing or unreadable: the slabs stay )
	async load( url = TARS_GLB ) {

		try {

			const { gltf, textures } = await fetchModel( url );
			this.parts = this._build( gltf, textures );
			this.loaded = true;
			return this.parts;

		} catch ( e ) {

			console.info( 'TARS model unusable, the plain bars stay: ' + ( e && e.message || e ) );
			return null;

		}

	}

	_build( gltf, textures ) {

		const tex = ( info, srgb ) => ( info ? textures.get( texKey( gltf.textures[ info.index ].source, srgb ) ) || null : null );

		const mats = new Map();
		const material = ( gm ) => {

			const name = gm.name || 'tars_metal';
			if ( mats.has( name ) ) return mats.get( name );
			const pbr = gm.pbrMetallicRoughness || {};
			const m = tarsGlbMaterial( {
				base: tex( pbr.baseColorTexture, true ), nrm: tex( gm.normalTexture, false ), orm: tex( pbr.metallicRoughnessTexture, false ),
				color: pbr.baseColorFactor || [ 0.8, 0.8, 0.8, 1 ], rough: pbr.roughnessFactor ?? 0.5, metal: pbr.metallicFactor ?? ( name === 'tars_metal' ? 1 : 0 ), name, dock: this.layout.base
			} );
			mats.set( name, m );
			this.materials.push( m );
			return m;

		};

		// every node's matrix from the model into the docked pose: model x is his left ( -right ), -z his front
		const L = this.layout;
		const toShip = basisMatrix( L.right.clone().negate(), _up.clone(), L.normal.clone().negate(), L.base );
		const world = Array.from( { length: gltf.nodes.length } );
		const walk = ( i, parent ) => {

			const n = gltf.nodes[ i ];
			const local = new Matrix4().compose( new Vector3( ...( n.t || [ 0, 0, 0 ] ) ), new Quaternion( ...( n.r || [ 0, 0, 0, 1 ] ) ), new Vector3( ...( n.s || [ 1, 1, 1 ] ) ) );
			world[ i ] = parent.clone().multiply( local );
			for ( const c of n.children || [] ) walk( c, world[ i ] );

		};

		for ( const r of gltf.roots ) walk( r, toShip );
		const parts = [];
		gltf.nodes.forEach( ( n, i ) => {

			const seg = /^tars_s([0-3])_(top|bot)$/.exec( n.name || '' );
			if ( n.mesh === undefined || ! world[ i ] || ! seg ) return;
			const M = world[ i ];
			const pivot = new Vector3().setFromMatrixPosition( M );
			gltf.meshes[ n.mesh ].forEach( ( p, prim ) => {

				const A = p.attributes;
				const P = Float32Array.from( toFloat( A.POSITION ) );
				const N = A.NORMAL ? Float32Array.from( toFloat( A.NORMAL ) ) : new Float32Array( P.length );
				for ( let k = 0; k < P.length; k += 3 ) {

					_v.set( P[ k ], P[ k + 1 ], P[ k + 2 ] ).applyMatrix4( M );
					P[ k ] = _v.x; P[ k + 1 ] = _v.y; P[ k + 2 ] = _v.z;
					_v.set( N[ k ], N[ k + 1 ], N[ k + 2 ] ).transformDirection( M );
					N[ k ] = _v.x; N[ k + 1 ] = _v.y; N[ k + 2 ] = _v.z;

				}

				const geo = new BufferGeometry();
				geo.setAttribute( 'position', new Float32BufferAttribute( P, 3 ) );
				geo.setAttribute( 'normal', new Float32BufferAttribute( N, 3 ) );
				geo.setAttribute( 'uv', new Float32BufferAttribute( A.TEXCOORD_0 ? Float32Array.from( toFloat( A.TEXCOORD_0 ) ) : new Float32Array( P.length / 3 * 2 ), 2 ) );
				geo.setAttribute( 'color', new Float32BufferAttribute( new Float32Array( P.length ).fill( 1 ), 3 ) );
				if ( p.indices ) geo.setIndex( new BufferAttribute( p.indices instanceof Uint32Array ? p.indices : Uint32Array.from( p.indices ), 1 ) );
				geo.userData.keepUV = true;
				geo.computeBoundingSphere();
				parts.push( { mesh: new Mesh( geo, material( gltf.materials[ p.material ] || {} ) ), node: n.name, prim, i: Number( seg[ 1 ] ), sign: seg[ 2 ] === 'top' ? 1 : - 1, phase: Number( seg[ 1 ] ) * 1.3, pivot, rq: new Quaternion(), off: new Vector3() } );

			} );

		} );
		return parts;

	}

}
