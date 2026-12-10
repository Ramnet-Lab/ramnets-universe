import { ShaderModule } from '../engine/gpu/Shader.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { DISC, SEAT, CAB } from './ShipGeometry.js';
import { screenQuads, DASH_DROP } from '../cockpit/layout.js';

const f = n => n.toFixed(5);
const v = p => `vec3f(${p.toArray().map(f).join(',')})`;
let cached;

// Analytic reflections keep the observation deck inexpensive: one sky lookup and six
// luminous display rectangles, with no history buffer or extra draw. The sky lookup is
// shCelestial ( ShipMaterials' space lighting ), which reads the environment probe ( the
// tracer's own sky around the ship, src/render/EnvProbe.js ) once it has a refresh; the
// window mask and the display proxies here stay analytic, as the probe sees no cabin.
// Positions are eye-local metres. Only directions rotate into the sky's world frame.
export function interiorLightingModule() {
    if (cached) return cached;
    const screens = screenQuads();
    for (const [name,q] of Object.entries(screens)) if (name !== 'mars') q.center.y -= DASH_DROP;
    cached = new ShaderModule({
        name: 'Asterline interior reflections', deps: [commonModule],
        code: /* wgsl */`
// The circular glass band is approximated by its tapered envelope for soft light
// transport. Visible glass and HUD clipping still use the exact planar windows.
fn cabinWindow(p: vec3f, ray: vec3f) -> f32 {
    let q = p + vec3f(${f(SEAT.x)},${f(SEAT.y)},${f(SEAT.z-DISC.z)});
    let taper = ${f(DISC.cabinRadius*0.12/(CAB.ceil+0.12))};
    let radius = ${f(DISC.cabinRadius)} - taper*(q.y+0.12);
    let a = dot(ray.xz,ray.xz)-taper*taper*ray.y*ray.y;
    let b = dot(q.xz,ray.xz)+radius*taper*ray.y;
    let c = dot(q.xz,q.xz)-radius*radius;
    let disc = b*b-a*c;
    let den = select(-1.0,1.0,a>=0.0)*max(abs(a),0.00001);
    let t0 = (-b-sqrt(max(disc,0.0)))/den;
    let t1 = (-b+sqrt(max(disc,0.0)))/den;
    let t = min(select(1e5,t0,t0>0.001),select(1e5,t1,t1>0.001));
    let hit = q+ray*t;
    let height = smoothstep(-0.12,-0.05,hit.y)*(1.0-smoothstep(1.50,1.59,hit.y));
    // The aft bulkhead blocks outside light from entering the inhabited spine.
    let bridge = (1.0-smoothstep(5.65,5.8,p.z+${f(SEAT.z)}))*(1.0-smoothstep(5.65,5.8,hit.z+${f(DISC.z)}));
    let angle = atan2(hit.x,-hit.z);
    let seam = abs(fract(angle/${f(Math.PI*2/DISC.segments)}+0.5)-0.5);
    let mullion = 1.0-smoothstep(0.477,0.493,seam);
    return height*bridge*mullion*select(0.0,1.0,disc>0.0 && t<1e4);
}
fn cabinDisplayReflection(p: vec3f, R: vec3f, roughness: f32) -> vec3f {
    var glow = vec3f(0.0);
    ${Object.entries(screens).map(([name,q])=>`{
        let N=${v(q.normal)}; let den=dot(R,N);
        let t=dot(${v(q.center)}-p,N)/(select(-1.0,1.0,den>=0.0)*max(abs(den),0.0001));
        let hit=p+R*t-${v(q.center)};
        let xy=vec2f(dot(hit,${v(q.right)}),dot(hit,${v(q.up)}));
        let blur=0.008+max(t,0.0)*roughness*0.08;
        let edge=abs(xy)-vec2f(${f(q.w/2)},${f(q.h/2)});
        let mask=(1.0-smoothstep(-blur,blur,edge.x))*(1.0-smoothstep(-blur,blur,edge.y));
        // A filtered luminance proxy, not a second upload of rapidly changing screen text.
        let row=0.6+0.4*cos(xy.y*180.0)*exp(-blur*70.0);
        glow+=vec3f(${name==='clocks'?'0.65,0.55,0.32':'0.18,0.55,0.85'})*mask*row*select(0.0,0.38,t>0.0 && den<0.0);
    }`).join('\n')}
    return glow;
}
`,
    });
    return cached;
}
