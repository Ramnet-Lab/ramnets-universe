import { Mesh } from '../engine/index.js';
import { holoMaterial, beamMaterial, scrimMaterial, glassMaterial, beamGeometry, scrimGeometry, glassRing, padRect, adapt } from '../cockpit/holo/index.js';
import { SCIENCE_STATION, scienceFrame, scienceQuads, scienceBar } from '../cockpit/layout.js';

// The science station's projection, built from the shared holo kit ( src/cockpit/holo ) so it looks like the holo browser desk across
// the bridge. The three panes, the TARGET strip and the control pad are cockpit screens drawn as holograms ( holoMaterial: additive
// light, the canvas' alpha its strength ) by the post's hologram overlay. This adds the rest of the light: a beam from each projector
// bar up to its pane's lower edge, a smoked scrim behind each pane, and the desk's projection glass with its rim, grid and the spill
// of light round the pad and the strip's foot. Every gain follows the shared exposure readback ( holo/exposure.js adapt ).
// The station keeps its own seat and click path ( Cockpit's science seat, mountScience ) rather than HoloStation's.
//
//   const desk = new HoloDesk( app )   once the deck's screens are mounted ( their meshes join the hologram overlay here )
//   desk.matFn                         ( key, texture ) -> the hologram material for a screen ( Cockpit.mountScience )
//   desk.attach( meshes )              the mounted screens' meshes go to the overlay with the beams
//   desk.frame( dt )                   while the station is near

const S = SCIENCE_STATION;

export class HoloDesk {

	constructor( app ) {

		this.app = app;
		const ship = app.cockpit.ship, F = scienceFrame(), Q = scienceQuads();
		this.holo = []; // the overlay's: the screens and the beams
		this.meshes = []; // in the scene: scrims and glass
		this.matFn = ( k, tex ) => holoMaterial( k, tex, { desk: k === 'sci_pad' || k === 'sci_target' } );
		const add = ( name, mesh ) => { mesh.castShadow = false; return ship.addInterior( name, mesh ); };
		for ( const k of S.panes ) {

			const q = Q[ 'sci_' + k ], [ a, b ] = scienceBar( k );
			this.holo.push( add( 'science_beam_' + k, new Mesh( beamGeometry( a, b, q ), beamMaterial() ) ) );
			this.meshes.push( add( 'science_scrim_' + k, new Mesh( scrimGeometry( q ), scrimMaterial() ) ) );

		}
		// the strip's spill is its footprint on the desk ( the quad laid flat under its raked face )
		const t = Q.sci_target, cos = Math.sqrt( 1 - t.up.y * t.up.y ), foot = t.center.clone().addScaledVector( t.up, - t.h / 2 );
		const strip = { center: foot.addScaledVector( t.up.clone().setY( 0 ).normalize(), t.h * cos / 2 ), w: t.w, h: t.h * cos };
		const { geometry, edges } = glassRing( F, S.eye, { rIn: S.deskIn, rOut: S.deskOut, span: S.deskSpan, y: S.deskY, segments: 28 } );
		this.glass = add( 'science_glass', new Mesh( geometry, glassMaterial( { shape: 'ring', edges, pads: [ padRect( F, S.eye, Q.sci_pad ), padRect( F, S.eye, strip ) ] } ) ) );
		this.meshes.push( this.glass );

	}

	attach( meshes ) {

		this.holo.push( ...meshes );
		const post = this.app.post;
		if ( post && post.holo && post.holo.add ) post.holo.add( this.holo );

	}

	frame( dt ) {

		const g = adapt( this.app, dt );
		if ( this._g !== undefined && Math.abs( g - this._g ) < 1e-4 ) return;
		this._g = g;
		for ( const m of [ ...this.holo, ...this.meshes ] ) if ( m && m.material.baseGain !== undefined ) m.material.set( 'gain', m.material.baseGain * g );

	}

}
