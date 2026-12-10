import { GPU } from './GPU.js';

// Box-filtered mip chain generation ( optionally only the part under a changed rectangle of level 0 ) for 2d / 2d-array / cube textures with a filterable,
// renderable format (render pass per level and layer). Storage-written textures that need a
// custom downsample (e.g. the FFT maps) do their own.

const _pipelines = new Map();
let _module = null;

function pipelineFor( format ) {

	let p = _pipelines.get( format );
	if ( p ) return p;
	if ( ! _module ) _module = GPU.device.createShaderModule( { label: 'mipmap', code: /* wgsl */`
		struct VSOut { @builtin( position ) pos: vec4f, @location( 0 ) uv: vec2f };
		@vertex fn vs( @builtin( vertex_index ) i: u32 ) -> VSOut {
			let p = vec2f( f32( ( i << 1u ) & 2u ), f32( i & 2u ) );
			var o: VSOut;
			o.pos = vec4f( p * 2.0 - 1.0, 0.0, 1.0 );
			o.uv = vec2f( p.x, 1.0 - p.y );
			return o;
		}
		@group( 0 ) @binding( 0 ) var src: texture_2d<f32>;
		@group( 0 ) @binding( 1 ) var smp: sampler;
		@fragment fn fs( in: VSOut ) -> @location( 0 ) vec4f {
			return textureSampleLevel( src, smp, in.uv, 0.0 );
		}
	` } );
	p = GPU.device.createRenderPipeline( {
		label: 'mipmap ' + format,
		layout: 'auto',
		vertex: { module: _module, entryPoint: 'vs' },
		fragment: { module: _module, entryPoint: 'fs', targets: [ { format } ] },
		primitive: { topology: 'triangle-list' },
	} );
	_pipelines.set( format, p );
	return p;

}

// per texture: the views, bind groups and pass descriptors of each level/layer, rebuilt when the
// GPUTexture changes (textures regenerated every frame, e.g. the caustics, reuse them)
const _chains = new WeakMap();

function chainFor( texture, g, pipeline ) {

	let c = _chains.get( texture );
	if ( c && c.gpu === g ) return c;
	const levels = texture.mipLevelCount;
	const layers = texture.dimension === '3d' ? 1 : texture.depth;
	const steps = [];
	const layout = pipeline.getBindGroupLayout( 0 );
	for ( let layer = 0; layer < layers; layer ++ ) {

		for ( let m = 1; m < levels; m ++ ) {

			const src = g.createView( { dimension: '2d', baseMipLevel: m - 1, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 } );
			const dst = g.createView( { dimension: '2d', baseMipLevel: m, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 } );
			const bg = GPU.device.createBindGroup( { label: 'mipmap ' + texture.label, layout, entries: [ { binding: 0, resource: src }, { binding: 1, resource: GPU.samplers.linearClamp } ] } );
			steps.push( {
				bg, level: m, desc: { label: 'mipmap', colorAttachments: [ { view: dst, loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ] },
				descLoad: { label: 'mipmap', colorAttachments: [ { view: dst, loadOp: 'load', storeOp: 'store' } ] },
			} );

		}

	}

	c = { gpu: g, pipeline, steps };
	_chains.set( texture, c );
	return c;

}

// The texels of a level whose box filter reads any of the parent's texels [ a, b ) along one axis ( parent size n, level size
// k ): the level samples the parent bilinearly at ( i + 0.5 ) n / k - 0.5, two texels, so one texel of margin each side covers
// odd sizes too. Conservative: texels outside it read only unchanged parents and would be written with the values they hold.
function footprint( a, b, n, k ) {

	const r = n / k;
	return [ Math.max( 0, Math.floor( a / r ) - 1 ), Math.min( k, Math.ceil( b / r ) + 1 ) ];

}

// rect: { x, y, width, height } in level-0 texels, the part of level 0 that changed. Only that part of each level is rebuilt
// ( scissored, the rest loaded ), with the same result as the whole chain. Omitted: the whole chain.
export function generateMipmaps( texture, encoder = GPU.getEncoder(), rect = null ) {

	if ( texture.mipLevelCount < 2 ) return;
	const g = texture.getGPU();
	const pipeline = pipelineFor( texture.format );
	const { steps } = chainFor( texture, g, pipeline );
	let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
	if ( rect ) {

		x0 = Math.max( 0, Math.floor( rect.x ) ); x1 = Math.min( g.width, Math.ceil( rect.x + rect.width ) );
		y0 = Math.max( 0, Math.floor( rect.y ) ); y1 = Math.min( g.height, Math.ceil( rect.y + rect.height ) );
		if ( x1 <= x0 || y1 <= y0 ) return;
		if ( x0 === 0 && y0 === 0 && x1 === g.width && y1 === g.height ) rect = null;

	}

	let pw = g.width, ph = g.height, ax = x0, bx = x1, ay = y0, by = y1;
	for ( let i = 0; i < steps.length; i ++ ) {

		const st = steps[ i ];
		const w = Math.max( 1, g.width >> st.level ), h = Math.max( 1, g.height >> st.level );
		if ( st.level === 1 ) { pw = g.width; ph = g.height; ax = x0; bx = x1; ay = y0; by = y1; } // a new layer starts at level 1
		let pass;
		if ( rect ) {

			[ ax, bx ] = footprint( ax, bx, pw, w );
			[ ay, by ] = footprint( ay, by, ph, h );
			pw = w; ph = h;
			pass = encoder.beginRenderPass( st.descLoad );
			pass.setScissorRect( ax, ay, bx - ax, by - ay );

		} else pass = encoder.beginRenderPass( st.desc );
		pass.setPipeline( pipeline );
		pass.setBindGroup( 0, st.bg );
		pass.draw( 3 );
		pass.end();

	}

}
