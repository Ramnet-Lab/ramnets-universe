// ARCHIVE: the library record of the world the ship has selected ( a repository; a moon reads as its world, nothing selected reads the
// system's most starred ). What it is written in ( GitHub's language byte shares, in linguist colours ), what it is built on ( the
// dependencies in its manifest ), what terms it is under ( its licence file, matched to SPDX ), and its record: releases and their
// cadence, stars, forks, branches, size, first and last push, whether it is deployed. Every value carries where it came from ( graph,
// api, raw, derived ). PREV / NEXT step through the system's worlds ( selecting them ), SCAN fetches the full record now.
// Detail comes from src/science/RepoData.js ( shared with the science station's instruments ); the licence from data.license.

import { CrewScreen, K, W, H, text, font, fit, num, ago } from './ui.js';
import { repoInfo, requestDetail, LANG_COLOR } from '../../science/RepoData.js';
import { license } from './data.js';

const SRC = { api: K.good, raw: K.good, graph: '#3f6f86', derived: '#3f6f86', inferred: '#3f6f86' };

export class ArchiveScreen extends CrewScreen {

	constructor( deck ) {

		super( deck, 'ARCHIVE', 3 );
		this.btn( 'prev', 10, H - 32, 44, 24, '◀', { size: 10 } );
		this.btn( 'next', 58, H - 32, 44, 24, '▶', { size: 10 } );
		this.btn( 'scan', 106, H - 32, 70, 24, 'SCAN', { size: 9, primary: true } );
		this._asked = null;

	}

	// the system's worlds, most starred first, and the one on file
	worlds() {

		const w = this.app && this.app.world;
		return w && ! w.isPrologue ? w.bodies.filter( ( b ) => ( b.kind === 'planet' || b.kind === 'fork' ) && b.repo ).sort( ( a, b ) => ( b.repo.stars || b.repo.sg || 0 ) - ( a.repo.stars || a.repo.sg || 0 ) ) : [];

	}

	current() {

		const app = this.app, w = app && app.world;
		if ( ! w ) return null;
		let b = app.selected >= 0 ? w.bodies[ app.selected ] : null;
		if ( b && b.kind === 'moon' ) b = w.bodies[ b.parent ] || null;
		return b && b.repo ? b : this.worlds()[ 0 ] || null;

	}

	tick() {

		// the record on file is fetched once it has been on screen for a tick ( RepoData keeps it, rate-limit aware )
		const b = this.current();
		if ( b && this._asked !== b.repo ) { this._asked = b.repo; requestDetail( b.repo ); }

	}

