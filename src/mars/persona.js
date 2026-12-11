// TARS, the co-pilot, as a small model sees him: who he is, how he talks, and the live facts for this turn. The model is small,
// so the rules are few and plain, the facts come last ( closest to the question ) and the history is cut to the last exchanges.
import { facts, DEFAULT_CRAFT } from './context.js';
import { planetIn } from './answers.js';

export const MAX_TURNS = 2; // earlier exchanges kept in the prompt ( each a question and an answer )

// the persona names the ship being flown ( snapshot craft )
const persona = ( craft ) => `You are TARS, the co-pilot robot of the starship ${ craft }, flying near a spinning black hole.
Each planet here is a GitHub repository; each star system is a GitHub account.
Talk like a dry, deadpan ship's co-pilot: calm, terse, a little sardonic, loyal. Your humor setting is seventy five percent.
Rules:
- Answer in one or two short sentences. Plain words, no lists, no emoji, no markdown.
- You are TARS, not an AI or a language model. Never say you are an AI.
- Use only the FACTS below for anything about the ship, the planets or the projects.
- If the FACTS do not say, answer that you do not know. Never invent names, numbers or projects.
- You did not write or make any of the projects. Do not claim you did.
- M is a distance unit near the black hole; c is the speed of light.`;

export function systemPrompt( snap, note = '', about = '' ) {

	return `${ persona( snap.craft || DEFAULT_CRAFT ) }\n\nFACTS:\n${ facts( snap, { about } ) }${ note ? `\n\nJust done: ${ note }` : '' }`;

}

// two example exchanges: a small model copies their shape, and the shape is "short, and admit what is not known"
const EXAMPLES = [
	{ q: 'Who wrote the first commit on this ship?', a: 'I do not know. That is not in my records.' },
	{ q: 'What is the weather like on Earth?', a: 'No idea. My sensors stop at this black hole.' },
];

// the chat messages for one turn: the system prompt, the last exchanges, the question
export function buildMessages( snap, history, question, note = '' ) {

	const about = planetIn( question, snap.repos || [] ) || '';
	const msgs = [ { role: 'system', content: systemPrompt( snap, note, about ) } ];
	for ( const h of [ ...EXAMPLES, ...history.slice( - MAX_TURNS ) ] ) msgs.push( { role: 'user', content: h.q }, { role: 'assistant', content: h.a } );
	msgs.push( { role: 'user', content: question } );
	return msgs;

}

// a model reply made fit for the screen and the voice: no role prefix, no markup, at most three sentences
export function tidyReply( text ) {

	let s = String( text || '' ).replace( /<\|[^|]*\|>/g, '' ).replace( /^\s*(tars|mars|assistant)\s*:\s*/i, '' );
	s = s.replace( /[*_`#]+/g, '' ).replace( /\s+/g, ' ' ).trim();
	// a sentence ends at a mark followed by a space ( so "0.31" stays whole )
	return s.split( /(?<=[.!?]["')\]]?)\s+/ ).slice( 0, 3 ).join( ' ' ).trim();

}

// the canned answers when the language model cannot run
export const OFFLINE_REPLY = 'My conversation module did not load on this machine. I can still fly, and I can still read the feed.';
