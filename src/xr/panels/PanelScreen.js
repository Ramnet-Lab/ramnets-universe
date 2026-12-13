import { Screen, fit } from '../../cockpit/screens/theme.js';
import { K, SANS, MONO, paneFrame } from '../../cockpit/holo/style.js';

// Layout pixels and physical width in ship metres. The menu and its Controls page share one screen.
export const PANELS = {
	prompt: [ 640, 88, 0.64 ],
	status: [ 800, 148, 0.94 ],
	menu: [ 800, 516, 1.04 ],
	card: [ 800, 402, 1.00 ],
	nav: [ 800, 172, 1.00 ],
};

const PAD = 28;
const QUALITY = [ 'low', 'medium', 'high' ];

function lines( ctx, text, width ) {

	const out = [];
	let line = '';
	for ( const word of String( text || '' ).trim().split( /\s+/ ) ) {

		const next = line ? line + ' ' + word : word;
		if ( line && ctx.measureText( next ).width > width ) { out.push( line ); line = word; } else line = next;

	}
	if ( line ) out.push( line );
	return out;

}

export class PanelScreen extends Screen {

	constructor( kind, owner ) {

		const [ w, h ] = PANELS[ kind ];
		super( w, h, 1.5 );
		this.kind = kind;
		this.owner = owner;
		this.buttons = [];
		this.over = null;
		this.page = 0;
		this.pages = 1;

	}

	changed() {

		this.buttons.length = 0; // old buttons stop working even before the next texture upload
		this.over = null;
		this.dirty = true;

	}

	at( u, v ) {

		const x = u * this.width, y = v * this.height;
		return this.buttons.find( ( b ) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h )?.id || null;

	}

	hover( u, v ) {

		const id = this.at( u, v );
		if ( id !== this.over ) { this.over = id; this.dirty = true; }

	}

	hit( u, v ) { return this.at( u, v ) || 'surface'; } // a press in the margin stays on this screen

	wheel( dy ) {

		if ( this.kind === 'card' && dy ) this.turn( Math.sign( dy ) );

	}

	turn( step ) {

		const page = Math.min( this.pages - 1, Math.max( 0, this.page + step ) );
		if ( this.page !== page ) { this.page = page; this.changed(); }

	}

	label( str, x, y, size = 26, color = K.text, width = this.width - x - PAD, face = SANS( size ) ) {

		const c = this.ctx;
		c.font = face; c.fillStyle = color; c.textAlign = 'left'; c.textBaseline = 'middle';
		c.fillText( fit( c, String( str ), width ), x, y );

	}

	rule( y ) {

		this.ctx.fillStyle = K.rule;
		this.ctx.fillRect( PAD, y, this.width - PAD * 2, 1.5 );

	}

	button( id, label, x, y, w, h, tone = '', size = 26 ) {

		const c = this.ctx, hover = this.over === id;
		const active = tone === 'primary' || tone === 'selected', engaged = tone === 'engaged';
		c.fillStyle = engaged ? '#432d13' : hover ? '#225365' : active ? '#164455' : '#0c2531';
		c.strokeStyle = hover ? K.bright : engaged ? K.amber : active ? K.accent : '#458094';
		c.lineWidth = hover ? 3 : 1.5;
		c.beginPath(); c.moveTo( x, y ); c.lineTo( x + w - 9, y ); c.lineTo( x + w, y + 9 );
		c.lineTo( x + w, y + h ); c.lineTo( x + 9, y + h ); c.lineTo( x, y + h - 9 ); c.closePath();
		c.fill(); c.stroke();
		if ( active || engaged ) { c.fillStyle = engaged ? K.amber : K.accent; c.fillRect( x + 1, y + 2, 4, h - 13 ); }
		c.font = SANS( size, 600 ); c.fillStyle = engaged ? K.amber : K.bright; c.textAlign = 'center'; c.textBaseline = 'middle';
		c.fillText( fit( c, label, w - 20 ), x + w / 2, y + h / 2 );
		this.buttons.push( { id, x, y, w, h } );

	}

	paint( ctx ) {

		this.buttons.length = 0;
		const field = ctx.createLinearGradient( 0, 0, this.width, this.height );
		field.addColorStop( 0, '#102d38' ); field.addColorStop( 1, '#041018' );
		ctx.fillStyle = field; ctx.fillRect( 0, 0, this.width, this.height );
		paneFrame( ctx, this.width, this.height );
		switch ( this.kind ) {

			case 'menu': if ( this.owner.controls ) this.controls(); else this.menu(); break;
			case 'card': if ( this.owner.info ) this.card(); break;
			case 'nav': this.nav(); break;
			case 'prompt': this.prompt(); break;
			case 'status': this.status(); break;

		}
		this.onPaint();

	}

