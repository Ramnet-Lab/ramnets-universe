import { HOLO_BROWSER } from '../layout.js';
import { KeyPad, qwerty } from '../holo/KeyPad.js';

// The keyboard projected on the holo browser's desk: the kit's QWERTY pad ( src/cockpit/holo/KeyPad.js ) with the browser's bottom
// row ( ⌘L focuses the address, ♪ turns the page's sound on or off, ⇤ goes back ). A tap types into the browser; the real keyboard
// lights the same keys.

const [ W, H ] = HOLO_BROWSER.canvas.keys;
const Q = qwerty( { bottom: [ [ '⌘L', 'Focus', 1.45, null, { key: 'l', ctrl: true } ], [ '', 'Space', 5.0 ], [ '♪', 'LinkSound', 1.2, null, { key: 'm', ctrl: true } ], [ '◀', 'ArrowLeft', 1 ], [ '▲', 'ArrowUp', 1 ], [ '▼', 'ArrowDown', 1 ], [ '▶', 'ArrowRight', 1 ], [ '⇤', 'BrowserBack', 1.35, null, { key: 'ArrowLeft', alt: true } ] ] } );

export class KeyboardScreen extends KeyPad {

	constructor( res ) {

		super( { width: W, height: H, items: Q.items, res, legend: 'HOLO  BROWSER  ·  QUANTUM  LINK' } );

	}

}

export const KEY_CODES = Q.items.map( ( k ) => k.id );
