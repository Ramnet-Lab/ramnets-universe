// The view's own Enter VR button ( src/xr ): one click starts the session, since requestSession needs a click in this page. Shown
// with ?vr=1, with a headset and the WebXR/WebGPU binding outside the site's frame, and embedded when the host's Engage click could
// not start VR by itself ( ramnet:vr state 'click' ). While VR runs it reads Exit VR. Styled after the interface's pill buttons.
const CSS = `
#vr-enter { position: fixed; left: 50%; bottom: 28px; transform: translateX( -50% ); z-index: 60; display: none; align-items: center; gap: 10px;
	height: 44px; padding: 0 22px 0 16px; border: 1px solid rgba( 255, 255, 255, .16 ); border-radius: 999px; background: rgba( 10, 11, 12, .72 );
	backdrop-filter: blur( 6px ); -webkit-backdrop-filter: blur( 6px ); color: #e8e6e1; font: 400 15px/1 'Barlow', sans-serif; letter-spacing: .02em;
	cursor: pointer; white-space: nowrap; }
#vr-enter[data-show="on"] { display: flex; }
#vr-enter:hover { border-color: rgba( 255, 255, 255, .32 ); }
#vr-enter:focus-visible { outline: 2px solid rgba( 255, 255, 255, .5 ); outline-offset: 2px; }
#vr-enter[disabled] { opacity: .5; cursor: default; }
#vr-enter svg { width: 22px; height: 14px; }
#vr-enter .note { color: #8f8d86; font-size: 13px; }
`;
const ICON = '<svg viewBox="0 0 22 14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2 2.5h18a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1h-5.2l-2.3-3.1a1.9 1.9 0 0 0-3 0l-2.3 3.1H2a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z"/><circle cx="6.5" cy="7" r="1.6"/><circle cx="15.5" cy="7" r="1.6"/></svg>';

export class XRButton {

	constructor( onClick ) {

		this.onClick = onClick;
		this.el = null;

	}

	_ensure() {

		if ( this.el ) return this.el;
		const style = document.createElement( 'style' );
		style.textContent = CSS;
		document.head.appendChild( style );
		const el = this.el = document.createElement( 'button' );
		el.id = 'vr-enter';
		el.type = 'button';
		// the click must reach the session request directly ( its user activation ), and must not reach the canvas behind
		el.addEventListener( 'click', ( e ) => { e.stopPropagation(); this.onClick(); } );
		el.addEventListener( 'pointerdown', ( e ) => e.stopPropagation() );
		document.body.appendChild( el );
		return el;

	}

	// state: 'enter' ( Enter VR ), 'active' ( Exit VR ), 'busy' ( starting ), 'hint' ( greyed, with a note ) or 'hidden'
	set( state, note = '' ) {

		if ( state === 'hidden' && ! this.el ) return;
		const el = this._ensure();
		el.dataset.show = state === 'hidden' ? 'off' : 'on';
		el.dataset.state = state;
		el.disabled = state === 'busy' || state === 'hint';
		const label = state === 'active' ? 'Exit VR' : state === 'busy' ? 'Starting VR…' : 'Enter VR';
		el.innerHTML = ICON + `<span>${ label }</span>` + ( note ? `<span class="note">${ note }</span>` : '' );
		el.setAttribute( 'aria-label', label );

	}

	get shown() {

		return !! this.el && this.el.dataset.show === 'on';

	}

}
