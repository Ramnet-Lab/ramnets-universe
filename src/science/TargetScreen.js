// TARGET strip: what the instruments study. Its name and kind, the geometry from the craft ( range, light-time, relative and radial
// velocity, shift, bearing ) and its GitHub facts, each value with its source tag ( graph, api, raw, derived ). PREV / NEXT step
// through the sources, NAV hands the target to the nav computer ( setCourse; a wormhole through anomalies.target ), CENTRE
// studies the system's centre.

import { SciScreen, SC, text, font, fit } from './ui.js';
import { fmtDist, fmtSecs, fmtT, clock } from './physics.js';

const W = 640, H = 120;
const KIND = { star: 'STAR', hole: 'BLACK HOLE', planet: 'PLANET · REPO', fork: 'FORK · REPO', moon: 'MOON · BRANCH', wormhole: 'WORMHOLE · FOLLOW', far: 'DISTANT HOLE · ACCOUNT' };

export const ago = ( t, now = clock.now() ) => {

	if ( ! t ) return '--';
	const d = ( now - t ) / 864e5;
	return d < 1 ? 'today' : d < 60 ? Math.round( d ) + 'd ago' : d < 730 ? Math.round( d / 30.4 ) + 'mo ago' : ( d / 365 ).toFixed( 1 ) + 'y ago';

};
const num = ( n ) => n == null ? '--' : n >= 1e4 ? ( n / 1e3 ).toFixed( n >= 1e5 ? 0 : 1 ) + 'k' : String( n );

export class TargetScreen extends SciScreen {

	constructor( deck ) {

		super( deck, W, H, 6 );
		this.btn( 'prev', 10, 92, 44, 22, 'PREV', { size: 10 } );
		this.btn( 'next', 58, 92, 44, 22, 'NEXT', { size: 10 } );
		this.btn( 'nav', 106, 92, 44, 22, 'NAV', { primary: true, size: 10 } );
		this.btn( 'centre', 154, 92, 58, 22, 'CENTRE', { size: 10 } );

	}

	// the facts row for the target: [ label, value, src ]
	facts( t ) {

		const sky = this.sky, w = sky.app.world, c = w.center || {};
		if ( t.kind === 'planet' || t.kind === 'fork' || t.kind === 'moon' ) {

			const i = t.traits.info;
			if ( ! i ) return [];
			const lang = i.languages[ 0 ];
			const rel = i.releases;
			return [
				[ 'LANG', lang ? lang.name : '--', lang ? `${ Math.round( lang.share * 100 ) }% ${ lang.src }` : 'graph' ],
				[ 'STARS', num( i.stars ), 'graph' ],
				t.kind === 'moon' ? [ 'BRANCH OF', t.traits.branchOf || '--', 'graph' ] : [ 'FORKS', num( i.forks ), i.forks == null ? '--' : 'graph' ],
				[ 'PUSHED', ago( i.pushed ), i.pushed ? 'graph' : '--' ],
				[ 'DEPLOYED', i.deployed == null ? '?' : i.deployed ? 'yes' : 'no', i.deployed == null ? '--' : 'graph' ],
				[ 'RELEASES', rel ? `${ rel.count }${ rel.cadenceDays ? ' /' + Math.round( rel.cadenceDays ) + 'd' : '' }` : i.status === 'fetching' || i.status === 'queued' ? '...' : '--', rel ? 'api' : i.status === 'rate limited' ? 'limit' : '--' ],
			];

		}

		if ( t.kind === 'star' || t.kind === 'hole' ) {

			const repos = ( w.bodies || [] ).filter( ( b ) => b.kind === 'planet' || b.kind === 'fork' ).length;
			const sig = sky.signature( t.kind === 'star' ? 'account' : 'top' );
			return [
				[ 'ACCOUNT', w.login || '--', 'graph' ], [ 'FOLLOWERS', num( c.fw ), 'graph' ], [ 'DEPLOYS', c.dp == null ? '?' : num( c.dp ), c.dp == null ? '--' : 'graph' ],
				[ 'REPOS', num( w.repoTotal ?? repos ), 'graph' ], [ 'TOP LANG', sig.languages[ 0 ] ? sig.languages[ 0 ].name : '--', 'derived' ],
				t.kind === 'star' ? [ 'TEMP', fmtT( c.temp ), 'derived' ] : [ 'DISK', fmtDist( c.diskOut ), 'derived' ],
			];

		}

		if ( t.kind === 'wormhole' || t.kind === 'far' ) {

			const a = sky._account( t.name ), repos = sky._accountRepos( t.name );
			const sig = sky.signature( t.kind === 'far' ? 'far' : 'worm', t.name );
			return [
				[ 'ACCOUNT', t.name, 'graph' ], [ 'FOLLOWERS', a ? num( a.fw ) : '--', a ? 'graph' : '--' ], [ 'REPOS', a ? num( a.rp ) : '--', a ? 'graph' : '--' ],
				[ 'FOLLOWS', a && a.follows ? num( a.follows.length ) : '--', a ? 'graph' : '--' ], [ 'TOP LANG', sig.languages[ 0 ] ? sig.languages[ 0 ].name : '--', 'derived' ],
				[ 'TOP REPO', repos[ 0 ] ? repos[ 0 ].name : '--', repos[ 0 ] ? 'graph' : '--' ],
			];

		}

		return [];

	}

