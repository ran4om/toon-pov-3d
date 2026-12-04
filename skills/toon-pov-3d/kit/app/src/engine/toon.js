// Toon materials: two-tone cel ramp with a warm painted terminator band, a shadow-aware warm rim light,
// and painted grime (soft smudges, vertical drip streaks, dirt pooling toward the floor, chipped wear, rust).
// Grime is evaluated in "anchor space": world space by default, or the local space of a moving object
// (cabin, wheel rim) via opts.anchor so the dirt never swims as the wheel turns. Ink + AO + haze live in post.js.
import * as THREE from 'three';

// RGB ramp sampled by MeshToonMaterial with x = dot(N,L)*0.5+0.5.
// shadow (0) -> thin warm terminator band -> lit, with a gentle airbrushed rise toward full light.
function gradientTex() {
  const n = 256, data = new Uint8Array(n * 4);
  const ss = THREE.MathUtils.smoothstep;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const lit = ss(x, 0.50, 0.555);
    const rise = 0.86 + 0.14 * ss(x, 0.56, 0.95);
    const band = ss(x, 0.47, 0.515) * (1 - ss(x, 0.53, 0.585));    // terminator glow
    const r = lit * rise + band * 0.30, g = lit * rise + band * 0.11, b = lit * rise + band * 0.02;
    data.set([r, g, b].map((v) => Math.round(255 * Math.min(1, v))).concat(255), i * 4);
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
export const GRAD = gradientTex();

export const shared = {
  uSunView: { value: new THREE.Vector3(0, 1, 0) },   // sun direction in view space, updated each frame
  uTime: { value: 0 },
  uRim: { value: 0.55 },                              // global rim-light strength (golden hour backlight)
  uGlow: { value: 1.0 },                              // emissive multiplier for bulbs / ride lights (rises as dusk falls)
};
const IDENT = { value: new THREE.Matrix4() };

// ---- anchors: a uniform holding inverse(object.matrixWorld), refreshed every frame by updateAnchors()
const ANCHORS = [];
export function anchorOf(obj) {
  let a = ANCHORS.find((x) => x.obj === obj);
  if (!a) { a = { obj, u: { value: new THREE.Matrix4() } }; ANCHORS.push(a); }
  return a.u;
}
export function updateAnchors() { for (const a of ANCHORS) a.u.value.copy(a.obj.matrixWorld).invert(); }

export const NOISE = /* glsl */`
float h31(vec3 p){ p = fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i+vec3(0,0,0)),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm3(vec3 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=0.5; } return s; }
`;

/**
 * toon(color, opts)
 *  opts.map          texture (plaid, phone screen...)
 *  opts.grime        0..1 painted dirt amount (default 0.10)
 *  opts.grimeScale   frequency in anchor space (default 3)
 *  opts.streak       0..1 vertical drip streaks (default = grime*0.8)
 *  opts.floorY/floorH/floorDirt   dirt that pools toward y=floorY over floorH metres (anchor space)
 *  opts.wear         0..1 chipped, lighter worn paint patches;  opts.wearColor
 *  opts.rust         0..1 rust blooms at the bottom of streaks
 *  opts.anchor       uniform from anchorOf(obj): evaluate grime in that object's space (moving parts)
 *  opts.rim          multiplier on the global rim light (default 1; 0 = none)
 *  opts.gloss        0..1 white gloss blob (vinyl)
 *  opts.lift         0..1 self-lit fill so tiny far things (crowd, cars) keep their colour in shadow (default 0)
 *  opts.emissive / emissiveIntensity, opts.vertexColors, opts.side, opts.transparent, opts.opacity
 */
export function toon(color = 0xffffff, opts = {}) {
  const m = new THREE.MeshToonMaterial({
    color, gradientMap: GRAD, map: opts.map || null,
    vertexColors: !!opts.vertexColors, side: opts.side ?? THREE.FrontSide,
    transparent: !!opts.transparent, opacity: opts.opacity ?? 1,
  });
  if (opts.emissive !== undefined) { m.emissive = new THREE.Color(opts.emissive); m.emissiveIntensity = opts.emissiveIntensity ?? 1; }
  const grime = opts.grime ?? 0.10, gscale = opts.grimeScale ?? 3.0, gloss = opts.gloss ?? 0, lift = opts.lift ?? 0;
  const streak = opts.streak ?? grime * 0.8, wear = opts.wear ?? 0, rust = opts.rust ?? 0;
  const floor = new THREE.Vector3(opts.floorY ?? 0, opts.floorH ?? 1, opts.floorDirt ?? 0);
  const wearC = new THREE.Color(opts.wearColor ?? 0xd9d2c4);
  m.userData.toon = { grime, gloss };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uSunView: shared.uSunView, uRimG: shared.uRim, uAnchor: opts.anchor || IDENT,
      uGrime: { value: grime }, uGScale: { value: gscale }, uGloss: { value: gloss }, uStreak: { value: streak },
      uWear: { value: wear }, uLift: { value: lift }, uRust: { value: rust }, uFloor: { value: floor }, uWearC: { value: wearC }, uRimM: { value: opts.rim ?? 1 },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAPos; uniform mat4 uAnchor;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wpT = vec4(transformed,1.0);
        #ifdef USE_INSTANCING
          wpT = instanceMatrix * wpT;
        #endif
        vAPos = (uAnchor * (modelMatrix * wpT)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vAPos; uniform vec3 uSunView; uniform float uGrime, uGScale, uGloss, uStreak, uWear, uRust, uRimG, uRimM, uLift;
        uniform vec3 uFloor, uWearC;
        ${NOISE}`)
      .replace('#include <lights_toon_pars_fragment>', `#include <lights_toon_pars_fragment>
        // warm rim: grazing surfaces turned toward the sun catch a hard cel rim (respects shadows via directLight.color)
        void RE_Direct_ToonRim( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
          RE_Direct_Toon( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
          float fres = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
          float side = dot( geometryNormal, directLight.direction );
          float rim = smoothstep( 0.60, 0.68, fres ) * smoothstep( -0.10, 0.20, side );
          reflectedLight.directDiffuse += rim * uRimG * uRimM * directLight.color * BRDF_Lambert( mix( material.diffuseColor, vec3( 1.0 ), 0.3 ) );
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_ToonRim`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uGrime + uWear + uRust + uFloor.z > 0.0) {
          vec3 P = vAPos * uGScale;
          float big = fbm3(P * 0.45);                                  // soft airbrushed smudges
          float smudge = smoothstep(0.42, 0.78, big);
          float drip = vnoise(vec3(P.x * 5.0, P.y * 0.35, P.z * 5.0)); // long vertical streaks
          float dripMask = smoothstep(0.35, 0.7, vnoise(P * 0.7 + 11.0));
          float streaks = smoothstep(0.55, 0.85, drip) * dripMask;
          float fine = vnoise(P * 9.0 + 3.0);
          float floorD = (1.0 - smoothstep(uFloor.x, uFloor.x + uFloor.y, vAPos.y)) * uFloor.z;
          float dirt = clamp(uGrime * (smudge * 0.85 + smoothstep(0.62, 0.9, fine) * 0.35) + uStreak * streaks * 0.9 + floorD * (0.6 + 0.4 * big), 0.0, 0.9);
          vec3 umber = diffuseColor.rgb * vec3(0.52, 0.42, 0.34);
          diffuseColor.rgb = mix(diffuseColor.rgb, umber, dirt);
          // chipped / worn paint: crisp-edged lighter patches + scratches
          float chip = smoothstep(0.66, 0.70, fbm3(P * 2.2 + 5.0)) * uWear;
          float scratch = smoothstep(0.93, 0.97, vnoise(vec3(P.x * 1.5, P.y * 22.0, P.z * 1.5))) * uWear * 0.6;
          diffuseColor.rgb = mix(diffuseColor.rgb, uWearC, max(chip, scratch));
          // rust: blooms where streaks pool
          float r = smoothstep(0.55, 0.8, fbm3(P * 1.3 + 2.0)) * (0.4 + streaks) * uRust;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.20, 0.09), clamp(r, 0.0, 0.8));
        }`)
      .replace('#include <opaque_fragment>', `
        outgoingLight = max(outgoingLight, diffuseColor.rgb * uLift);
        if (uGloss > 0.0) {
          vec3 Vv = normalize(-vViewPosition);
          float nh = max(dot(normalize(normal), normalize(uSunView + Vv)), 0.0);
          float blob = smoothstep(0.955, 0.975, nh);
          outgoingLight = mix(outgoingLight, vec3(1.0,0.97,0.9), blob*uGloss);
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'toon2';
  return m;
}

// Unlit flat colour (sky bits, phone glow etc.)
export function flat(color, opts = {}) {
  return new THREE.MeshBasicMaterial({ color, map: opts.map || null, side: opts.side ?? THREE.FrontSide, transparent: !!opts.transparent, opacity: opts.opacity ?? 1, depthWrite: opts.depthWrite ?? true });
}

// Emissive bulb: HDR colour (>1 feeds the bloom) scaled by shared.uGlow so the fair lights come up at dusk.
export function glow(color, intensity = 2.0) {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color) });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = shared.uGlow; sh.uniforms.uInt = { value: intensity };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow, uInt;')
      .replace('#include <opaque_fragment>', 'outgoingLight *= mix(0.85, uInt, uGlow);\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'glow';
  return m;
}
