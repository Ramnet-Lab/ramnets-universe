// Bodies that belong to the system but to no repository. One so far: a water world on a circular prograde orbit just outside the
// innermost stable orbit, where a clock ticks about three times slower than a far one ( Kerr, a = 0.94: dt / dtau = 3.1 ).
// The world and navigation use the same fields as a repository planet. The home snapshot keeps these bodies separate so
// the GitHub lists, relay and embed never advertise a repository that does not exist.

export const MILLER_ORBIT = 2.05; // M. The innermost stable orbit of the home spin ( 0.94 ) is 2.0236
export const MILLER_NAME = 'Drowned-Hour';

export const MILLER_REPO = {
	name: MILLER_NAME,
	full: null,
	url: '',
	homepage: null,
	description: 'A water world orbiting at 2.05 M, just outside the innermost stable orbit. At the home spin, 3.14 seconds pass on Earth for each second here.',
	language: '',
	languages: [],
	topics: [],
	stars: 0,
	forks: 0,
	watchers: 0,
	size: 0,
	fork: false,
	parent: null,
	created: null,
	updated: null,
	pushed: null,
	defaultBranch: null,
	branches: [],
	readme: null,
	kind: 'planet',
	special: true,
	fixed: { surface: 'water', variant: 0, hue: 0.58, earthRadii: 0.5, orbitRadius: MILLER_ORBIT, orbitTilt: 0.5, orbitPhase: 1.1, frameRadii: 1.6 }
};
