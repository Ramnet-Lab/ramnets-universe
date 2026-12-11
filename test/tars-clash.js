// in the page: TARS' four bars ( oriented boxes from his model's parts ) against the Ranger's cabin triangles, ship-group frame.
// Returns the deepest overlap ( metres, 0 = clear ) and the meshes involved. Floor contact ( triangles at or under floor + 3 cm: the grating and its stripes ) is skipped. opt.pose places a hypothetical body.
window.__tarsClash = ( opt = {} ) => {
	const k = __app.cockpit, ship = __app.ship, G = ship.group;
	G.updateWorldMatrix( true, true );
	const inv = G.matrixWorld.clone().invert();
	const own = new Set( ( k.tarsParts || [] ).map( ( p ) => p.mesh ) );
	own.add( k.meshes.mars );
	const floor = k.tars.walk.areas[ 0 ].min[ 1 ];
	if ( ! k.__cabin ) {
		const tris = [];
		const M = new ( inv.constructor )();
		const v = [ 0, 0, 0 ].map( () => new ( k.eye.constructor )() );
		const visit = ( o ) => {
			if ( o.geometry && o.geometry.attributes && o.geometry.attributes.position && ! own.has( o ) && ! /cockpit_screen|^ship tars_/.test( o.name || '' ) ) {
				M.multiplyMatrices( inv, o.matrixWorld );
				const P = o.geometry.attributes.position, I = o.geometry.index, n = I ? I.count : P.count;
				for ( let t = 0; t + 2 < n; t += 3 ) {
					for ( let j = 0; j < 3; j ++ ) { const i = I ? I.array[ t + j ] : t + j; v[ j ].set( P.array[ i * 3 ], P.array[ i * 3 + 1 ], P.array[ i * 3 + 2 ] ).applyMatrix4( M ); }
					const xs = v.map( ( p ) => p.x ), ys = v.map( ( p ) => p.y ), zs = v.map( ( p ) => p.z );
					if ( Math.max( ...ys ) <= floor + 0.03 ) continue; // the grating and the stripes painted on it
					tris.push( { a: v[ 0 ].toArray(), b: v[ 1 ].toArray(), c: v[ 2 ].toArray(), lo: [ Math.min( ...xs ), Math.min( ...ys ), Math.min( ...zs ) ], hi: [ Math.max( ...xs ), Math.max( ...ys ), Math.max( ...zs ) ], name: o.name } );
				}
			}
			for ( const c of o.children || [] ) visit( c );
		};
		visit( G );
		k.__cabin = tris;
		// each bar's box in the docked frame, from its parts' vertices
		const boxes = [ 0, 1, 2, 3 ].map( () => ( { lo: [ 1e9, 1e9, 1e9 ], hi: [ - 1e9, - 1e9, - 1e9 ] } ) );
		for ( const p of k.tarsParts ) {
			const P = p.mesh.geometry.attributes.position.array, b = boxes[ p.i ];
			for ( let i = 0; i < P.length; i += 3 ) for ( let j = 0; j < 3; j ++ ) { b.lo[ j ] = Math.min( b.lo[ j ], P[ i + j ] ); b.hi[ j ] = Math.max( b.hi[ j ], P[ i + j ] ); }
		}
		k.__boxes = boxes;
	}
	const sub = ( a, b ) => [ a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] ], dot = ( a, b ) => a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ];
	const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
	let worst = 0, what = null;
	// a bar's box ( docked frame ) carried by its mesh: centre, three unit axes, half sizes ( shrunk by `shrink` )
	const shrink = opt.shrink ?? 0.005;
	const parts = new Map(); for ( const p of k.tarsParts ) if ( ! parts.has( p.i ) ) parts.set( p.i, p.mesh );
	const V3 = k.eye.constructor, base = k.tars.base;
	for ( const [ i, mesh ] of parts ) {
		const b = k.__boxes[ i ];
		let q = mesh.quaternion, pos = mesh.position;
		if ( opt.pose ) {
			// a hypothetical pose: his docked body turned by yaw about his centre, moved to ( x, z ), raised by lift
			const P = opt.pose; q = new ( q.constructor )().setFromAxisAngle( new V3( 0, 1, 0 ), P.yaw );
			pos = new V3( base.x, 0, base.z ).applyQuaternion( q ).negate().add( new V3( P.x, P.lift || 0, P.z ) );
		}
		const c0 = new V3( ( b.lo[ 0 ] + b.hi[ 0 ] ) / 2, ( b.lo[ 1 ] + b.hi[ 1 ] ) / 2, ( b.lo[ 2 ] + b.hi[ 2 ] ) / 2 ).applyQuaternion( q ).add( pos );
		const C = c0.toArray(); C[ 0 ] += opt.dx || 0; C[ 2 ] += opt.dz || 0;
		const ax = [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ] ].map( ( a ) => new V3( ...a ).applyQuaternion( q ).toArray() );
		const h = [ 0, 1, 2 ].map( ( j ) => Math.max( 0, ( b.hi[ j ] - b.lo[ j ] ) / 2 - shrink ) );
		const R = Math.hypot( ...h );
		for ( const t of k.__cabin ) {
			if ( t.hi[ 0 ] < C[ 0 ] - R || t.lo[ 0 ] > C[ 0 ] + R || t.hi[ 1 ] < C[ 1 ] - R || t.lo[ 1 ] > C[ 1 ] + R || t.hi[ 2 ] < C[ 2 ] - R || t.lo[ 2 ] > C[ 2 ] + R ) continue;
			const V = [ t.a, t.b, t.c ].map( ( p ) => { const d = sub( p, C ); return [ dot( d, ax[ 0 ] ), dot( d, ax[ 1 ] ), dot( d, ax[ 2 ] ) ]; } );
			const E = [ sub( V[ 1 ], V[ 0 ] ), sub( V[ 2 ], V[ 1 ] ), sub( V[ 0 ], V[ 2 ] ) ];
			const axes = [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ], cross( E[ 0 ], E[ 1 ] ) ];
			for ( const u of [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ] ] ) for ( const e of E ) axes.push( cross( u, e ) );
			let depth = 1e9;
			for ( const a of axes ) {
				const L = Math.hypot( ...a ); if ( L < 1e-9 ) continue;
				const n = a.map( ( x ) => x / L );
				const p = V.map( ( v ) => dot( v, n ) ), r = h[ 0 ] * Math.abs( n[ 0 ] ) + h[ 1 ] * Math.abs( n[ 1 ] ) + h[ 2 ] * Math.abs( n[ 2 ] );
				const ov = Math.min( Math.max( ...p ) + r, r - Math.min( ...p ) );
				if ( ov <= 0 ) { depth = 0; break; }
				depth = Math.min( depth, ov );
			}
			if ( opt.all && depth > 0.003 ) { const g = opt.all[ t.name ] ||= { n: 0, d: 0, lo: [ 9, 9, 9 ], hi: [ - 9, - 9, - 9 ], bars: [] }; g.n ++; g.d = Math.max( g.d, depth ); for ( let j = 0; j < 3; j ++ ) { g.lo[ j ] = Math.min( g.lo[ j ], + t.lo[ j ].toFixed( 3 ) ); g.hi[ j ] = Math.max( g.hi[ j ], + t.hi[ j ].toFixed( 3 ) ); } if ( ! g.bars.includes( i ) ) g.bars.push( i ); }
			if ( depth > worst ) { worst = depth; what = { bar: i, mesh: t.name, tri: [ t.a, t.b, t.c ].map( ( p ) => p.map( ( x ) => + x.toFixed( 3 ) ) ) }; }
		}
	}
	return { depth: worst, what };
};
