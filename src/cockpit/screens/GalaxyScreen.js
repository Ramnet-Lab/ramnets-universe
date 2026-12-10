import { C, Screen, text, fit, font } from './theme.js';

const CHART_V0 = 70 / 86; // the button line, from the top ( the canvas is 86 logical px tall )

// The galaxy: how many systems are charted ( the live graph's total, counting up while the full graph loads ), the system the
// craft is in, its wormholes and followed accounts. Its '[G] open chart' line opens the galaxy chart.

export class GalaxyScreen extends Screen {

	constructor() {

		super( 600, 344 );
		this.hot = false;
		this.g = { systems: 0, followed: 0, system: '', wormholes: NaN, loading: true }; // until the feed's first update ( CockpitFeed._galaxy )

	}

	setGalaxy( g ) {

		const o = this.g;
		const n = { ...o, ...g };
		if ( n.systems === o.systems && n.followed === o.followed && n.system === o.system && n.wormholes === o.wormholes && n.loading === o.loading ) return;
		this.g = n;
		this.dirty = true;

	}

	// the '[G] open chart' line is the chart's button; a click anywhere else zooms onto the screen
	hit( u, v ) {

		return v >= CHART_V0 && u <= 0.75 ? { type: 'chart' } : null;

	}

	hover( u, v ) {

		const on = u >= 0 && v >= CHART_V0 && u <= 0.75;
		if ( on !== this.hot ) { this.hot = on; this.dirty = true; }

	}

	paint( ctx ) {

		const g = this.g;
		ctx.fillStyle = C.bg;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( 4, 4 );
		text( ctx, 'GALAXY', 8, 14, { size: 6, color: C.dim, ls: 1 } );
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

}
