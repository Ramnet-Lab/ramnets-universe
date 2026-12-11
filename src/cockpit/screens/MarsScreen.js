import { C, Screen, text, fit, font } from './theme.js';

// TARS' display: the 3 : 1 window high on his two inner bars ( layout MARS.screen ), 240 x 80 units at 4 px a unit. The feed or the
// conversation on the left, his settings, cue light, TALK button and, while he speaks, the level meter on the right ( after ghzgod's
// TarsScreen ).
const S = 4;
const PANE_L = [ 3, 3, 147, 74 ], PANE_R = [ 157, 3, 80, 74 ];
const SEAM = [ 152, 3, 3, 74 ];
const ROW = 7.6, VISIBLE = 8, FEED_X = 7, FEED_W = 139, SET_X = 162;
const TONE = { info: C.marsFeed, new: C.marsNew, warn: C.amber };
const DRIP = 2;
const TALK = 3.2; // s the cue light blinks after TARS says something
const METER_BARS = 14;

const TALK_BTN = [ 162, 50, 70, 10 ]; // the TALK button in the settings pane ( screen units before the x4 scale )
const CHAT_IDLE = 90; // s after the last word that the feed pane keeps showing the conversation
const CHAT_ROWS = 8;
const WHO = { you: 'YOU ', mars: 'TARS ' };
const CHAT_TONE = { you: C.marsNew, mars: C.marsGreenHead };

const SETTINGS = [ [ 'HONESTY', 0.9, '90%', 20 ], [ 'HUMOR', 0.75, '75%', 29 ], [ 'DISCRETION', 1, '100%', 38 ] ];

export class MarsScreen extends Screen {

	constructor() {

		super( 960, 320 );
		this.speaking = false; // a line's audio is playing ( set by the voice at its start and end )
		this.level = 0; // 0..1, the voice's level, smoothed ( the meter and the segments' speech motion )
		this.levelRaw = 0;
		this.lines = [];
		this.queue = [];
		this.drip = 0;
		this.t = 0;
		this.blink = true;
		this.talk = 0; // seconds of blinking left
		this.poll = 0;
		this.pollT = 0;
		this.pollShown = 0;
		this.truncate = true;
		this.chat = []; // the conversation: { who: 'you' | 'mars', text, live }
		this.talking = false; // the text box is open
		this.chatT = - 1e9; // this.t of the last conversation line
		this.status = ''; // 'warming up: 37%', 'listening', 'thinking' ...
		this.talkHover = false;

	}

	// a conversation line. live: Mars' answer still streaming, so the next call for him replaces it
	chatLine( who, text, live = false ) {

		const last = this.chat[ this.chat.length - 1 ];
		if ( who === 'mars' && last && last.who === 'mars' && last.live ) { last.text = text; last.live = live; } else this.chat.push( { who, text, live } );
		if ( this.chat.length > 40 ) this.chat.shift();
		this.chatT = this.t;
		if ( who === 'mars' ) this.talk = TALK;
		this.dirty = true;

	}

	setTalking( on ) {

		if ( on ) this.chatT = this.t;
		if ( this.talking !== on ) { this.talking = on; this.dirty = true; }

	}

	// the voice: a line's audio started, its level, its end
	beginSpeech() {

		if ( ! this.speaking ) { this.speaking = true; this.dirty = true; }

	}

	setLevel( v ) {

		this.levelRaw = Math.max( 0, Math.min( 1, v || 0 ) );

	}

	endSpeech() {

		if ( this.speaking ) { this.speaking = false; this.dirty = true; }
		this.levelRaw = 0;

	}

	setStatus( s ) {

		if ( s !== this.status ) { this.status = s || ''; this.dirty = true; }

	}

	// the feed pane shows the conversation while the box is open and for a while after the last word
	get chatShown() {

		return this.chat.length > 0 && ( this.talking || this.t - this.chatT < CHAT_IDLE );

	}

	hit( u, v ) {

		const x = u * this.width / S, y = v * this.height / S;
		const [ bx, by, bw, bh ] = TALK_BTN;
		if ( x >= bx - 2 && x <= bx + bw + 2 && y >= by - 2 && y <= by + bh + 2 ) return { type: 'marsTalk' };
		return null;

	}

	hover( u, v ) {

		const on = !! this.hit( u, v );
		if ( on !== this.talkHover ) { this.talkHover = on; this.dirty = true; }

	}

	push( text, tone = 'info' ) {

		if ( text ) this.talk = TALK;
		this.lines.push( { text: text || '', tone } );
		if ( this.lines.length > 200 ) this.lines.shift();
		this.dirty = true;

	}

