import { C, Screen, text, fit, font } from './theme.js';

const CHART_V0 = 70 / 86; // the button line, from the top ( the canvas is 86 logical px tall )

// the buttons on the button line while a galaxy course is set, in logical px ( the canvas is 150 x 86 )
const BTN = { chart: { x: 6, w: 44, label: '[G] chart' }, courseJump: { x: 53, w: 52, label: 'JUMP' }, courseClear: { x: 108, w: 36, label: 'CLEAR' } };
const BTN_Y = 71.5, BTN_H = 11;

// The galaxy: how many systems are charted ( the live graph's total, counting up while the full graph loads ), the system the
// craft is in, its wormholes and followed accounts. Its '[G] open chart' line opens the galaxy chart. With a galaxy course set
// ( App.setCourseSystem, picked on the chart ) it shows the course instead: the destination, the wormhole route from here as a
// chain of throats, the destination's own wormholes, and JUMP ( the next hop, then every hop after it ) and CLEAR.

export class GalaxyScreen extends Screen {

	constructor() {

		super( 600, 344 );
		this.hot = null;
		this.g = { systems: 0, followed: 0, system: '', wormholes: NaN, loading: true, course: null }; // until the feed's first update ( CockpitFeed._galaxy )

	}

	// course: null, or { dest, route: [ here, ..., dest ], direct, loading, canJump, transit ( a jump runs ), links ( the destination's
	// wormholes, NaN while charting ) }
	setGalaxy( g ) {

		const o = this.g;
		const n = { ...o, ...g };
		const ck = ( c ) => c ? [ c.dest, c.route && c.route.join( '>' ), c.direct, c.loading, c.canJump, c.links, c.transit ].join( '|' ) : '';
		if ( n.systems === o.systems && n.followed === o.followed && n.system === o.system && n.wormholes === o.wormholes && n.loading === o.loading && ck( n.course ) === ck( o.course ) ) return;
		this.g = n;
		this.dirty = true;

	}

	_btn( u, v ) {

		if ( v < CHART_V0 || v > 1 || u < 0 ) return null;
		const x = u * 150;
		if ( ! this.g.course ) return x <= 112 ? 'chart' : null;
		for ( const k in BTN ) if ( x >= BTN[ k ].x && x <= BTN[ k ].x + BTN[ k ].w ) return k;
		return null;

	}

	// the button line: '[G] open chart', or with a course its chart, JUMP and CLEAR; a click anywhere else zooms onto the screen
	hit( u, v ) {

		const b = this._btn( u, v );
		if ( b === 'courseJump' && ! this.g.course.canJump ) return null;
		return b ? { type: b } : null;

	}

	hover( u, v ) {

		const b = this._btn( u, v );
		if ( b !== this.hot ) { this.hot = b; this.dirty = true; }

	}

	paint( ctx ) {

		const g = this.g;
		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( 4, 4 );
		text( ctx, 'GALAXY', 8, 14, { size: 6, color: C.dim, ls: 1 } );
		if ( g.course ) { this._paintCourse( ctx, g ); return; }
		if ( g.loading ) text( ctx, 'CHARTING', 142, 14, { size: 5.5, color: C.amber, align: 'right', ls: 0.6 } );
		text( ctx, Number( g.systems || 0 ).toLocaleString( 'en-US' ), 8, 34, { size: 14, color: C.text } );
		text( ctx, 'systems past the throat', 8, 44, { size: 6, color: C.dim } );
		ctx.font = font( 6.5 );
		if ( g.system ) text( ctx, fit( ctx, 'IN ' + g.system.toUpperCase(), 134 ), 8, 57, { size: 6.5, color: C.bright } );
		const wh = Number.isFinite( g.wormholes ) ? `${ g.wormholes } wormhole${ g.wormholes === 1 ? '' : 's' } open` : 'wormhole open';
		text( ctx, fit( ctx, `${ g.followed } followed, ${ wh }`, 134 ), 8, 67, { size: 6.5, color: C.text } );
		ctx.fillStyle = this.hot ? C.btnHover : C.btnBg;
		ctx.fillRect( 6, 71.5, 100, 11 );
		ctx.strokeStyle = C.primaryBorder;
		ctx.lineWidth = 0.4;
		ctx.strokeRect( 6.2, 71.7, 99.6, 10.6 );
		text( ctx, '[G] open chart', 9, 79.4, { size: 6.5, color: C.amber } );

	}

