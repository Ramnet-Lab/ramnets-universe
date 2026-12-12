import { BufferGeometry, Float32BufferAttribute, Vector3 } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { SEAT } from './ShipGeometry.js';

// Rows of the markings atlas: seventeen 60 px rows in the 1024 px square.
const ROW = 60;
// Original ship markings, baked once. One small atlas and one merged mesh per view; no per-frame
// canvas work or external image assets. All points stay in hull/eye metres until engine upload.
let atlas;
export function shipLabelTexture() {
	if ( atlas ) return atlas;
	const canvas = document.createElement( 'canvas' );
	canvas.width = 1024; canvas.height = 1024;
	const c = canvas.getContext( '2d' );
	const names = [ 'ASTERLINE  /  07', '01  /  OBSERVATION', '02  /  CREW COMMON', '03  /  SYSTEMS', '05  /  CREW QUARTERS', 'SURVEY LAUNCH  /  A07', 'AFT DECK / ACCESS', '04  /  ENGINEERING', 'GHZ-01  /  PROJECT ARCHIVE', 'KEEP CLEAR  /  AUTO DOOR', 'SERVICE  /  07-A', '06  /  MESS  /  GALLEY', '02  /  QUIET HOURS', '04  /  POWER DISTRIBUTION', 'RETURN TO BRIDGE', 'CAUTION  /  HOT EXHAUST', '07  /  HEAD' ];
	c.textBaseline = 'middle'; c.textAlign = 'center';
	for ( let i = 0; i < names.length; i ++ ) {
		c.fillStyle = i === 0 || i === 5 ? '#d9dedb' : '#82adb7';
		c.font = '500 37px monospace'; c.fillText( names[ i ], 512, i * ROW + ROW / 2 );
		c.fillStyle = '#b96d38'; c.fillRect( 30, i * ROW + ROW / 2 - 2, 62, 4 ); c.fillRect( 932, i * ROW + ROW / 2 - 2, 62, 4 );
	}
	atlas = new Texture( { label: 'Asterline markings', width: 1024, height: 1024, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'anisoClamp' } );
	GPU.queue.copyExternalImageToTexture( { source: canvas }, { texture: atlas.getGPU() }, [ 1024, 1024 ] );
	generateMipmaps( atlas );
	return atlas;
}

export function shipLabelGeometry( interior ) {
	const p = [], n = [], uv = [];
	const add = ( row, center, right, up, width ) => {
		const C = new Vector3( ...center );
		if ( interior ) C.sub( SEAT );
		const R = new Vector3( ...right ), U = new Vector3( ...up );
		const N = new Vector3().crossVectors( R, U );
		const point = ( x, y ) => C.clone().addScaledVector( R, x * width / 2 ).addScaledVector( U, y * width / 2 * ROW / 1024 );
		const corners = [ point( -1, 1 ), point( -1, -1 ), point( 1, -1 ), point( 1, 1 ) ];
		const v0 = row * ROW / 1024, v1 = ( row + 1 ) * ROW / 1024, tex = [ [ 0, v0 ], [ 0, v1 ], [ 1, v1 ], [ 1, v0 ] ];
		for ( const i of [ 0, 1, 2, 0, 2, 3 ] ) { p.push( ...corners[ i ].toArray() ); n.push( ...N.toArray() ); uv.push( ...tex[ i ] ); }
	};
	if ( interior ) {
		add( 0, [ 0, 1.60, -7.00 ], [ 1, 0, 0 ], [ 0, 1, 0 ], 2.3 );
		add( 1, [ 0, -0.944, -6.6 ], [ 1, 0, 0 ], [ 0, 0, -1 ], 2.3 );
		add( 2, [ -1.40, 1.43, 10.1 ], [ 0, 0, -1 ], [ 0, 1, 0 ], 2.1 );
		add( 3, [ 1.40, 1.43, 10.1 ], [ 0, 0, 1 ], [ 0, 1, 0 ], 2.1 );
		// the aft rooms' doors: quarters ( over the door from the lounge ), head and galley ( over theirs in the corridor ), the mess
		// ( over the archway, either side )
		add( 4, [ -4.50, 1.46, 13.0 ], [ 0, 0, -1 ], [ 0, 1, 0 ], 1.5 );
		add( 16, [ -1.40, 1.43, 15.7 ], [ 0, 0, -1 ], [ 0, 1, 0 ], 1.3 );
		add( 11, [ 1.40, 1.43, 15.7 ], [ 0, 0, 1 ], [ 0, 1, 0 ], 1.6 );
		add( 11, [ 4.52, 1.45, 13.18 ], [ 0, 0, 1 ], [ 0, 1, 0 ], 1.05 );
		add( 11, [ 4.68, 1.5, 13.18 ], [ 0, 0, -1 ], [ 0, 1, 0 ], 1.2 );
		add( 7, [ 0, 1.43, 17.50 ], [ -1, 0, 0 ], [ 0, 1, 0 ], 1.3 );
		add(6,[0,1.43,5.70],[-1,0,0],[0,1,0],1.6);
		add(8,[3.31,1.40,8.0],[0,0,1],[0,1,0],1.1);
		add(12,[-4.68,1.62,13.0],[0,0,1],[0,1,0],1.5); // over the quarters door, on the quarters' side
		add(13,[4.6,1.25,17.68],[1,0,0],[0,1,0],1.4); // on engineering's forward bulkhead, starboard of the door
		add(14,[0,-0.954,15.2],[-1,0,0],[0,0,1],1.5);
		for(const z of [5.15,16.95]) add(9,[0,-0.944,z],[-1,0,0],[0,0,1],1.7);
	} else {
		add( 0, [ 0, 2.63, 10.5 ], [ 1, 0, 0 ], [ 0, 0, -1 ], 1.6 );
		add( 5, [ 12.35, 1.37, 17.5 ], [ 0, 0, -1 ], [ -1, 0, 0 ], 1.9 );
		add( 5, [ -12.35, 1.37, 17.5 ], [ 0, 0, 1 ], [ 1, 0, 0 ], 1.9 );
		for(const x of [-12.35,12.35]) {
			add(15,[x,1.53,20.3],[1,0,0],[0,0,-1],1.5);
			add(10,[x,1.53,12.0],[0,0,-1],[1,0,0],1.4);
		}
	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( p ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( n ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( uv ), 2 ) );
	g.userData.keepUV = true;
	return g;
}
