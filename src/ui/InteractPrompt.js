// The walk-up prompt: on foot in the cabin, a pill at the bottom centre names what is at the dot ( a screen, Mars ) with an E key cap.
// E or a click there uses it; on touch the pill itself is the tap target. A polite live region says it once for screen readers.
//
//   const prompt = new InteractPrompt( uiRoot, () => app.interact() );
//   each frame:  prompt.set( { key, text } or null, touch )
export class InteractPrompt {

	constructor( root, onUse ) {

		const el = this.el = document.createElement( 'div' );
		el.className = 'interact';
		el.dataset.interact = '';
		el.dataset.show = 'off';
		el.setAttribute( 'aria-hidden', 'true' );
		el.innerHTML = '<button type="button" tabindex="-1"><kbd>E</kbd><span class="t"></span></button>';
		this.text = el.querySelector( '.t' );
		this.kbd = el.querySelector( 'kbd' );
		this.btn = el.querySelector( 'button' );
		this.btn.addEventListener( 'click', () => { if ( this._key && ! this._loading ) onUse(); } );
		this.live = document.createElement( 'p' );
		this.live.className = 'sr';
		this.live.setAttribute( 'role', 'status' );
		this.live.setAttribute( 'aria-live', 'polite' );
		root.append( el, this.live );
		this._key = '';

	}

	// t = { key, text, loading } for the thing at the dot, or null; loading: named but not usable yet ( no key cap, E does nothing ).
	// Cheap every frame: the DOM changes only when the target does
	set( t, touch ) {

		const key = t ? t.key : '', loading = !! ( t && t.loading );
		if ( key === this._key && t?.text === this.target?.text && !! touch === this._touch && loading === this._loading ) return;
		this.target = t;
		this._key = key;
		this._touch = !! touch;
		this._loading = loading;
		if ( t ) this.text.textContent = t.text; // on the way out the text stays, so the fade shows the pill it is fading
		this.kbd.hidden = !! touch || loading; // no key cap on touch ( the pill is tapped ) or while loading
		this.btn.disabled = loading;
		this.el.dataset.show = t ? 'on' : 'off';
		this.el.setAttribute( 'aria-hidden', t ? 'false' : 'true' ); // shown, its button is reachable: on touch it is the only way to act
		this.live.textContent = t ? ( touch || loading ? t.text : t.text + ', press E' ) : '';

	}

}