	// the course: destination, the route as a chain of throats ( here white, hops amber beads, the destination a ringed amber
	// star ), the jump count and the destination's links, then the buttons
	_paintCourse( ctx, g ) {

		const c = g.course, route = c.route || [ g.system, c.dest ];
		const hops = route.length - 1;
		text( ctx, Number( g.systems || 0 ).toLocaleString( 'en-US' ) + ' SYSTEMS', 142, 14, { size: 5, color: g.loading ? C.amber : C.dim, align: 'right', ls: 0.4 } );
		text( ctx, 'COURSE', 8, 25, { size: 5, color: C.amber, ls: 0.8 } );
		ctx.font = font( 9, 500 );
		text( ctx, fit( ctx, c.dest.toUpperCase(), 104 ), 38, 25.5, { size: 9, color: C.bright, weight: 500 } );

		// the chain: at most 6 nodes drawn, the middle of a longer route folded into '...'
		const nodes = route.length <= 6 ? route.map( ( l, i ) => ( { l, i } ) ) : [ ...route.slice( 0, 3 ).map( ( l, i ) => ( { l, i } ) ), { l: '…', i: - 1 }, ...route.slice( - 2 ).map( ( l, i ) => ( { l, i: route.length - 2 + i } ) ) ];
		const x0 = 14, x1 = 136, y = 39, n = nodes.length;
		const xs = nodes.map( ( _, k ) => n === 1 ? x0 : x0 + ( x1 - x0 ) * k / ( n - 1 ) );
		ctx.lineCap = 'round';
		if ( c.direct || c.loading ) {

			ctx.setLineDash( [ 1.2, 1.6 ] );
			ctx.strokeStyle = c.loading ? C.dim : C.amber; ctx.lineWidth = 0.7;
			ctx.beginPath(); ctx.moveTo( x0, y ); ctx.lineTo( x1, y ); ctx.stroke();
			ctx.setLineDash( [] );

		} else {

			ctx.strokeStyle = 'rgba(240,164,50,0.22)'; ctx.lineWidth = 2.6;
			ctx.beginPath(); ctx.moveTo( x0, y ); ctx.lineTo( x1, y ); ctx.stroke();
			ctx.strokeStyle = C.amber; ctx.lineWidth = 0.8;
			ctx.beginPath(); ctx.moveTo( x0, y ); ctx.lineTo( x1, y ); ctx.stroke();

		}

		const step = n > 1 ? ( x1 - x0 ) / ( n - 1 ) : 120;
		nodes.forEach( ( nd, k ) => {

			const x = xs[ k ], first = k === 0, last = k === n - 1;
			if ( nd.i < 0 ) { text( ctx, '…', x, y + 1.8, { size: 6, color: C.amber, align: 'center' } ); return; }
			ctx.fillStyle = C.bg;
			ctx.beginPath(); ctx.arc( x, y, last ? 3.2 : 2.4, 0, 7 ); ctx.fill();
			if ( first ) { ctx.fillStyle = C.bright; ctx.beginPath(); ctx.arc( x, y, 1.9, 0, 7 ); ctx.fill(); }
			else if ( last ) { ctx.strokeStyle = C.amber; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc( x, y, 3.2, 0, 7 ); ctx.stroke(); ctx.fillStyle = C.amber; ctx.beginPath(); ctx.arc( x, y, 1.5, 0, 7 ); ctx.fill(); }
			else { ctx.strokeStyle = C.amber; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc( x, y, 2.2, 0, 7 ); ctx.stroke(); }
			ctx.font = font( 4.3 );
			const w = Math.min( step - 2, 44 );
			const align = first ? 'left' : last ? 'right' : 'center';
			const lx = first ? x - 3 : last ? x + 3.5 : x;
			text( ctx, fit( ctx, first ? 'HERE' : nd.l, w ), lx, y + ( k % 2 ? - 5.5 : 9 ), { size: 4.3, color: first ? C.text : last ? C.amber : C.text, align } );

		} );

		ctx.font = font( 5.8 );
		const line = c.transit ? `in the throat, ${ hops > 1 ? hops + ' jumps to go' : 'arriving' }` : c.loading ? 'charting the route' : c.direct ? 'no wormhole route, direct jump' : `${ hops } jump${ hops === 1 ? '' : 's' }, next through ${ route[ 1 ] }`;
		text( ctx, fit( ctx, line, 134 ), 8, 56, { size: 5.8, color: c.loading ? C.dim : C.text } );
		const lk = Number.isFinite( c.links ) ? `${ c.dest } opens ${ c.links } wormhole${ c.links === 1 ? '' : 's' }` : `charting ${ c.dest }'s links`;
		ctx.font = font( 5.3 );
		text( ctx, fit( ctx, lk, 134 ), 8, 65, { size: 5.3, color: C.dim } );

		for ( const k in BTN ) {

			const b = BTN[ k ], off = k === 'courseJump' && ! c.canJump, pri = k === 'courseJump';
			const lbl = pri && c.transit ? 'JUMPING' : b.label;
			ctx.fillStyle = this.hot === k && ! off ? C.btnHover : pri && ! off ? '#2a1a05' : C.btnBg;
			ctx.fillRect( b.x, BTN_Y, b.w, BTN_H );
			ctx.strokeStyle = pri && ! off ? C.amber : C.primaryBorder;
			ctx.lineWidth = pri ? 0.5 : 0.4;
			ctx.strokeRect( b.x + 0.2, BTN_Y + 0.2, b.w - 0.4, BTN_H - 0.4 );
			text( ctx, lbl, b.x + b.w / 2, BTN_Y + 7.9, { size: pri ? ( c.transit ? 5.6 : 6.5 ) : 5.8, color: pri && c.transit ? C.amber : off ? C.dim : pri ? C.amber : C.text, align: 'center', weight: pri ? 600 : 400, ls: pri ? 0.8 : 0 } );

		}

	}

}