	// items: { text, tone, at }. The first few show at once, the rest arrive one every ~2 s.
	setFeed( items ) {

		this.lines = [];
		this.queue = ( items || [] ).slice();
		this.drip = 0;
		for ( let i = 0; i < 5 && this.queue.length; i ++ ) {

			const it = this.queue.shift();
			this.push( it.text, it.tone );

		}

		this.dirty = true;

	}

	say( str, tone = 'info' ) {

		this.push( str, tone );
		if ( this.onSay ) this.onSay( str, tone ); // the voice, when the cockpit has one

	}

	setLastPoll( seconds ) {

		this.poll = seconds;
		this.pollT = 0;
		this.pollShown = Math.floor( seconds );
		this.dirty = true;

	}

	// any repaint request but the two below ( the cue light's blink, the poll counter ) is a major one: the whole canvas uploads
	get dirty() { return this._dirty; }
	set dirty( v ) { this._dirty = v; if ( v ) this._major = true; }
	_minor() { this._dirty = true; }

	update( dt ) {

		this.t += dt;
		// the cue light glows steady at idle and blinks ( 2 / s ) while Mars is saying something
		if ( this.talk > 0 ) this.talk = Math.max( 0, this.talk - dt );
		const on = this.talk > 0 ? ( this.t % 0.5 ) < 0.25 : true;
		if ( on !== this.blink ) {

			this.blink = on;
			this._minor();

		}

		if ( this.queue.length ) {

			this.drip += dt;
			if ( this.drip >= DRIP ) {

				this.drip -= DRIP;
				const it = this.queue.shift();
				this.push( it.text, it.tone );

			}

		}

		const lv = this.speaking ? this.level + ( this.levelRaw - this.level ) * Math.min( 1, dt * 14 ) : 0;
		if ( Math.abs( lv - this.level ) > 0.004 || ( ! this.speaking && this.level > 0 ) ) { this.level = lv; this._minor(); }
		const shown = this.chatShown;
		if ( shown !== this._chatWas ) { this._chatWas = shown; this.dirty = true; }
		this.pollT += dt;
		const secs = Math.floor( this.poll + this.pollT );
		if ( secs !== this.pollShown ) {

			this.pollShown = secs;
			this._minor();

		}

	}

	// the conversation, newest at the bottom, each line wrapped to the pane
	_paintChat( ctx ) {

		text( ctx, 'TARS TALK', FEED_X, 11, { size: 3.6, color: C.marsFeedHead, ls: 0.4 } );
		ctx.font = font( 3.6 );
		const rows = [];
		for ( let i = this.chat.length - 1; i >= 0 && rows.length < CHAT_ROWS; i -- ) {

			const c = this.chat[ i ];
			const wrapped = wrap( ctx, WHO[ c.who ] + c.text, FEED_W );
			for ( let j = wrapped.length - 1; j >= 0 && rows.length < CHAT_ROWS; j -- ) rows.unshift( { str: wrapped[ j ], who: c.who, head: j === 0 } );

		}

		rows.forEach( ( r, i ) => {

			const y = 11 + ROW * ( i + 1 );
			if ( r.head ) {

				const tag = WHO[ r.who ];
				text( ctx, tag, FEED_X, y, { size: 3.6, color: CHAT_TONE[ r.who ] } );
				text( ctx, r.str.slice( tag.length ), FEED_X + ctx.measureText( tag ).width, y, { size: 3.6, color: r.who === 'you' ? C.marsFeedHead : C.marsFeed } );

			} else text( ctx, r.str, FEED_X, y, { size: 3.6, color: r.who === 'you' ? C.marsFeedHead : C.marsFeed } );

		} );

	}