	menu() {

		const p = this.owner;
		this.label( 'VR menu', PAD, 52, 46, K.bright, 600, SANS( 46, 600 ) );
		this.label( 'Y / B   Close', 590, 52, 20, K.dim, 190, MONO( 20 ) );
		this.rule( 94 );
		this.button( 'resume', 'Resume', PAD, 121, 358, 68, 'primary', 30 );
		this.button( 'recenter', 'Recenter', 410, 121, 362, 68 );
		this.label( 'Quality', PAD, 252, 30 );
		QUALITY.forEach( ( q, i ) => this.button( q, q[ 0 ].toUpperCase() + q.slice( 1 ), 270 + 171 * i, 221, 160, 62, q === p.quality ? 'selected' : '' ) );
		this.label( 'Planet labels', PAD, 340, 30 );
		this.button( 'labels', p.app.labels ? 'On' : 'Off', 612, 309, 160, 62, p.app.labels ? 'selected' : '' );
		this.rule( 398 );
		this.button( 'controls', 'Controls', PAD, 421, 358, 66 );
		this.button( 'exit', 'Exit VR', 410, 421, 362, 66 );

	}

	controls() {

		this.label( 'Controls', PAD, 47, 42, K.bright, 600, SANS( 42, 600 ) );
		this.button( 'back', 'Back', 644, 20, 128, 51 );
		this.rule( 84 );
		const row = ( key, value, y, x = PAD, w = 744 ) => {

			this.label( key, x, y, 22, K.accent, 169, MONO( 20 ) );
			this.label( value, x + 176, y, 25, K.text, w - 176 );

		};
		row( 'Trigger', 'Either laser clicks. Hold to drag.', 111 );
		row( 'Other seats', 'Aim at a scrollable screen. Use that hand’s stick.', 145 );
		this.label( 'The last hand used controls the pointer.', PAD + 176, 176, 21, K.dim );
		row( 'A', 'Interact / sit', 217, PAD, 375 ); row( 'Y', 'Toggle menu', 217, 413, 360 );
		row( 'B', 'Leave full screen, close card or stand up', 252 );
		row( 'X · hold', 'Talk to MARS', 287, PAD, 375 );
		this.label( 'Press R stick', 413, 287, 20, K.accent, 222, MONO( 20 ) );
		this.label( 'Recenter', 643, 287, 25 );
		this.rule( 314 );
		this.label( 'On foot', PAD, 349, 29, K.accent, 350, SANS( 29, 600 ) );
		this.label( 'At the helm', 413, 349, 29, K.accent, 360, SANS( 29, 600 ) );
		this.label( 'L stick   Walk where you look', PAD, 389, 24, K.text, 369 );
		this.label( 'L stick press   Toggle run', PAD, 427, 24, K.text, 369 );
		this.label( 'R stick   Snap turn 30°', PAD, 459, 24, K.text, 369 );
		this.label( 'R stick   Scroll a screen in reach', PAD, 491, 24, K.text, 369 );
		this.label( 'L stick   Throttle ↕  /  roll ↔', 413, 389, 24 );
		this.label( 'R stick   Pitch / yaw · push to dive', 413, 427, 24 );
		this.label( 'L grip    Hold for afterburner', 413, 465, 24 );
		this.label( 'Both sticks always fly.', 413, 495, 21, K.dim );

	}