	_navState() {

		const t = this.sky.target;
		for ( const b of this.buttons ) if ( b.id === 'nav' ) b.disabled = ! t || ! t.select;

	}

	btnAt( x, y ) {

		this._navState(); // the target can change between paints
		return super.btnAt( x, y );

	}

	paint( ctx ) {

		ctx.fillStyle = SC.bg;
		ctx.fillRect( 0, 0, W, H );
		const t = this.sky.target;
		this._navState();
		if ( ! t ) { text( ctx, 'NO TARGET', 10, 40, { size: 14, color: SC.dim } ); this.drawButtons( ctx ); return; }

		text( ctx, KIND[ t.kind ] || t.kind.toUpperCase(), 10, 16, { size: 9, color: SC.amber, ls: 1.5, weight: 600 } );
		ctx.font = font( 16, 600 );
		text( ctx, fit( ctx, t.name, 200 ), 10, 38, { size: 16, color: SC.bright, weight: 600 } );
		const info = t.traits && t.traits.info;
		const sub = info ? info.description || info.full || '' : t.kind === 'wormhole' ? `follow link ${ this.sky.system } to ${ t.name }` : t.kind === 'far' ? 'beyond this system: fly the galaxy chart' : `${ this.sky.system } system centre`;
		ctx.font = font( 9 );
		text( ctx, fit( ctx, sub, 200 ), 10, 54, { size: 9, color: SC.dim } );
		const course = this.sky.app.course;
		if ( course && course === t.select ) text( ctx, 'COURSE LAID IN', 10, 76, { size: 9, color: SC.good, ls: 1, weight: 600 } );
		else if ( info && info.status ) text( ctx, `github: ${ info.status }${ info.manifest ? ' · ' + info.manifest : '' }`, 10, 76, { size: 8, color: SC.dim } );

		ctx.fillStyle = SC.rule;
		ctx.fillRect( 218, 8, 1, H - 16 );

		const sg = ( v, n ) => ( v >= 0 ? '+' : '-' ) + Math.abs( v ).toFixed( n );
		const far = t.kind === 'far';
		const geo = [
			[ 'RANGE', far ? 'galactic' : fmtDist( t.dist ), far ? 'derived' : 'nav' ],
			[ 'LIGHT-TIME', far ? '--' : fmtSecs( t.lightS ), far ? '--' : 'nav' ],
			[ 'V REL', far ? '--' : t.vRel.toFixed( 3 ) + 'c', far ? '--' : 'nav' ],
			[ 'V RAD', sg( t.betaR, 3 ) + 'c', 'nav' ],
			[ 'Z', sg( this.sky.spectrum( t ).z1 - 1, 4 ), 'spectro' ],
			[ 'AZ / EL', `${ Math.round( t.az * 57.2958 ) }/${ Math.round( t.el * 57.2958 ) }`, 'ship' ],
		];
		this._row( ctx, geo, 228, 14 );
		this._row( ctx, this.facts( t ), 228, 66 );
		this.drawButtons( ctx );

	}

	_row( ctx, cells, x0, y0 ) {

		const cw = 68;
		cells.forEach( ( [ k, v, src ], i ) => {

			const x = x0 + i * cw;
			text( ctx, k, x, y0 + 8, { size: 8, color: SC.dim, ls: 0.8 } );
			ctx.font = font( 12, 500 );
			const size = ctx.measureText( v ).width > cw - 6 ? 10 : 12;
			ctx.font = font( size, 500 );
			text( ctx, fit( ctx, v, cw - 6 ), x, y0 + 25, { size, color: SC.bright, weight: 500 } );
			if ( src && src !== '--' ) text( ctx, src, x, y0 + 38, { size: 7, color: / (api|raw)$|^(api|raw)$/.test( src ) ? SC.good : src === 'limit' ? SC.warn : '#3f6f86' } );

		} );

	}

	press( b ) {

		const sky = this.sky, list = sky.sources, t = sky.target;
		if ( b.id === 'prev' || b.id === 'next' ) {

			if ( ! list.length ) return null;
			const i = Math.max( 0, list.findIndex( ( s ) => t && s.key === t.key ) );
			const n = list[ ( i + ( b.id === 'next' ? 1 : list.length - 1 ) ) % list.length ];
			sky.pick( n.key );
			return { op: 'target', key: n.key };

		}

		if ( b.id === 'centre' ) { sky.pick( 'centre' ); return { op: 'target', key: 'centre' }; }
		if ( b.id === 'nav' && t && t.select ) return this.deck.toNav( t );
		return null;

	}

}