	paint( ctx ) {

		// only the cue light or the poll counter changed: the upload covers just them ( the rest repaints the same )
		if ( ! this._major ) this.dirtyRect = [ ( SET_X - 2 ) * S, 40 * S, 78 * S, 38 * S ];
		this._major = false;
		ctx.fillStyle = C.marsBezel;
		ctx.fillRect( 0, 0, this.width, this.height );
		ctx.scale( S, S );
		ctx.fillStyle = C.marsPane;
		ctx.fillRect( ...PANE_L );
		ctx.fillRect( ...PANE_R );
		ctx.fillStyle = C.marsSeam;
		ctx.fillRect( ...SEAM );

		// feed pane: everything below is clipped to the pane
		ctx.save();
		ctx.beginPath(); ctx.rect( ...PANE_L ); ctx.clip();
		if ( this.chatShown ) this._paintChat( ctx );
		else {

			text( ctx, 'TARS FEED', FEED_X, 11, { size: 3.6, color: C.marsFeedHead, ls: 0.4 } );
			const vis = this.lines.slice( - VISIBLE );
			ctx.font = font( 3.6 );
			vis.forEach( ( l, i ) => {

				if ( ! l.text ) return;
				const str = '> ' + l.text;
				text( ctx, this.truncate ? fit( ctx, str, FEED_W ) : str, FEED_X, 11 + ROW * ( i + 1 ), { size: 3.6, color: TONE[ l.tone ] || C.marsFeed } );

			} );

		}

		ctx.restore();

		// settings pane
		ctx.save();
		ctx.beginPath(); ctx.rect( ...PANE_R ); ctx.clip();
		text( ctx, 'SETTINGS', SET_X, 11, { size: 3.6, color: C.marsGreenHead, ls: 0.4 } );
		for ( const [ label, v, pct, by ] of SETTINGS ) {

			text( ctx, label, SET_X, by, { size: 3.6, color: C.marsGreen } );
			text( ctx, pct, SET_X + 70, by, { size: 3.6, color: C.marsGreen, align: 'right' } );
			ctx.fillStyle = C.marsTrack;
			ctx.fillRect( SET_X, by + 2.2, 68, 2.2 );
			ctx.fillStyle = C.marsGreen;
			ctx.fillRect( SET_X, by + 2.2, 68 * v, 2.2 );

		}

		text( ctx, 'CUE LIGHT', SET_X, 47, { size: 3.6, color: C.marsGreenDim } );
		ctx.fillStyle = C.marsGreen;
		ctx.globalAlpha = this.blink ? 1 : 0.2;
		ctx.beginPath(); ctx.arc( SET_X + 72, 45.6, 2, 0, Math.PI * 2 ); ctx.fill();
		ctx.globalAlpha = 1;
		const [ bx, by, bw, bh ] = TALK_BTN;
		ctx.fillStyle = this.talking || this.talkHover ? C.marsTrack : C.marsPane;
		ctx.fillRect( bx, by, bw, bh );
		ctx.strokeStyle = this.talking ? C.marsGreenHead : C.marsGreen;
		ctx.lineWidth = 0.6;
		ctx.strokeRect( bx + 0.3, by + 0.3, bw - 0.6, bh - 0.6 );
		text( ctx, this.talking ? 'TALKING' : 'TALK', bx + 4, by + 7.1, { size: 3.8, color: C.marsGreenHead, ls: 0.4 } );
		text( ctx, 'HOLD M', bx + bw - 3, by + 7.1, { size: 3, color: C.marsGreenDim, align: 'right' } );
		if ( this.speaking ) {

			// the level meter, driven by the voice's analyser
			const bw2 = 68 / METER_BARS;
			for ( let i = 0; i < METER_BARS; i ++ ) {

				ctx.fillStyle = ( i + 0.5 ) / METER_BARS <= this.level ? C.marsGreen : C.marsTrack;
				ctx.fillRect( SET_X + i * bw2, 63, bw2 - 1, 5 );

			}

		} else {

			ctx.font = font( 3.2 );
			text( ctx, fit( ctx, this.status ? this.status.toUpperCase() : 'SOURCE GITHUB', 70 ), SET_X, 67, { size: 3.2, color: this.status ? C.marsGreen : C.marsGreenDim } );

		}

		text( ctx, `LAST POLL ${ this.pollShown }s`, SET_X, 75, { size: 3.6, color: C.marsGreenDim } );
		ctx.restore();

		// glass glare
		ctx.fillStyle = 'rgba(255,255,255,0.035)';
		ctx.beginPath();
		ctx.moveTo( 3, 77 ); ctx.lineTo( 60, 3 ); ctx.lineTo( 90, 3 ); ctx.lineTo( 33, 77 ); ctx.closePath();
		ctx.moveTo( 157, 77 ); ctx.lineTo( 205, 3 ); ctx.lineTo( 225, 3 ); ctx.lineTo( 177, 77 ); ctx.closePath();
		ctx.fill();

	}

}

// words into lines no wider than maxW at the current ctx font; a word longer than a line is cut
function wrap( ctx, str, maxW ) {

	const out = [];
	let line = '';
	for ( const w of String( str ).split( /\s+/ ) ) {

		const t = line ? line + ' ' + w : w;
		if ( ctx.measureText( t ).width <= maxW ) { line = t; continue; }
		if ( line ) out.push( line );
		line = ctx.measureText( w ).width <= maxW ? w : fit( ctx, w, maxW );

	}

	if ( line ) out.push( line );
	return out.length ? out : [ '' ];

}