	card() {

		const p = this.owner, i = p.info, w = this.width - 2 * PAD;
		this.label( [ i.kicker || 'Project', i.status ].filter( Boolean ).join( '  /  ' ).toUpperCase(), PAD, 30, 19, K.accent, 590, MONO( 19 ) );
		this.label( i.title || i.name, PAD, 79, 39, K.bright, 610, SANS( 39, 600 ) );
		this.button( 'close', 'Close', 654, 24, 118, 53 );
		this.label( i.sub || '', PAD, 119, 22, K.dim, w );
		this.rule( 142 );
		const c = this.ctx;
		if ( p.linkAddress ) {

			this.label( 'Open this link after leaving VR', PAD, 174, 28, K.bright );
			c.font = MONO( 21 );
			const count = Math.max( 1, Math.floor( w / c.measureText( 'M' ).width ) );
			this.pages = Math.ceil( p.linkAddress.length / ( count * 3 ) );
			for ( let j = 0; j < 3; j ++ ) {

				const at = ( this.page * 3 + j ) * count;
				this.label( p.linkAddress.slice( at, at + count ), PAD, 211 + 27 * j, 21, K.accent, w, MONO( 21 ) );

			}
			this.button( 'linkBack', 'Back to project', PAD, 292, w, 52 );
			this.pageButtons();
			return;

		}
		c.font = SANS( 25 );
		const body = lines( c, i.classified ? 'Classified' : i.desc || 'No description.', w );
		if ( ! i.classified ) {

			if ( i.stack?.length ) body.push( ...lines( c, 'Stack   ' + i.stack.join( ' · ' ), w ) );
			if ( i.branches?.length ) {

				const more = Math.max( 0, ( i.branchCount || 0 ) - i.branches.length );
				body.push( ...lines( c, 'Branches   ' + i.branches.join( ' · ' ) + ( more ? '  +' + more : '' ), w ) );

			}

		}
		const s = i.science;
		if ( s ) body.push( ...lines( c, `Orbit  ${ s.r.toFixed( 1 ) } M     Speed  ${ s.v.toFixed( 2 ) } c     Clock  ${ s.clock.toFixed( 3 ) }`, w ) );
		for ( const d of i.dest || [] ) body.push( ...lines( c, [ d.label, d.value, d.unit ].filter( ( v ) => v != null ).join( '  ' ), w ) );
		const actions = p.links.map( ( l, n ) => [ 'link:' + n, l.href[ 0 ] === '#' ? l.label : l.label + ' ↗' ] );
		if ( i.jump ) actions.push( [ 'jump', 'Jump now' ] );
		if ( i.fly ) actions.push( [ 'fly', 'Fly to' ] );
		this.pages = Math.max( 1, Math.ceil( body.length / 4 ), Math.ceil( actions.length / 3 ) );
		this.page = Math.min( this.page, this.pages - 1 );
		const start = Math.min( this.page, Math.ceil( body.length / 4 ) - 1 ) * 4;
		body.slice( start, start + 4 ).forEach( ( line, j ) => this.label( line, PAD, 172 + j * 29, 25, i.classified ? K.amber : K.text ) );
		const first = Math.max( 0, Math.min( this.page, Math.ceil( actions.length / 3 ) - 1 ) * 3 );
		const group = actions.slice( first, first + 3 ), bw = ( w - ( group.length - 1 ) * 12 ) / Math.max( 1, group.length );
		group.forEach( ( [ id, label ], j ) => this.button( id, label, PAD + j * ( bw + 12 ), 292, bw, 52 ) );
		if ( p.links.some( ( l ) => l.href[ 0 ] !== '#' ) ) this.label( 'External links may open outside VR.', PAD, 371, 22, K.dim, 470 );
		this.pageButtons();

	}

	pageButtons() {

		if ( this.pages <= 1 ) return;
		if ( this.page ) this.button( 'previous', '‹', 569, 352, 56, 40 );
		this.label( ( this.page + 1 ) + '/' + this.pages, 635, 372, 18, K.text, 70, MONO( 18 ) );
		if ( this.page + 1 < this.pages ) this.button( 'next', '›', 716, 352, 56, 40 );

	}

	nav() {

		const p = this.owner, s = p.app.holo.navState, on = s?.on;
		this.label( 'NAV COMPUTER', PAD, 25, 18, K.accent, 700, MONO( 18 ) );
		const warp = p.info?.nav?.warp;
		this.button( 'auto', on === 'auto' ? 'Cancel autopilot' : 'Engage autopilot', PAD, 47, warp ? 462 : 744, 54, on === 'auto' ? 'engaged' : 'primary' );
		if ( warp ) this.button( 'warp', on === 'warp' ? 'Cancel warp' : 'Warp', 506, 47, 266, 54, on === 'warp' ? 'engaged' : '' );
		this.ctx.font = SANS( 23 );
		lines( this.ctx, ( on ? s?.text : s?.hint ) || '', 744 ).slice( 0, 2 ).forEach( ( line, j ) => this.label( line, PAD, 125 + 26 * j, 23, K.text ) );

	}

	prompt() {

		const t = this.owner.target;
		if ( ! t ) return;
		if ( ! t.loading ) this.button( 'interact', 'A', 13, 12, 64, 64, 'primary', 33 );
		this.label( t.text, t.loading ? 23 : 98, 44, 35, K.bright, t.loading ? 594 : 526, SANS( 35, 600 ) );
		if ( ! t.loading ) this.buttons[ 0 ] = { id: 'interact', x: 0, y: 0, w: this.width, h: this.height };

	}

	status() {

		const p = this.owner, c = this.ctx;
		const action = p.statusAction;
		this.label( p.statusTitle || 'Ship status', PAD, 28, 20, K.accent, 744, MONO( 20 ) );
		c.font = SANS( 26 );
		const width = action === 'reset' ? 445 : action ? 558 : 744;
		const message = lines( c, p.statusText, width );
		( p.statusTitle === 'MARS' ? message.slice( - 3 ) : message.slice( 0, 3 ) ).forEach( ( line, j ) => this.label( line, PAD, 65 + 31 * j, 26, K.text, width ) );
		if ( action === 'reset' ) {

			this.button( 'cancelReset', 'Cancel', 488, 60, 136, 60 );
			this.button( 'reset', 'Reset', 636, 60, 136, 60 );

		} else if ( action ) this.button( action, action === 'skip' ? 'Skip' : 'Return', 606, 60, 166, 60 );

	}

}
