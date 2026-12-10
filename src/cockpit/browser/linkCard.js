// The Quantum Link's card ( BrowserScreen ): its heading and line for the relay client's state. Every state but a running page has
// one; the pane adds the one button, Re-enable, whenever the link is closed after a try.

const END_TEXT = {
	idle: 'No input for 2 minutes', 'max-duration': 'A link lasts 15 minutes at most', disconnected: 'The link dropped', crashed: 'The remote browser stopped',
	'browser-restart': 'The relay restarted its browser', shutdown: 'The relay is restarting', 'start-failed': 'The remote browser could not start',
};

export function linkCard( R ) {

	if ( ! R.available ) return [ 'Quantum Link offline', 'No relay is set for this ship' ];
	switch ( R.state ) {

		case 'off': return [ 'Quantum Link standing by', 'Take the seat at the desk to open it' ];
		case 'connecting': return [ 'Opening the Quantum Link…', 'Reaching the ship\'s relay' ];
		case 'queued': return [ 'Quantum Link queued', R.queue ? `Number ${ R.queue.position } of ${ R.queue.of } in line for a link` : 'Every link is in use: waiting for one' ];
		case 'live': return [ 'Quantum Link open', 'Waiting for the first picture' ];
		case 'busy': return [ 'Quantum Link busy', 'Every link is in use: re-enable in a few minutes' ];
		case 'rate': return [ 'Quantum Link cooling down', 'Too many links opened from here: re-enable in a little while' ];
		case 'ended': return [ 'Quantum Link timed out', END_TEXT[ R.endReason ] || 'The link closed' ];
		default: return [ 'Quantum Link offline', 'The ship\'s relay did not answer' ];

	}

}