	body( ctx ) {

		const b = this.current(), info = b ? repoInfo( b.repo ) : null;
		const status = ! info ? [ 'NO RECORD', K.dim ] : info.fetched ? [ 'FULL RECORD', K.good ] : [ String( info.status ).toUpperCase(), info.status === 'rate limited' ? K.warn : K.amber ];
		this.header( ctx, info ? `library record · ${ info.full || info.name }` : 'library record', status );
		const list = this.worlds();
		this.button( 'prev' ).disabled = this.button( 'next' ).disabled = list.length < 2;
		this.button( 'scan' ).disabled = ! info || info.fetched;
		if ( ! info ) { text( ctx, 'no world on file: select one at the helm or on SURVEY', W / 2, 200, { size: 11, color: K.dim, align: 'center' } ); return; }

		// title block
		ctx.font = font( 20, 600 );
		text( ctx, fit( ctx, info.name, 420 ), 14, 62, { size: 20, color: K.bright, weight: 600 } );
		const tags = [ info.fork ? 'FORK' : null, info.archived ? 'ARCHIVED' : null, info.deployed ? 'DEPLOYED' : null ].filter( Boolean );
		let tx = 14 + Math.min( 420, ctx.measureText( info.name ).width ) + 12;
		for ( const t of tags ) { ctx.font = font( 8, 600 ); const tw = ctx.measureText( t ).width + 10; ctx.strokeStyle = K.amber; ctx.strokeRect( tx + 0.5, 49.5, tw, 15 ); text( ctx, t, tx + 5, 60, { size: 8, color: K.amber, weight: 600 } ); tx += tw + 6; }
		ctx.font = font( 10 );
		text( ctx, fit( ctx, info.description || 'no description on file', W - 28 ), 14, 80, { size: 10, color: K.text } );
		let cx = 14;
		for ( const t of ( info.topics || [] ).slice( 0, 8 ) ) { ctx.font = font( 8 ); const tw = ctx.measureText( t ).width + 12; if ( cx + tw > W - 14 ) break; ctx.fillStyle = K.track; ctx.fillRect( cx, 88, tw, 15 ); text( ctx, t, cx + 6, 99, { size: 8, color: K.cyan } ); cx += tw + 5; }

		// languages
		this.frame( ctx, 10, 110, 300, 150, 'LANGUAGES', info.languages[ 0 ] ? info.languages[ 0 ].src : '' );
		let x = 20;
		const bw = 280;
		for ( const l of info.languages ) { const w = bw * l.share; ctx.fillStyle = LANG_COLOR[ l.name ] || '#7a8a99'; ctx.fillRect( x, 132, Math.max( 1, w - 1 ), 12 ); x += w; }
		info.languages.slice( 0, 5 ).forEach( ( l, i ) => {

			const y = 166 + i * 18;
			ctx.fillStyle = LANG_COLOR[ l.name ] || '#7a8a99';
			ctx.fillRect( 20, y - 8, 8, 8 );
			text( ctx, l.name, 36, y, { size: 10, color: K.bright } );
			text( ctx, ( l.share * 100 ).toFixed( l.share < 0.1 ? 1 : 0 ) + '%', 260, y, { size: 10, color: K.text, align: 'right' } );
			text( ctx, l.src, 300, y, { size: 7, color: SRC[ l.src ] || K.dim, align: 'right' } );

		} );

		// dependencies
		this.frame( ctx, 320, 110, 390, 150, 'DEPENDENCIES', info.manifest || ( info.libs.length ? 'inferred from the graph' : '' ) );
		if ( ! info.libs.length ) text( ctx, info.fetched ? 'no manifest found' : 'awaiting scan', 515, 190, { size: 10, color: K.dim, align: 'center' } );
		info.libs.slice( 0, 14 ).forEach( ( l, i ) => {

			const col = i < 7 ? 0 : 1, y = 134 + ( i % 7 ) * 17, x0 = 330 + col * 190;
			ctx.font = font( 10 );
			text( ctx, fit( ctx, l.name, 120 ), x0, y + 4, { size: 10, color: l.dev ? K.dim : K.bright } );
			text( ctx, ( l.eco || '' ) + ( l.dev ? ' dev' : '' ), x0 + 176, y + 4, { size: 7, color: SRC[ l.src ] || K.dim, align: 'right' } );

		} );
		if ( info.libs.length > 14 ) text( ctx, `+${ info.libs.length - 14 } more`, 700, 254, { size: 8, color: K.dim, align: 'right' } );

		// the record
		this.frame( ctx, 10, 268, 700, 92, 'RECORD', '' );
		const lic = license( b.repo ), rel = info.releases;
		const cells = [
			[ 'LICENCE', lic.id ? lic.id === 'none' ? 'none' : lic.id : lic.status === 'error' ? '?' : '…', lic.id ? 'raw' : '--' ],
			[ 'RELEASES', rel ? String( rel.count ) + ( rel.count >= 30 ? '+' : '' ) : info.fetched ? '0' : '--', rel ? 'api' : '--' ],
			[ 'LATEST', rel && rel.tag ? rel.tag : '--', rel ? 'api' : '--' ],
			[ 'CADENCE', rel && rel.cadenceDays ? Math.round( rel.cadenceDays ) + ' d' : '--', rel && rel.cadenceDays ? 'derived' : '--' ],
			[ 'STARS', num( info.stars ), 'graph' ], [ 'FORKS', num( info.forks ), info.forks == null ? '--' : 'graph' ],
			[ 'BRANCHES', num( info.branches ), info.branches == null ? '--' : 'graph' ], [ 'SIZE', info.sizeKB == null ? '--' : info.sizeKB > 1024 ? ( info.sizeKB / 1024 ).toFixed( 1 ) + ' MB' : info.sizeKB + ' KB', info.sizeKB == null ? '--' : 'graph' ],
			[ 'PUSHED', info.pushed ? ago( info.pushed ) + ' ago' : '--', info.pushed ? 'graph' : '--' ], [ 'CREATED', info.created ? new Date( info.created ).toISOString().slice( 0, 10 ) : '--', info.created ? 'graph' : '--' ],
		];
		cells.forEach( ( [ k, v, s ], i ) => {

			const cx = 20 + ( i % 5 ) * 138, cy = 292 + Math.floor( i / 5 ) * 36;
			text( ctx, k, cx, cy, { size: 7, color: K.dim, ls: 1 } );
			ctx.font = font( 12, 500 );
			text( ctx, fit( ctx, v, 100 ), cx, cy + 16, { size: 12, color: K.bright, weight: 500 } );
			if ( s !== '--' ) text( ctx, s, cx + 128, cy, { size: 7, color: SRC[ s ] || K.dim, align: 'right' } );

		} );

		const i = list.indexOf( b );
		text( ctx, list.length ? `world ${ i + 1 } of ${ list.length } in ${ this.app.world.login }` : '', 186, H - 16, { size: 9, color: K.dim } );

	}

	press( btn ) {

		const app = this.app, list = this.worlds(), b = this.current();
		if ( btn.id === 'scan' && b ) { requestDetail( b.repo ); license( b.repo ); return { op: 'scan', name: b.repo.name }; }
		if ( ( btn.id === 'prev' || btn.id === 'next' ) && list.length && app.selectByName ) {

			const i = Math.max( 0, list.indexOf( b ) ), n = list[ ( i + ( btn.id === 'next' ? 1 : list.length - 1 ) ) % list.length ];
			app.selectByName( n.repo.name );
			return { op: 'select', name: n.repo.name };

		}

		return null;

	}

}
