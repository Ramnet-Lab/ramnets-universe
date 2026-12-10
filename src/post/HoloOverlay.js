import { RenderTarget, Texture } from '../engine/gpu/Texture.js';
import { FullscreenPass } from '../engine/render/FullscreenPass.js';
import { createViewUniforms, setFrameCamera } from '../engine/render/Frame.js';
import { LAYERS } from '../engine/render/SceneRenderer.js';

// The chart table's hologram ( HoloTable: glow lines, point sprites, labels, the rail buttons ) drawn at output resolution
// outside the temporal upscale. In the scene it went through the internal resolution ( magnified, blocky labels ), the
// upscaler's history ( the turning galaxy cloud has no motion vectors: its points smeared into streaks ) and the motion blur.
// Here it is drawn once more per frame with the unjittered camera at the output size, into its own HDR target ( additive, as
// its material blends ), against the scene depth brought up to the output size ( nearest ), so the table's rim, a hand or the
// seat still hide it. SpacePost adds the target in the final pass ( and to the bloom's source ), so it takes the same grade,
// tone map and glow as before. Its meshes are moved to a layer of their own: the craft's pass leaves them out.
export const HOLO_LAYER = 7;

export class HoloOverlay {

	constructor( post ) {

		this.post = post;
		this._enabled = true;
		this.meshes = [];
		this.scene = null; // the scene the meshes belong to ( their parents' matrices )
		this.meshRenderer = null;
		this.camera = null;
		this.block = createViewUniforms( 'holoView' );
		this.target = new RenderTarget( 1, 1, { colors: [ 'rgba16float' ], label: 'holo (output res)' } );
		this.depth = new Texture( { label: 'holo depth', format: 'depth32float', usage: [ 'render', 'sample' ] } );
		this.none = new Texture( { label: 'holo (none)', width: 1, height: 1, format: 'rgba16float', usage: [ 'sample', 'copyDst' ], data: new Uint16Array( 4 ) } );
		this.drawn = false;
		this.timestampWrites = null;
		// the scene depth at the output size: nearest internal texel
		this._depthPass = new FullscreenPass( {
			label: 'holo depth up', colorFormats: [], depthFormat: 'depth32float', depthCompare: 'always', depthWrite: true,
			bindings: { hoSceneDepth: { texture: () => post.depth } },
			code: /* wgsl */`
struct DepthOut { @builtin( frag_depth ) depth: f32 };
@fragment fn fs( in: FSIn ) -> DepthOut {
	let si = vec2f( textureDimensions( hoSceneDepth ) );
	let so = vec2f( frame.outputResolution );
	let p = clamp( vec2i( floor( in.pos.xy * si / so ) ), vec2i( 0 ), vec2i( si ) - 1 );
	var o: DepthOut;
	o.depth = textureLoad( hoSceneDepth, p, 0 );
	return o;
}
`,
		} );

	}

	// meshes: the hologram's meshes ( in scene ), drawn by meshRenderer with camera
	set( { meshes, scene, meshRenderer, camera } ) {

		this.meshes = [ ...meshes, ...( this.extra || [] ) ];
		this.scene = scene;
		this.meshRenderer = meshRenderer;
		this.camera = camera;
		this.enabled = this._enabled;

	}

	// more hologram meshes in the same scene ( the holo browser's pane, keys and beam ): drawn with the chart table's, kept across set()
	add( meshes ) {

		this.extra = [ ...( this.extra || [] ), ...meshes ];
		this.meshes = [ ...this.meshes, ...meshes ];
		this.enabled = this._enabled;

	}

	// off: the hologram goes back into the craft's pass ( the old path, for comparisons )
	get enabled() { return this._enabled; }

	set enabled( v ) {

		this._enabled = v;
		for ( const m of this.meshes ) m.layers.set( v ? HOLO_LAYER : LAYERS.TRANSPARENT );

	}

	// what the final pass and the bloom read: the hologram, or black when none was drawn this frame
	get texture() {

		return this.drawn ? this.target.texture : this.none;

	}

	_visible() {

		for ( const m of this.meshes ) {

			let o = m, vis = true;
			while ( o ) { if ( o.visible === false ) { vis = false; break; } o = o.parent; }
			if ( vis ) return true;

		}

		return false;

	}

	// record the hologram at the output size W x H ( after the frame's uniforms are set; the frame camera is copied unjittered )
	render( W, H ) {

		this.drawn = false;
		if ( ! this.enabled || ! this.meshes.length || ! this._visible() ) return;
		this.target.setSize( W, H );
		this.depth.resize( W, H );
		const dv = this.depth.view( { dimension: '2d', mipLevelCount: 1 } );
		this._depthPass.render( { colorViews: [], depthView: dv } );
		setFrameCamera( this.camera, W, H, { block: this.block } );
		this.meshRenderer.render( this.scene, {
			label: 'holo (output res)', camera: this.camera, kind: 'color', late: true, frameBlock: this.block,
			colorViews: [ this.target.texture.view() ], colorFormats: [ 'rgba16float' ], clearColors: [ [ 0, 0, 0, 0 ] ],
			depthView: dv, depthFormat: 'depth32float', clearDepth: null, layerMask: 1 << HOLO_LAYER,
			timestampWrites: this.timestampWrites || undefined,
		} );
		this.drawn = true;

	}

}
