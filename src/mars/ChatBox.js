// The text box and captions for talking to Mars: a small bar at the bottom of the view. Keys typed in it never reach the flight
// or walk controls ( keydown and keyup stop at the box ). Enter sends, Esc closes, the mic button is held to talk.
const CAPTION_S = 7; // captions stay this long after the last word when the box is closed

export class ChatBox {

	constructor( root, cb = {} ) {

		this.cb = cb;
		const el = this.el = document.createElement( 'div' );
		el.className = 'marschat';
		el.innerHTML = `
<div class="mc-cap" aria-live="polite"><p class="mc-you" hidden></p><p class="mc-mars" hidden></p></div>
<form class="mc-bar" hidden autocomplete="off">
  <span class="mc-who" aria-hidden="true">TARS</span>
  <input class="mc-in" type="text" maxlength="200" enterkeyhint="send" spellcheck="false" placeholder="Ask TARS something" aria-label="Message to TARS">
  <button type="button" class="mc-mic" aria-label="Hold to talk" title="Hold to talk (or hold M)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
  <button type="submit" class="mc-send">Send</button>
  <button type="button" class="mc-x" aria-label="Close">Esc</button>
  <span class="mc-status" aria-live="polite"></span>
</form>`;
		root.appendChild( el );
		this.$bar = el.querySelector( '.mc-bar' );
		this.$in = el.querySelector( '.mc-in' );
		this.$mic = el.querySelector( '.mc-mic' );
		this.$you = el.querySelector( '.mc-you' );
		this.$mars = el.querySelector( '.mc-mars' );
		this.$status = el.querySelector( '.mc-status' );
		this.isOpen = false;
		this._capTimer = 0;

		// the box owns the keyboard: nothing typed here moves the ship or the walker
		const stop = ( e ) => {

			e.stopPropagation();
			if ( e.type === 'keydown' && e.key === 'Escape' ) { e.preventDefault(); this.close(); }

		};

		this.$in.addEventListener( 'keydown', stop );
		this.$in.addEventListener( 'keyup', stop );
		this.$in.addEventListener( 'keypress', ( e ) => e.stopPropagation() );
		this.$bar.addEventListener( 'submit', ( e ) => {

			e.preventDefault();
			const t = this.$in.value.trim();
			if ( ! t ) return;
			this.$in.value = '';
			if ( this.cb.onSend ) this.cb.onSend( t );

		} );
		el.querySelector( '.mc-x' ).addEventListener( 'click', () => this.close() );
		// hold the mic button to talk: pointer capture keeps the release on the button
		this.$mic.addEventListener( 'pointerdown', ( e ) => { e.preventDefault(); this.$mic.setPointerCapture( e.pointerId ); if ( this.cb.onPtt ) this.cb.onPtt( true ); } );
		const up = () => { if ( this.cb.onPtt ) this.cb.onPtt( false ); };
		this.$mic.addEventListener( 'pointerup', up );
		this.$mic.addEventListener( 'pointercancel', up );
		this.$mic.addEventListener( 'keydown', ( e ) => { e.stopPropagation(); if ( ( e.key === ' ' || e.key === 'Enter' ) && ! e.repeat ) { e.preventDefault(); if ( this.cb.onPtt ) this.cb.onPtt( true ); } } );
		this.$mic.addEventListener( 'keyup', ( e ) => { e.stopPropagation(); if ( e.key === ' ' || e.key === 'Enter' ) { e.preventDefault(); up(); } } );
		// clicks in the box stay out of the cockpit's pointer handling
		for ( const t of [ 'pointerdown', 'pointerup', 'click', 'wheel' ] ) this.$bar.addEventListener( t, ( e ) => e.stopPropagation() );

	}

	open() {

		if ( ! this.isOpen ) {

			this.isOpen = true;
			this.$bar.hidden = false;
			this.el.classList.add( 'open' );
			clearTimeout( this._capTimer );
			this._showCaps();
			if ( this.cb.onOpen ) this.cb.onOpen();

		}

		this.$in.focus( { preventScroll: true } );

	}

	close() {

		if ( ! this.isOpen ) return;
		this.isOpen = false;
		this.$bar.hidden = true;
		this.el.classList.remove( 'open' );
		if ( document.activeElement && this.el.contains( document.activeElement ) ) document.activeElement.blur();
		this._fadeCaps();
		if ( this.cb.onClose ) this.cb.onClose();

	}

	get typing() {

		return this.isOpen && document.activeElement === this.$in;

	}

	status( text ) {

		this.$status.textContent = text || '';

	}

	setMic( state ) {

		this.$mic.dataset.state = state || '';
		this.$mic.hidden = state === 'none';

	}

	// the last question and the answer as it streams
	caption( who, text ) {

		const p = who === 'you' ? this.$you : this.$mars;
		p.textContent = text ? ( who === 'you' ? 'You: ' : 'TARS: ' ) + text : '';
		p.hidden = ! text;
		if ( who === 'you' ) { this.$mars.textContent = ''; this.$mars.hidden = true; }
		this._showCaps();
		if ( ! this.isOpen ) this._fadeCaps();

	}

	_showCaps() {

		clearTimeout( this._capTimer );
		this.el.classList.add( 'caps' );

	}

	_fadeCaps() {

		clearTimeout( this._capTimer );
		this._capTimer = setTimeout( () => this.el.classList.remove( 'caps' ), CAPTION_S * 1000 );

	}

	dispose() {

		clearTimeout( this._capTimer );
		this.el.remove();

	}

}
