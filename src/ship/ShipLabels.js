import { BufferGeometry, Float32BufferAttribute, Vector3 } from '../engine/index.js';
import { Texture } from '../engine/gpu/Texture.js';
import { GPU } from '../engine/gpu/GPU.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { SEAT } from './ShipGeometry.js';

// Original ship markings, baked once. One small atlas and one merged mesh per view; no per-frame
// canvas work or external image assets. All points stay in hull/eye metres until engine upload.
let atlas;
export function shipLabelTexture() {
	if ( atlas ) return atlas;
	const canvas = document.createElement( 'canvas' );
	canvas.width = 1024; canvas.height = 512;
	const c = canvas.getContext( '2d' );
	const names = [ 'ASTERLINE  /  07', '01  /  OBSERVATION', '02  /  CREW COMMON', '03  /  SYSTEMS', 'AFT  /  COMMON', 'SURVEY LAUNCH  /  A07', 'AFT DECK / ACCESS', '04  /  ENGINEERING' ];
	c.textBaseline = 'middle'; c.textAlign = 'center';
	for ( let i = 0; i < names.length; i ++ ) {
		c.fillStyle = i === 0 || i === 5 ? '#d9dedb' : '#82adb7';
		c.font = '500 37px monospace'; c.fillText( names[ i ], 512, i * 64 + 30 );
		c.fillStyle = '#b96d38'; c.fillRect( 30, i * 64 + 28, 62, 4 ); c.fillRect( 932, i * 64 + 28, 62, 4 );
	}
	atlas = new Texture( { label: 'Asterline markings', width: 1024, height: 512, format: 'rgba8unorm-srgb', usage: [ 'sample', 'copyDst', 'render' ], mips: true, sampler: 'anisoClamp' } );
	GPU.queue.copyExternalImageToTexture( { source: canvas }, { texture: atlas.getGPU() }, [ 1024, 512 ] );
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
		const point = ( x, y ) => C.clone().addScaledVector( R, x * width / 2 ).addScaledVector( U, y * width / 32 );
		const corners = [ point( -1, 1 ), point( -1, -1 ), point( 1, -1 ), point( 1, 1 ) ];
		const tex = [ [ 0, row / 8 ], [ 0, ( row + 1 ) / 8 ], [ 1, ( row + 1 ) / 8 ], [ 1, row / 8 ] ];
		for ( const i of [ 0, 1, 2, 0, 2, 3 ] ) { p.push( ...corners[ i ].toArray() ); n.push( ...N.toArray() ); uv.push( ...tex[ i ] ); }
	};
	if ( interior ) {
		add( 0, [ 0, 1.60, -7.00 ], [ 1, 0, 0 ], [ 0, 1, 0 ], 2.3 );
		add( 1, [ 0, -0.944, -6.6 ], [ 1, 0, 0 ], [ 0, 0, -1 ], 2.3 );
		add( 2, [ -1.40, 1.43, 10.1 ], [ 0, 0, -1 ], [ 0, 1, 0 ], 2.1 );
		add( 3, [ 1.40, 1.43, 10.1 ], [ 0, 0, 1 ], [ 0, 1, 0 ], 2.1 );
		add( 4, [ 0, 1.43, 21.0 ], [ -1, 0, 0 ], [ 0, 1, 0 ], 1.9 );
		add( 7, [ 0, 1.43, 17.50 ], [ -1, 0, 0 ], [ 0, 1, 0 ], 1.3 );
		add(6,[0,1.43,5.70],[-1,0,0],[0,1,0],1.6);
	} else {
		add( 0, [ 0, 2.63, 10.5 ], [ 1, 0, 0 ], [ 0, 0, -1 ], 1.6 );
		add( 5, [ 12.35, 1.37, 17.5 ], [ 0, 0, -1 ], [ -1, 0, 0 ], 1.9 );
		add( 5, [ -12.35, 1.37, 17.5 ], [ 0, 0, 1 ], [ 1, 0, 0 ], 1.9 );
	}
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( new Float32Array( p ), 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( new Float32Array( n ), 3 ) );
	g.setAttribute( 'uv', new Float32BufferAttribute( new Float32Array( uv ), 2 ) );
	g.userData.keepUV = true;
	return g;
}
