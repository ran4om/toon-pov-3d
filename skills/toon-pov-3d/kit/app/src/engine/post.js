// Post stack (all deterministic, ~5 extra cheap passes):
//  colour (MSAA, HDR) + normal/depth/id ->
//  SSAO (half res, wide bilateral blur) -> god rays (quarter res radial blur of the sky mask toward the sun) ->
//  composite: airbrushed painted AO, warm ink lines that thin/fade with distance, aerial perspective
//             (distance haze that warms toward the sun), light shafts ->
//  bloom (1/4 + 1/8 res, HDR bright pass: bulbs, sun) ->
//  lens: barrel fisheye, edge chromatic fringing, filmic shoulder, golden-hour split grade, vignette, grain.
import * as THREE from 'three';

const FS_VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.0,1.0); }`;

function quad(mat) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  m.frustumCulled = false;
  const s = new THREE.Scene(); s.add(m);
  return s;
}

// ---- normal / depth / id override material
export function makeNDMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {},
    vertexShader: /* glsl */`
      attribute float inkId;
      varying vec3 vN; varying float vDepth; varying float vId;
      #include <common>
      #include <skinning_pars_vertex>
      void main(){
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        vN = normalize(transformedNormal); vDepth = -mvPosition.z; vId = inkId;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vN; varying float vDepth; varying float vId;
      vec2 octEnc(vec3 n){ n /= (abs(n.x)+abs(n.y)+abs(n.z)); vec2 e = n.xy; if(n.z<0.0) e = (1.0-abs(n.yx))*vec2(n.x>=0.0?1.0:-1.0, n.y>=0.0?1.0:-1.0); return e; }
      void main(){
        vec3 n = normalize(vN); if(!gl_FrontFacing) n = -n;
        // no-ink objects keep real depth (so they are not mistaken for sky) but carry id -1 (no ink, no AO)
        gl_FragColor = vec4(octEnc(n), vDepth, vId < -0.5 ? -1.0 : vId);
      }`,
  });
}

const COMMON = /* glsl */`
  uniform sampler2D tND; uniform vec2 uRes; uniform vec2 uTanHalf; // tan(fov/2) * (aspect,1)
  vec3 octDec(vec2 e){ vec3 n = vec3(e, 1.0-abs(e.x)-abs(e.y)); if(n.z<0.0) n.xy = (1.0-abs(n.yx))*vec2(n.x>=0.0?1.0:-1.0, n.y>=0.0?1.0:-1.0); return normalize(n); }
  vec3 viewPos(vec2 uv, float d){ return vec3((uv*2.0-1.0)*uTanHalf*d, -d); }
`;

export class Post {
  constructor(renderer, W, H, opts = {}) {
    this.r = renderer;
    this.W = W; this.H = H;
    this.ss = opts.supersample ?? 1.5;          // internal render scale
    this.lens = opts.lens ?? 0.22;
    const iw = Math.round(W * this.ss), ih = Math.round(H * this.ss);
    this.iw = iw; this.ih = ih;
    const HF = THREE.HalfFloatType, LIN = THREE.LinearFilter;
    this.rtColor = new THREE.WebGLRenderTarget(iw, ih, { type: HF, samples: 4 });
    this.rtND = new THREE.WebGLRenderTarget(iw, ih, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const aw = Math.round(iw / 2), ah = Math.round(ih / 2);
    this.rtAO = new THREE.WebGLRenderTarget(aw, ah, { type: HF });
    this.rtAO2 = new THREE.WebGLRenderTarget(aw, ah, { type: HF });
    const qw = Math.round(iw / 4), qh = Math.round(ih / 4), ew = Math.round(iw / 8), eh = Math.round(ih / 8);
    this.rtRays = new THREE.WebGLRenderTarget(qw, qh, { type: HF, minFilter: LIN, magFilter: LIN });
    this.rtB1 = new THREE.WebGLRenderTarget(qw, qh, { type: HF, minFilter: LIN, magFilter: LIN });
    this.rtB1b = new THREE.WebGLRenderTarget(qw, qh, { type: HF, minFilter: LIN, magFilter: LIN });
    this.rtB2 = new THREE.WebGLRenderTarget(ew, eh, { type: HF, minFilter: LIN, magFilter: LIN });
    this.rtB2b = new THREE.WebGLRenderTarget(ew, eh, { type: HF, minFilter: LIN, magFilter: LIN });
    this.rtComp = new THREE.WebGLRenderTarget(iw, ih, { type: HF, minFilter: LIN, magFilter: LIN });
    this.nd = makeNDMaterial();
    this.params = {
      aoRadius: 0.75, aoStrength: 1.0, aoColor: new THREE.Color(0.34, 0.26, 0.27),
      inkColor: new THREE.Color(0.018, 0.012, 0.010), lineW: 2.0 * this.ss,
      grain: 0.022, vignette: 0.30, ca: 0.0035,
      hazeDist: 1700, haze: new THREE.Color(0.68, 0.64, 0.57), hazeSun: new THREE.Color(1.0, 0.72, 0.42),
      sunDir: new THREE.Vector3(0, 1, 0), rays: 0.32, rayColor: new THREE.Color(1.0, 0.74, 0.45),
      bloom: 0.55, bloomThr: 0.95, exposure: 1.0,
    };

    this.aoMat = new THREE.ShaderMaterial({
      uniforms: { tND: { value: this.rtND.texture }, uRes: { value: new THREE.Vector2(aw, ah) }, uTanHalf: { value: new THREE.Vector2() },
        uRadius: { value: 0.5 }, uProj: { value: new THREE.Matrix4() } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform float uRadius; uniform mat4 uProj;
        ${COMMON}
        float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056,0.00583715)))); }
        void main(){
          vec4 c = texture2D(tND, vUv);
          if (c.a < 0.0 || c.b <= 0.0 || c.b > 600.0) { gl_FragColor = vec4(1.0); return; }
          vec3 P = viewPos(vUv, c.b); vec3 N = octDec(c.rg);
          float rnd = ign(gl_FragCoord.xy) * 6.2831853;
          vec3 T = normalize(cross(N, abs(N.y)<0.9 ? vec3(0,1,0) : vec3(1,0,0)));
          vec3 B = cross(N, T);
          float occ = 0.0; const int S = 16;
          float rad = uRadius * clamp(c.b*0.3, 0.55, 7.0);
          for (int i=0;i<S;i++){
            float fi = float(i)+0.5;
            float a = rnd + fi*2.39996;
            float z = fract(fi*0.618034 + rnd*0.1);
            float rr = sqrt(1.0 - z*z);
            vec3 h = vec3(cos(a)*rr, sin(a)*rr, z);
            float sc = mix(0.12, 1.0, (fi/float(S))*(fi/float(S)));
            vec3 sp = P + (T*h.x + B*h.y + N*h.z) * rad * sc;
            vec4 cp = uProj * vec4(sp,1.0); vec2 suv = cp.xy/cp.w*0.5+0.5;
            if (suv.x<0.0||suv.y<0.0||suv.x>1.0||suv.y>1.0) continue;
            vec4 sN = texture2D(tND, suv); float sd = sN.b;
            if (sd <= 0.0 || sN.a < 0.0) continue;            // sky and no-ink (wires, bulbs) never occlude
            float diff = (-sp.z) - sd;
            float range = smoothstep(0.0, 1.0, rad / abs(c.b - sd));
            occ += smoothstep(0.004 + 0.002*c.b, 0.03 + 0.004*c.b, diff) * range;
          }
          float ao = 1.0 - occ/float(S);
          gl_FragColor = vec4(vec3(ao), 1.0);
        }`,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tAO: { value: null }, tND: { value: this.rtND.texture }, uDir: { value: new THREE.Vector2(1, 0) }, uRes: { value: new THREE.Vector2(aw, ah) }, uTanHalf: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform sampler2D tAO; uniform vec2 uDir;
        ${COMMON}
        void main(){
          float d0 = texture2D(tND, vUv).b; float s = 0.0, w = 0.0;
          for (int i=-7;i<=7;i++){
            vec2 o = uDir * float(i) * 2.6 / uRes;
            float d = texture2D(tND, vUv+o).b;
            float wt = exp(-float(i*i)/26.0) * (1.0 / (1.0 + 25.0*abs(d-d0)/max(d0,0.01)));
            s += texture2D(tAO, vUv+o).r * wt; w += wt;
          }
          gl_FragColor = vec4(vec3(s/w),1.0);
        }`,
    });
    // light shafts: radial blur of the (sun-weighted) sky mask toward the sun's screen position
    this.raysMat = new THREE.ShaderMaterial({
      uniforms: { tND: { value: this.rtND.texture }, uSunUV: { value: new THREE.Vector2() }, uAspect: { value: W / H } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform sampler2D tND; uniform vec2 uSunUV; uniform float uAspect;
        float skyAt(vec2 uv){
          if (uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0) return 0.0;
          vec2 q = (uv - uSunUV) * vec2(uAspect, 1.0);
          return (texture2D(tND, uv).b <= 0.0 ? 1.0 : 0.0) * exp(-length(q) * 2.2);
        }
        void main(){
          vec2 d = (uSunUV - vUv) / 56.0 * 0.9;
          vec2 uv = vUv; float s = 0.0, wsum = 0.0, w = 1.0;
          float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453);
          uv += d * j;
          for (int i = 0; i < 56; i++) { s += skyAt(uv) * w; wsum += w; w *= 0.972; uv += d; }
          gl_FragColor = vec4(vec3(s / wsum), 1.0);
        }`,
    });
    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.rtColor.texture }, tND: { value: this.rtND.texture }, tAO: { value: this.rtAO.texture }, tRays: { value: this.rtRays.texture },
        uRes: { value: new THREE.Vector2(iw, ih) }, uTanHalf: { value: new THREE.Vector2() }, uCamWorld: { value: new THREE.Matrix4() },
        uLineW: { value: this.params.lineW }, uDbg: { value: Number(new URLSearchParams(location.search).get('dbg') || 0) }, uInk: { value: this.params.inkColor }, uAOStr: { value: this.params.aoStrength }, uAOCol: { value: this.params.aoColor },
        uSun: { value: this.params.sunDir }, uHaze: { value: this.params.haze }, uHazeSun: { value: this.params.hazeSun }, uHazeDist: { value: 1700 },
        uRays: { value: 0 }, uRayCol: { value: this.params.rayColor },
      },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform float uDbg; uniform sampler2D tColor, tAO, tRays; uniform mat4 uCamWorld; uniform float uLineW, uAOStr; uniform vec3 uInk, uAOCol;
        uniform vec3 uSun, uHaze, uHazeSun, uRayCol; uniform float uHazeDist, uRays;
        ${COMMON}
        float h31(vec3 p){ p = fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        float vnoise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
          return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
                     mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
        float fbm(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.1+vec3(3.1,1.7,5.3); a*=0.5;} return s; }
        float edgeAt(vec4 c0, vec3 n0, vec2 uv){
          vec4 c = texture2D(tND, uv);
          bool sky0 = c0.b <= 0.0, sky = c.b <= 0.0;
          if (sky0 && sky) return 0.0;
          if (sky0 != sky) return 1.0;
          if (c0.a < -0.5 || c.a < -0.5) return 0.0;            // no-ink objects
          float dmin = min(c0.b, c.b);
          float dd = abs(c0.b - c.b) / dmin;
          float graze = 1.0 - abs(n0.z);
          float de = smoothstep(0.035 + 0.22*graze*graze, 0.06 + 0.3*graze*graze, dd);
          vec3 n = octDec(c.rg);
          float ne = smoothstep(0.82, 0.70, dot(n, n0));
          float ie = abs(c.a - c0.a) > 0.5 ? 1.0 : 0.0;
          float near = c0.b <= c.b + 0.002*c0.b ? 1.0 : 0.55;
          return max(max(de, ie)*near, ne);
        }
        void main(){
          vec4 col = texture2D(tColor, vUv);
          vec4 c0 = texture2D(tND, vUv);
          vec3 n0 = octDec(c0.rg);
          float d = c0.b; bool sky = d <= 0.0;
          // ink: full weight near, a little thinner + lighter far away (distance reads as softness)
          // far: thinner, lighter ink so small distant things (people, cars, posts) stay colour, not black ticks
          float far = smoothstep(30.0, 420.0, d);
          vec2 px = uLineW * mix(1.0, 0.5, far) / uRes;
          float e = 0.0;
          e = max(e, edgeAt(c0, n0, vUv + vec2( px.x, 0.0)));
          e = max(e, edgeAt(c0, n0, vUv + vec2(-px.x, 0.0)));
          e = max(e, edgeAt(c0, n0, vUv + vec2(0.0,  px.y)));
          e = max(e, edgeAt(c0, n0, vUv + vec2(0.0, -px.y)));
          e = max(e, 0.85*edgeAt(c0, n0, vUv + px*vec2( 0.7, 0.7)));
          e = max(e, 0.85*edgeAt(c0, n0, vUv + px*vec2(-0.7, 0.7)));
          e = max(e, 0.85*edgeAt(c0, n0, vUv + px*vec2( 0.7,-0.7)));
          e = max(e, 0.85*edgeAt(c0, n0, vUv + px*vec2(-0.7,-0.7)));
          vec3 rgb = col.rgb;
          vec3 V = normalize(mat3(uCamWorld) * viewPos(vUv, 1.0));
          // painted AO: wide, soft, patchy airbrush; tinted warm-violet like a dirty wash
          if (!sky && c0.a > -0.5) {
            float ao = texture2D(tAO, vUv).r;
            vec3 P = viewPos(vUv, d);
            vec3 Wp = (uCamWorld * vec4(P,1.0)).xyz;
            float br = fbm(Wp*0.8);
            float br2 = fbm(Wp*3.3 + 7.0);
            float occ = 1.0 - ao;
            float painted = smoothstep(0.03, 0.62, occ * (0.5 + 1.0*br + 0.3*br2));
            float fade = 1.0 - smoothstep(150.0, 450.0, d);
            rgb *= mix(vec3(1.0), uAOCol, painted * uAOStr * fade);
          }
          // the edge on the far side of a dark contact gets slightly softer ink
          vec3 ink = mix(uInk, uInk + vec3(0.10,0.08,0.07), far);
          rgb = mix(rgb, ink, clamp(e,0.0,1.0) * (1.0 - 0.6*far));
          // aerial perspective (sky has its own matching horizon haze)
          if (!sky) {
            float sunAmt = pow(max(dot(V, uSun), 0.0), 5.0);
            vec3 hz = mix(uHaze, uHazeSun, sunAmt * 0.85);
            float a = 1.0 - exp(-d / uHazeDist);
            float l = dot(rgb, vec3(0.2126,0.7152,0.0722));
            rgb = mix(rgb, vec3(l), a * 0.55);
            rgb = mix(rgb, hz, a * 0.9);
          }
          // light shafts through the gaps (spokes, window frames, trees)
          float ray = texture2D(tRays, vUv).r;
          rgb += uRayCol * ray * uRays * (sky ? 0.35 : 1.0);
          if (uDbg > 0.5 && uDbg < 1.5) rgb = vec3(texture2D(tAO, vUv).r);
          if (uDbg > 1.5 && uDbg < 2.5) rgb = vec3(e);
          if (uDbg > 2.5) rgb = vec3(ray);
          gl_FragColor = vec4(rgb, 1.0);
        }`,
    });
    // bloom: bright pass + downsample, then separable gaussian
    this.brightMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThr: { value: 1 } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThr;
        void main(){
          vec3 c = vec3(0.0);
          c += texture2D(tSrc, vUv + uTexel*vec2(-1.0,-1.0)).rgb; c += texture2D(tSrc, vUv + uTexel*vec2(1.0,-1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel*vec2(-1.0, 1.0)).rgb; c += texture2D(tSrc, vUv + uTexel*vec2(1.0, 1.0)).rgb;
          c *= 0.25;
          float l = max(c.r, max(c.g, c.b));
          float k = max(l - uThr, 0.0); k = k*k / (k + 0.25);
          gl_FragColor = vec4(c * (k / max(l, 1e-4)), 1.0);
        }`,
    });
    this.gaussMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uDir;
        void main(){
          vec3 s = texture2D(tSrc, vUv).rgb * 0.2270;
          s += (texture2D(tSrc, vUv + uDir*1.385).rgb + texture2D(tSrc, vUv - uDir*1.385).rgb) * 0.3162;
          s += (texture2D(tSrc, vUv + uDir*3.231).rgb + texture2D(tSrc, vUv - uDir*3.231).rgb) * 0.0703;
          gl_FragColor = vec4(s, 1.0);
        }`,
    });
    this.copyMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null } }, vertexShader: FS_VERT,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tSrc; void main(){ gl_FragColor = texture2D(tSrc, vUv); }`,
    });
    this.lensMat = new THREE.ShaderMaterial({
      uniforms: { tComp: { value: this.rtComp.texture }, tB1: { value: this.rtB1.texture }, tB2: { value: this.rtB2.texture },
        uK: { value: this.lens }, uAspect: { value: W / H }, uVig: { value: this.params.vignette },
        uGrain: { value: this.params.grain }, uFrame: { value: 0 }, uSrcRes: { value: new THREE.Vector2(iw, ih) },
        uCA: { value: this.params.ca }, uBloom: { value: this.params.bloom }, uExpo: { value: 1 } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform sampler2D tComp, tB1, tB2; uniform float uK, uAspect, uVig, uGrain, uFrame, uCA, uBloom, uExpo; uniform vec2 uSrcRes;
        vec3 toSRGB(vec3 c){ c = clamp(c,0.0,1.0); return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4))-0.055, step(0.0031308,c)); }
        float h12(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
        vec2 warp(vec2 uv, float s){
          vec2 p = (uv-0.5)*2.0; p.x *= uAspect;
          float rmax2 = uAspect*uAspect + 1.0;
          float r2 = dot(p,p);
          float f = (1.0 + uK*r2) / (1.0 + uK*rmax2);
          p *= f * (1.0 + s * r2); p.x /= uAspect;
          return p*0.5+0.5;
        }
        vec3 tap(vec2 uv){
          vec2 d = 0.35 / uSrcRes;
          return 0.25*(texture2D(tComp, uv+vec2(d.x,d.y)).rgb + texture2D(tComp, uv+vec2(-d.x,d.y)).rgb
                     + texture2D(tComp, uv+vec2(d.x,-d.y)).rgb + texture2D(tComp, uv+vec2(-d.x,-d.y)).rgb);
        }
        vec3 shoulder(vec3 x){ const float k = 0.72; return mix(x, k + (1.0-k)*(1.0-exp(-(x-k)/(1.0-k))), step(k, x)); }
        void main(){
          vec2 uv = warp(vUv, 0.0);
          vec3 c = tap(uv);
          // edge chromatic fringing (R out, B in), grows with radius^2
          vec2 uvR = warp(vUv, uCA), uvB = warp(vUv, -uCA);
          c.r = mix(c.r, texture2D(tComp, uvR).r, 0.85); c.b = mix(c.b, texture2D(tComp, uvB).b, 0.85);
          vec3 bl = texture2D(tB1, uv).rgb * 0.7 + texture2D(tB2, uv).rgb * 0.9;
          c += bl * uBloom;
          c *= uExpo;
          c = shoulder(c);
          // golden-hour split grade: warm highlights, faintly cool shadows, gently muted
          float l = dot(c, vec3(0.2126,0.7152,0.0722));
          c = mix(vec3(l), c, 0.92);
          c *= mix(vec3(0.95, 0.985, 1.05), vec3(1.035, 1.0, 0.94), smoothstep(0.02, 0.5, l));
          vec2 q = (vUv-0.5)*vec2(uAspect,1.0);
          float v = smoothstep(0.30, 1.05, length(q)*1.55);
          c *= mix(vec3(1.0), vec3(0.55, 0.47, 0.44), uVig * v * 1.6);
          vec3 s = toSRGB(c);
          s = s * 0.975 + vec3(0.024, 0.018, 0.020);                  // lifted, warm blacks (print-like)
          float g = h12(floor(vUv * vec2(720.0, 1280.0)) + uFrame * 1.37) - 0.5;
          float gl = dot(s, vec3(0.333));
          s += g * uGrain * (0.5 + 2.0 * gl * (1.0 - gl));
          gl_FragColor = vec4(s, 1.0);
        }`,
    });
    this.qAO = quad(this.aoMat); this.qBlur = quad(this.blurMat); this.qComp = quad(this.compMat); this.qLens = quad(this.lensMat);
    this.qRays = quad(this.raysMat); this.qBright = quad(this.brightMat); this.qGauss = quad(this.gaussMat); this.qCopy = quad(this.copyMat);
    this.qcam = new THREE.Camera();
    this._v = new THREE.Vector3(); this._f = new THREE.Vector3();
  }

  _gauss(src, dst, dx, dy) {
    this.gaussMat.uniforms.tSrc.value = src.texture; this.gaussMat.uniforms.uDir.value.set(dx, dy);
    this.r.setRenderTarget(dst); this.r.render(this.qGauss, this.qcam);
  }

  render(scene, camera, frame = 0) {
    const r = this.r, P = this.params;
    camera.aspect = this.iw / this.ih; camera.updateProjectionMatrix();
    const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const tanHalf = new THREE.Vector2(tanY * camera.aspect, tanY);
    // colour
    r.setRenderTarget(this.rtColor); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    // normal/depth/id
    const bg = scene.background; scene.background = null;
    scene.overrideMaterial = this.nd;
    const hidden = [];
    scene.traverseVisible((o) => { if (o.userData.noND) hidden.push(o); });
    hidden.forEach((o) => (o.visible = false));
    r.setRenderTarget(this.rtND); r.setClearColor(0x000000, 0); r.clear(); r.render(scene, camera);
    hidden.forEach((o) => (o.visible = true));
    scene.overrideMaterial = null; scene.background = bg;
    // ao
    this.aoMat.uniforms.uTanHalf.value.copy(tanHalf); this.aoMat.uniforms.uProj.value.copy(camera.projectionMatrix);
    this.aoMat.uniforms.uRadius.value = P.aoRadius;
    r.setRenderTarget(this.rtAO); r.render(this.qAO, this.qcam);
    this.blurMat.uniforms.uTanHalf.value.copy(tanHalf);
    this.blurMat.uniforms.tAO.value = this.rtAO.texture; this.blurMat.uniforms.uDir.value.set(1, 0);
    r.setRenderTarget(this.rtAO2); r.render(this.qBlur, this.qcam);
    this.blurMat.uniforms.tAO.value = this.rtAO2.texture; this.blurMat.uniforms.uDir.value.set(0, 1);
    r.setRenderTarget(this.rtAO); r.render(this.qBlur, this.qcam);
    // sun on screen -> light shafts
    const fwd = this._f.set(0, 0, -1).transformDirection(camera.matrixWorld);
    const facing = THREE.MathUtils.smoothstep(fwd.dot(P.sunDir), -0.15, 0.55);
    let rays = 0;
    if (facing > 0.001 && P.rays > 0) {
      const sp = this._v.copy(P.sunDir).transformDirection(camera.matrixWorldInverse);
      if (sp.z < 0) {
        sp.applyMatrix4(camera.projectionMatrix);
        this.raysMat.uniforms.uSunUV.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
        r.setRenderTarget(this.rtRays); r.render(this.qRays, this.qcam);
        rays = P.rays * facing;
      }
    }
    // composite
    const cu = this.compMat.uniforms;
    cu.uTanHalf.value.copy(tanHalf); cu.uCamWorld.value.copy(camera.matrixWorld);
    cu.uAOStr.value = P.aoStrength; cu.uLineW.value = P.lineW; cu.uHazeDist.value = P.hazeDist; cu.uRays.value = rays;
    cu.uSun.value = P.sunDir; cu.uHaze.value = P.haze; cu.uHazeSun.value = P.hazeSun; cu.uRayCol.value = P.rayColor; cu.uAOCol.value = P.aoColor; cu.uInk.value = P.inkColor;
    r.setRenderTarget(this.rtComp); r.render(this.qComp, this.qcam);
    // bloom
    const bm = this.brightMat.uniforms;
    bm.tSrc.value = this.rtComp.texture; bm.uTexel.value.set(1 / this.iw, 1 / this.ih); bm.uThr.value = P.bloomThr;
    r.setRenderTarget(this.rtB1); r.render(this.qBright, this.qcam);
    const q = this.rtB1, e = this.rtB2;
    this._gauss(this.rtB1, this.rtB1b, 1.4 / q.width, 0); this._gauss(this.rtB1b, this.rtB1, 0, 1.4 / q.height);
    this.copyMat.uniforms.tSrc.value = this.rtB1.texture; r.setRenderTarget(this.rtB2); r.render(this.qCopy, this.qcam);
    this._gauss(this.rtB2, this.rtB2b, 2.2 / e.width, 0); this._gauss(this.rtB2b, this.rtB2, 0, 2.2 / e.height);
    // lens -> screen
    const lu = this.lensMat.uniforms;
    lu.uK.value = this.lens; lu.uFrame.value = frame; lu.uVig.value = P.vignette; lu.uGrain.value = P.grain;
    lu.uCA.value = P.ca; lu.uBloom.value = P.bloom; lu.uExpo.value = P.exposure;
    r.setRenderTarget(null); r.render(this.qLens, this.qcam);
  }
}

// Give every mesh an inkId vertex attribute (unique per mesh unless userData.inkId is set; -1 = no ink/AO).
let NEXT_ID = 10;
export function assignInk(root) {
  const seen = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    let id = o.userData.inkId;
    if (id === undefined) id = NEXT_ID++;
    // baked per-part ids (merged geometry) are kept, unless the mesh asks for no ink (-1): then the whole mesh goes -1
    if (o.geometry.attributes.inkId && o.geometry.userData.inkFixed && id !== -1) return;
    if (o.geometry.userData.inkFixed && id === -1) { o.geometry = o.geometry.clone(); o.geometry.userData.inkFixed = false; }
    if (seen.has(o.geometry) && seen.get(o.geometry) !== id) o.geometry = o.geometry.clone();
    seen.set(o.geometry, id);
    const n = o.geometry.attributes.position.count;
    o.geometry.setAttribute('inkId', new THREE.Float32BufferAttribute(new Float32Array(n).fill(id), 1));
  });
}
export function newInkId() { return NEXT_ID++; }
