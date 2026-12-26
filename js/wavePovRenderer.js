/**
 * Live 3D Breaking Wave Simulation for the Surf Report App (Three.js).
 * Uses the visually verified parametric "Slice & Peel" curling wave mesh
 * with a custom GLSL water shader and real coastal-engineering physics:
 *   - Deep-water wavelength L0 = g*T^2 / (2*pi)
 *   - Iribarren number (surf similarity parameter) xi0 = tan(alpha) / sqrt(H0/L0)
 *   - Spilling / Plunging / Surging regimes modulated by tide stage & wind shear
 *   - Full wave lifecycle along X: forming -> hollow barrel pocket -> crashing lip
 *   - 1st Person (5'7" standing / crouched eye height, riding out of the tube), Pocket, Side, and Orbit
 */
import { buildSurferGeometry } from "./surferModel.js?v=surfer2";

const G_FT = 32.174;
const FAR_X = 300; // Mesh reaches past the fog line so the sea meets the sky at a true horizon
const FAR_Z = 330;
const ORIGIN = [0, 0]; // stands in for a profile whose blend weight is zero

/** sin/cos of the ripple phases that depend only on the profile parameter u. */
function uTrig(u) {
  return [Math.sin(u * 28), Math.cos(u * 28), Math.sin(u * 42), Math.cos(u * 42)];
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Tiling two-octave value noise (0..1), tabulated because the whitewater samples it per vertex. */
const NOISE_N = 128;
const NOISE = (() => {
  const hash = (i, j) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const t = new Float32Array(NOISE_N * NOISE_N);
  for (let j = 0; j < NOISE_N; j++) for (let i = 0; i < NOISE_N; i++) t[j * NOISE_N + i] = hash(i, j);
  return t;
})();
function valueNoise(x, y) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let fx = x - i;
  let fy = y - j;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const M = NOISE_N - 1;
  const a = (j & M) * NOISE_N;
  const b = ((j + 1) & M) * NOISE_N;
  const i0 = i & M;
  const i1 = (i + 1) & M;
  return (NOISE[a + i0] * (1 - fx) + NOISE[a + i1] * fx) * (1 - fy) + (NOISE[b + i0] * (1 - fx) + NOISE[b + i1] * fx) * fy;
}
function turbulence(x, y) {
  return valueNoise(x, y) * 0.62 + valueNoise(x * 2.1 + 17.3, y * 2.1 + 5.1) * 0.38;
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function bezier2(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t * t2;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]
  ];
}

export class WavePovRenderer {
  constructor(container) {
    this.container = container;
    this.THREE = null;
    this.OrbitControls = null;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.ready = false;
    this.initPromise = null;
    this.rafId = null;
    this.lastTime = 0;
    this.simTime = 0;
    this.travel = 0; // Feet the peel has run down the line; water streams past by this much
    this.playing = true;
    this.frameDt = 0.016;

    // Scene handles
    this.geom = null;
    this.waterMat = null;
    this.skyMat = null;
    this.sprayPoints = null;
    this.spGeo = null;
    this.spMat = null;
    this.spSeed = [];
    this.board = null;
    this.surfer = null;
    this.surferPoses = new Map();
    this.boardState = {
      lead: 0, // Feet behind the peel line (x = 0)
      pos: null,
      fwd: null,
      normal: null
    };

    // Drag-to-look offsets in 1st Person mode
    this.fpvYaw = 0;
    this.fpvPitch = 0;
    this.fpvDragging = false;
    this.lastPtr = { x: 0, y: 0 };

    // Grid resolution
    this.NX = 176;
    this.NU = 140;
    this.buildGridLines();
    this.SPRAY_COUNT = 3000;

    this.state = {
      spotName: "Melbourne Shores",
      region: "Florida",
      waveHeightFt: 5.0,
      periodS: 12.0,
      slope: 0.085,        // Bathymetry tan(alpha), inferred from spot bottomType
      windKt: -8,          // Signed knots: <0 offshore, >0 onshore
      tide: 0.5,           // 0 low -> 1 high
      chop: 0.16,
      weatherCode: 1,
      viewMode: "fpv",     // "fpv" | "side" | "orbit"
      stance: "crouched",  // "crouched" (barrel stance, 2.95 ft eyes) | "standing" (5'7", 4.65 ft eyes; ducks under low roofs)
      isMetric: false
    };

    this.onResize = () => this.resize();
    window.addEventListener("resize", this.onResize);
  }

  /**
   * Infers a realistic nearshore seabed slope tan(alpha) from a spot's bottom description.
   */
  static estimateSlopeFromBottom(bottomType = "") {
    const b = bottomType.toLowerCase();
    if (b.includes("slab") || b.includes("ledge") || b.includes("shallow lava") || b.includes("wedge") || b.includes("shorebreak")) {
      return 0.135;
    }
    if (b.includes("reef") || b.includes("jetty") || b.includes("canyon") || b.includes("outer bar") || b.includes("big wave")) {
      return 0.11;
    }
    if (b.includes("cobble") || b.includes("point") || b.includes("inlet")) {
      return 0.095;
    }
    if (b.includes("gentle") || b.includes("waikiki") || b.includes("longboard") || b.includes("bay")) {
      return 0.04;
    }
    return 0.065; // Typical sandbar / beachbreak
  }

  computeHydrodynamics() {
    const H0 = Math.max(0.5, this.state.waveHeightFt);
    const T = Math.max(4.0, this.state.periodS);
    const L0 = (G_FT * T * T) / (2 * Math.PI);
    const steepness = H0 / L0;
    const sqrtSteep = Math.sqrt(Math.max(0.0002, steepness));
    const xi0 = this.state.slope / sqrtSteep;

    const tideMod = 1.18 - 0.34 * this.state.tide;
    const windNorm = Math.max(-1, Math.min(1, this.state.windKt / 25));
    const offshoreHold = Math.max(0, -windNorm);
    const onshorePush = Math.max(0, windNorm);

    const xiEff = xi0 * tideMod * (1 + offshoreHold * 0.22 - onshorePush * 0.38);

    let regime = "Plunging";
    let regimeClass = "plunging";
    if (xi0 < 0.4) {
      regime = "Spilling";
      regimeClass = "spilling";
    } else if (xi0 > 2.0) {
      regime = "Surging";
      regimeClass = "surging";
    }

    const plungeRise = smoothstep(0.32, 0.72, xiEff);
    const plungeFall = 1 - smoothstep(1.95, 3.1, xiEff);
    const plungeFac = Math.max(
      0,
      Math.min(1, plungeRise * plungeFall * (1 + offshoreHold * 0.35) * (1 - onshorePush * 0.78))
    );
    const spillFac = Math.max(
      0,
      Math.min(1, Math.max(1 - smoothstep(0.28, 0.68, xiEff), onshorePush * 0.88))
    );
    const surgeFac = smoothstep(1.85, 2.8, xiEff);
    const effChop = Math.max(0.02, Math.min(1.0, this.state.chop + onshorePush * 0.55 - offshoreHold * 0.22));

    return {
      L0,
      steepness,
      xi0,
      xiEff,
      regime,
      regimeClass,
      plungeFac,
      spillFac,
      surgeFac,
      offshoreHold,
      onshorePush,
      windNorm,
      effChop
    };
  }

  async ensureInitialized(onStatus) {
    if (this.ready) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        if (onStatus) onStatus("Loading Wave Simulation...");
        const [threeMod, orbitMod] = await Promise.all([
          import("three"),
          import("three/addons/controls/OrbitControls.js")
        ]);
        this.THREE = threeMod;
        this.OrbitControls = orbitMod.OrbitControls;
        this.buildScene();
        this.ready = true;
        return true;
      } catch (err) {
        console.error("Failed to load Three.js:", err);
        if (onStatus) onStatus("Could not load 3D engine (check internet connection).");
        this.initPromise = null;
        return false;
      }
    })();

    return this.initPromise;
  }

  buildScene() {
    const THREE = this.THREE;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.scene = new THREE.Scene();
    const skyHorizon = new THREE.Color("#b8d9e2");
    const skyZenith = new THREE.Color("#3b738f");
    this.scene.fog = new THREE.FogExp2("#b8d9e2", 0.0085);

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.15, 420);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.container.innerHTML = "";
    this.container.appendChild(this.renderer.domElement);

    this.controls = new this.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 95;

    // Sky gradient dome
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: skyZenith },
        uHor: { value: skyHorizon },
        uSunDir: { value: new THREE.Vector3(-0.35, 0.38, -0.85).normalize() }
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHor;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y * 1.45, 0.0, 1.0);
          vec3 col = mix(uHor, uTop, pow(h, 0.58));
          float sun = max(dot(normalize(vDir), uSunDir), 0.0);
          col += vec3(1.0, 0.96, 0.88) * (pow(sun, 18.0) * 0.22 + smoothstep(0.996, 0.9992, sun) * 0.9);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(260, 32, 16), this.skyMat));

    // Parametric Slice & Peel Wave Mesh
    const NX = this.NX;
    const NU = this.NU;
    this.geom = new THREE.BufferGeometry();
    const vertCount = (NX + 1) * (NU + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const foamAttr = new Float32Array(vertCount);
    const thickAttr = new Float32Array(vertCount);
    const tubeAttr = new Float32Array(vertCount);
    const crashAttr = new Float32Array(vertCount);
    const uvs = new Float32Array(vertCount * 2);

    const indices = [];
    for (let ix = 0; ix < NX; ix++) {
      for (let iu = 0; iu < NU; iu++) {
        const a = ix * (NU + 1) + iu;
        const b = a + 1;
        const c = a + (NU + 1);
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    this.geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.geom.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    this.geom.setAttribute("aFoam", new THREE.BufferAttribute(foamAttr, 1));
    this.geom.setAttribute("aThick", new THREE.BufferAttribute(thickAttr, 1));
    this.geom.setAttribute("aTube", new THREE.BufferAttribute(tubeAttr, 1));
    this.geom.setAttribute("aCrash", new THREE.BufferAttribute(crashAttr, 1));
    this.geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    this.geom.setIndex(indices);

    // Water is only ever seen from the air, so back faces are skipped: on the razor-thin lip they
    // would otherwise z-fight with the front ones
    this.waterMat = new THREE.ShaderMaterial({
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uTravel: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.35, 0.38, -0.85).normalize() },
        uSkyTop: { value: skyZenith },
        uSkyHor: { value: skyHorizon },
        uFogColor: { value: skyHorizon },
        uFogDensity: { value: 0.0082 },
        uChop: { value: this.state.chop }
      },
      vertexShader: `
        attribute float aFoam;
        attribute float aThick;
        attribute float aTube;
        attribute float aCrash;
        varying float vCrash;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vFoam;
        varying float vThick;
        varying float vTube;
        varying vec2 vUv;
        void main() {
          vTube = aTube;
          vCrash = aCrash;
          vFoam = aFoam;
          vThick = aThick;
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uTravel;
        uniform vec3 uSunDir;
        uniform vec3 uSkyTop;
        uniform vec3 uSkyHor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uChop;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vFoam;
        varying float vThick;
        varying float vCrash; // 1 = exploding / tumbling whitewater
        varying float vTube; // 1 = inside the hollow barrel, 0 = open water
        varying vec2 vUv;    // x: surface distance from the lip tip (ft), y: profile parameter u

        float hash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = m * p * 2.02 + vec2(13.1, 29.3);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          // Tear the foaming lip edge into a ragged fringe (vUv.x = feet back from the lip tip)
          float wx = vWorldPos.x + uTravel;           // fixed to the water: streams past the rider
          float lx = vWorldPos.x + uTravel * 0.3;     // fine detail moves slower so it never strobes
          float lipDist = abs(vUv.x);
          if (lipDist < 0.45 && vThick < 0.2 && vFoam > 0.3) {
            float tear = 0.7 * fbm(vec2(lx * 4.5, uTime * 1.3)) + 0.6 * noise(vec2(lx * 19.0, uTime * 2.6));
            if (lipDist < (tear - 0.40) * 0.36 * smoothstep(0.3, 0.6, vFoam)) discard;
          }

          vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // Ripples follow the curling surface (x, surface distance) so nothing smears on steep water
          vec2 surf = vec2(wx, vUv.x);
          vec3 slopeDir = normalize(cross(vec3(1.0, 0.0, 0.0), N) + vec3(0.0, 1e-4, 0.0));
          vec2 ripUv = surf * 0.55;
          float r1 = fbm(ripUv + vec2(0.0, uTime * 0.85));
          float r2 = fbm(ripUv * 2.4 + vec2(uTime * 0.35, uTime * 0.65));
          float r3 = noise(vec2(lx, vUv.x) * 2.86 + vec2(-uTime * 0.4, uTime * 1.1));
          float calm = 1.0 - 0.55 * vTube; // offshore-groomed glass inside the tube
          float microAmp = (0.12 + uChop * 0.28) * calm;
          N = normalize(
            N
            + vec3((r1 - 0.5) * microAmp + (r3 - 0.5) * microAmp * 0.35, 0.0, 0.0)
            + slopeDir * (r2 - 0.5) * microAmp
          );

          // Long flow lines drawn up the face and over the roof
          float flow = fbm(vec2(wx * 1.15 + vUv.x * 0.42, vUv.x * 0.13 + uTime * 0.55));
          float flowFine = fbm(vec2(lx * 3.4 + vUv.x * 1.15, vUv.x * 0.22 + uTime * 0.8));
          N = normalize(N + vec3((flow - 0.5) * (0.08 * (1.0 - vThick) + 0.30 * vTube), 0.0, 0.0));

          vec3 cDeep = vec3(0.028, 0.125, 0.155);
          vec3 cTeal = vec3(0.195, 0.495, 0.575);
          vec3 cMint = vec3(0.463, 0.902, 0.580);

          float viewThrough = pow(clamp(dot(-V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 1.5);
          float thinness = clamp(1.0 - vThick, 0.0, 1.0);
          float sss = pow(thinness, 1.9) * (0.48 + 0.52 * viewThrough);

          vec3 waterCol = mix(cDeep, cTeal, smoothstep(0.08, 0.72, thinness + max(N.y, 0.0) * 0.18));
          waterCol = mix(waterCol, cMint, clamp(sss * 0.92, 0.0, 0.85));

          float diff = 0.40 + 0.60 * max(dot(N, normalize(vec3(0.32, 0.82, 0.50))), 0.0);
          float pocketAO = mix(0.50, 1.0, smoothstep(-0.62, 0.36, N.y));
          // Sunlight arriving THROUGH the water from behind the wave: the thinner the sheet, the
          // brighter it glows, so the roof is a lit turquoise ceiling instead of a shadow
          float through = exp(-1.9 * vThick) * smoothstep(0.590, 0.615, vUv.y) * (1.0 - smoothstep(-0.25, 0.45, N.y));
          float streaks = 0.62 + 0.76 * (0.6 * flow + 0.4 * flowFine);
          vec3 glowCol = mix(vec3(0.075, 0.430, 0.445), vec3(0.340, 0.830, 0.640), smoothstep(0.30, 0.95, through));
          waterCol *= diff * mix(pocketAO, 1.0, 0.45 * vTube) * mix(1.0, 0.66 + 0.72 * (0.5 * flow + 0.5 * flowFine), vTube);
          waterCol = mix(waterCol, glowCol * streaks, clamp(through * 1.25, 0.0, 0.92));

          float fresnel = pow(1.0 - max(dot(V, N), 0.0), 3.1);
          vec3 R = reflect(-V, N);
          float rUp = clamp(R.y, 0.0, 1.0);
          vec3 skyRefl = mix(uSkyHor, uSkyTop, pow(rUp, 0.58));
          // Inside the barrel the only sky to mirror is the open exit (+X); the rest is lit water
          vec3 tubeRefl = mix(cTeal * 0.62, uSkyHor, smoothstep(0.80, 1.0, R.x) * 0.75);
          skyRefl = mix(skyRefl, tubeRefl, vTube);
          vec3 col = mix(waterCol, skyRefl, clamp(fresnel * 0.78 + 0.04, 0.0, 0.88) * (1.0 - 0.35 * vTube));

          vec3 H = normalize(uSunDir + V);
          float specSharp = pow(max(dot(N, H), 0.0), 130.0);
          float specBroad = pow(max(dot(N, H), 0.0), 22.0);
          col += vec3(1.0, 0.97, 0.88) * (specSharp * 0.95 + specBroad * 0.09);

          vec2 fUv = vec2(surf.x * 0.36, surf.y * 0.34 + uTime * 0.55);
          float fNoise = fbm(fUv * 1.7 + vec2(fbm(fUv * 0.9), 0.0) * 1.5);
          float lacy = fbm(fUv * 5.2 + vec2(0.0, uTime * 0.35));
          // Fine bubble lace fades in only up close, where the coarse octaves would look like fog
          float nearLace = (fbm(vec2(lx, vUv.x) * vec2(7.5, 4.2) + vec2(fNoise * 3.0, uTime * 0.9)) - 0.47)
            * smoothstep(26.0, 5.0, length(cameraPosition - vWorldPos));
          float foamMask = smoothstep(0.22, 0.64, vFoam * 1.2 + (fNoise - 0.38) * 0.74 + (lacy - 0.48) * 0.34 + nearLace * 0.85);
          foamMask *= smoothstep(0.04, 0.24, vFoam);

          float billow = clamp(0.40 + diff * 0.52 + (lacy - 0.5) * 0.75 + (fNoise - 0.45) * 0.45 + nearLace * 0.9, 0.0, 1.0);
          vec3 foamCol = mix(vec3(0.52, 0.71, 0.77), vec3(0.98, 1.0, 1.0), billow);
          if (vCrash > 0.02) {
            // Heaped, churning foam: light the billows from their own relief, blue-teal in the hollows
            vec2 cUv = vec2(wx * 0.85, vUv.x * 0.85 - uTime * 2.4);
            float b0 = fbm(cUv);
            float bx = fbm(cUv + vec2(0.16, 0.0)) - b0;
            float by = fbm(cUv + vec2(0.0, 0.16)) - b0;
            vec3 bN = normalize(N - vec3(1.0, 0.0, 0.0) * bx * 4.5 - slopeDir * by * 4.5);
            float bl = 0.5 + 0.5 * dot(bN, normalize(vec3(0.25, 0.85, 0.45)));
            float hollow = smoothstep(0.30, 0.58, b0);
            vec3 heap = mix(vec3(0.33, 0.56, 0.63), vec3(1.0), clamp(bl * 0.85 + 0.22, 0.0, 1.0) * (0.55 + 0.45 * hollow));
            foamCol = mix(foamCol, heap, vCrash * 0.9);
            foamMask = max(foamMask, vCrash * smoothstep(0.24, 0.40, b0 + vFoam * 0.12));
          }
          foamCol *= mix(vec3(1.0), vec3(0.82, 0.96, 0.95), vTube); // shaded by the roof
          col = mix(col, foamCol, clamp(foamMask * 0.94, 0.0, 0.95));

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.94));

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.scene.add(new THREE.Mesh(this.geom, this.waterMat));

    // Spray: mist feathering off the lip, plus droplets and foam plumes blasted up by the impact
    this.spSeed = [];
    for (let i = 0; i < this.SPRAY_COUNT; i++) {
      this.spSeed.push({
        kind: i % 20 < 2 ? "mist" : i % 20 < 9 ? "drop" : "plume",
        phase: Math.random(),
        r: [Math.random(), Math.random(), Math.random(), Math.random(), Math.random()]
      });
    }
    this.spGeo = new THREE.BufferGeometry();
    this.spGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.SPRAY_COUNT * 3), 3));
    this.spGeo.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(this.SPRAY_COUNT), 1));
    this.spGeo.setAttribute("aAlpha", new THREE.BufferAttribute(new Float32Array(this.SPRAY_COUNT), 1));
    this.spGeo.setAttribute("aSeed", new THREE.BufferAttribute(Float32Array.from(this.spSeed, (d) => d.phase), 1));
    this.spMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPx: { value: 500 }, // drawing-buffer pixels per foot at 1 ft
        uFogColor: { value: skyHorizon },
        uFogDensity: { value: 0.0082 }
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute float aSeed;
        uniform float uPx;
        varying float vAlpha;
        varying float vSeed;
        varying float vDist;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDist = -mv.z;
          vAlpha = aAlpha * smoothstep(1.5, 5.0, vDist); // never a blob on the lens
          vSeed = aSeed;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha > 0.001 ? max(1.0, aSize * uPx / max(vDist, 0.1)) : 0.0;
        }
      `,
      fragmentShader: `
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying float vAlpha;
        varying float vSeed;
        varying float vDist;
        float hash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
        }
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float n = noise(p * 2.6 + vSeed * 91.0) * 0.6 + noise(p * 6.5 + vSeed * 57.0) * 0.4;
          // Ragged puff, not a disc
          float a = smoothstep(1.0, 0.25, length(p) + (n - 0.5) * 0.9) * (0.45 + 0.8 * n);
          a *= vAlpha;
          if (a < 0.01) discard;
          // Sunlit crown, blue-teal underside, so plumes stand out against the white bore
          vec3 col = mix(vec3(0.42, 0.64, 0.71), vec3(1.0), clamp(0.62 - p.y * 0.55 + (n - 0.5) * 0.9, 0.0, 1.0));
          float fog = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
          gl_FragColor = vec4(mix(col, uFogColor, fog), min(a, 1.0));
        }
      `
    });
    this.sprayPoints = new THREE.Points(this.spGeo, this.spMat);
    this.sprayPoints.frustumCulled = false;
    this.scene.add(this.sprayPoints);

    // Single physically-simulated 6'0" shortboard riding directly on the live wave surface
    // plus a sculpted 5'7" surfer for scale in every view but 1st Person
    this.buildSurfboard();
    this.surfer = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.02 })
    );
    this.scene.add(this.surfer);
    this.scene.add(new THREE.HemisphereLight(0xcbe8f0, 0x16424f, 1.35));
    const bLight = new THREE.DirectionalLight(0xfff6e0, 1.25);
    bLight.position.set(-8, 16, 12);
    this.scene.add(bLight);

    // Drag-to-look listeners for 1st Person view
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => {
      if (this.state.viewMode !== "fpv") return;
      this.fpvDragging = true;
      this.lastPtr = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.fpvDragging || this.state.viewMode !== "fpv") return;
      this.fpvYaw = Math.max(-2.6, Math.min(2.6, this.fpvYaw - (e.clientX - this.lastPtr.x) * 0.0045));
      this.fpvPitch = Math.max(-0.45, Math.min(0.65, this.fpvPitch - (e.clientY - this.lastPtr.y) * 0.0045));
      this.lastPtr = { x: e.clientX, y: e.clientY };
      if (!this.playing) this.updateFpvCamera();
    });
    window.addEventListener("pointerup", () => {
      this.fpvDragging = false;
    });

    this.applyWeatherMood();
    this.updateWave();
    this.applyViewMode(this.state.viewMode);
  }

  /**
   * Rocker curve shared by board extrusion and deck graphics so paint stripe,
   * stringer, and tail pad conform flush to the curved surfboard deck.
   */
  boardRocker(bx) {
    if (bx > 0.6) return Math.pow((bx - 0.6) / 2.55, 2) * 0.44;
    return Math.pow(Math.min(0, bx + 1.0) / 2.0, 2) * 0.12;
  }

  /**
   * Builds a sculpted, smooth parametric 6'0" shortboard (local +X = nose, +Y = deck up, +Z = right rail)
   * with real foil thickness, rounded rails, and a crisp CanvasTexture deck graphic
   * (zero ExtrudeGeometry chord-bridging or z-fighting!) driven by live wave physics.
   */
  buildSurfboard() {
    const THREE = this.THREE;
    this.board = new THREE.Group();
    this.scene.add(this.board);

    const X_TAIL = -2.95;
    const X_NOSE = 3.15;
    const LEN = X_NOSE - X_TAIL;

    // Classic 6'0" shortboard half-width curve (u=0 tail -> u=1 nose)
    const outlineCurve = new THREE.SplineCurve([
      new THREE.Vector2(0.0, 0.25),
      new THREE.Vector2(0.10, 0.45),
      new THREE.Vector2(0.24, 0.65),
      new THREE.Vector2(0.44, 0.77),
      new THREE.Vector2(0.64, 0.71),
      new THREE.Vector2(0.82, 0.48),
      new THREE.Vector2(0.94, 0.22),
      new THREE.Vector2(1.0, 0.0)
    ]);
    const halfWAt = (u) => Math.max(0.008, outlineCurve.getPoint(Math.max(0, Math.min(1, u))).y);
    const halfTAt = (u) => 0.032 + 0.088 * Math.pow(Math.sin(Math.max(0, Math.min(1, u)) * Math.PI), 0.78);

    const NX = 36;
    const NZ = 18;
    const buildShell = (isTop) => {
      const geo = new THREE.BufferGeometry();
      const verts = new Float32Array((NX + 1) * (NZ + 1) * 3);
      const uvs = new Float32Array((NX + 1) * (NZ + 1) * 2);
      const idx = [];

      for (let ix = 0; ix <= NX; ix++) {
        const u = ix / NX;
        const bx = X_TAIL + u * LEN;
        const hw = halfWAt(u);
        const ht = halfTAt(u);
        const rock = this.boardRocker(bx);

        for (let iz = 0; iz <= NZ; iz++) {
          const v = iz / NZ;
          const s = v * 2 - 1; // -1 left rail -> +1 right rail
          const bz = s * hw;
          // Smooth domed fiberglass deck vs tucked slight-vee bottom hull
          const edge = Math.max(0, 1 - s * s);
          const dy = isTop
            ? ht * Math.pow(edge, 0.42)
            : -ht * 0.52 * Math.pow(edge, 0.30);

          const k = ix * (NZ + 1) + iz;
          verts[k * 3] = bx;
          verts[k * 3 + 1] = rock + dy;
          verts[k * 3 + 2] = bz;
          uvs[k * 2] = u;
          uvs[k * 2 + 1] = v;
        }
      }
      for (let ix = 0; ix < NX; ix++) {
        for (let iz = 0; iz < NZ; iz++) {
          const a = ix * (NZ + 1) + iz;
          const b = a + 1;
          const c = a + (NZ + 1);
          const d = c + 1;
          if (isTop) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
      geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };

    // High-res painted deck texture (u=0 tail -> u=1 nose, v=0..1 left->right rail)
    const texW = 1024;
    const texH = 512;
    const cvs = document.createElement("canvas");
    cvs.width = texW;
    cvs.height = texH;
    const ctx = cvs.getContext("2d");

    // Clean fiberglass off-white base
    ctx.fillStyle = "#f4fbfc";
    ctx.fillRect(0, 0, texW, texH);

    // Mint green nose paint dip (#76E694) with crisp diagonal surf-shop line
    ctx.fillStyle = "#76e694";
    ctx.beginPath();
    ctx.moveTo(texW * 0.68, 0);
    ctx.lineTo(texW, 0);
    ctx.lineTo(texW, texH);
    ctx.lineTo(texW * 0.74, texH);
    ctx.closePath();
    ctx.fill();

    // Subtle crisp accent pinline separating mint nose & white deck
    ctx.strokeStyle = "#0b2a30";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(texW * 0.68, 0);
    ctx.lineTo(texW * 0.74, texH);
    ctx.stroke();

    // Full center stringer (#3B8EA0) nose to tail
    ctx.fillStyle = "#3b8ea0";
    ctx.fillRect(0, texH * 0.5 - 7, texW, 14);

    // Subtle darker tail traction pad (#0B2A30) with kick grooves
    const padX0 = texW * 0.055;
    const padX1 = texW * 0.255;
    ctx.fillStyle = "#0b2a30";
    ctx.beginPath();
    ctx.moveTo(padX0, texH * 0.28);
    ctx.lineTo(padX1, texH * 0.19);
    ctx.lineTo(padX1, texH * 0.81);
    ctx.lineTo(padX0, texH * 0.72);
    ctx.closePath();
    ctx.fill();
    // Subtle diamond traction line grooves
    ctx.strokeStyle = "rgba(118, 230, 148, 0.22)";
    ctx.lineWidth = 2;
    for (let px = padX0 + 18; px < padX1 - 8; px += 22) {
      ctx.beginPath();
      ctx.moveTo(px, texH * 0.22);
      ctx.lineTo(px, texH * 0.78);
      ctx.stroke();
    }

    const deckTex = new THREE.CanvasTexture(cvs);
    deckTex.colorSpace = THREE.SRGBColorSpace;
    deckTex.anisotropy = 4;

    const topMesh = new THREE.Mesh(
      buildShell(true),
      new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.22, metalness: 0.04 })
    );
    const botMesh = new THREE.Mesh(
      buildShell(false),
      new THREE.MeshStandardMaterial({ color: 0xeef7f9, roughness: 0.22, metalness: 0.04 })
    );
    this.board.add(topMesh);
    this.board.add(botMesh);

    // Thruster fins underneath tail
    const finGeo = new THREE.ConeGeometry(0.15, 0.42, 4);
    finGeo.scale(1.45, 1, 0.22);
    const finMat = new THREE.MeshStandardMaterial({ color: 0x0b2a30, roughness: 0.35 });
    const cFin = new THREE.Mesh(finGeo, finMat);
    cFin.rotation.x = Math.PI;
    cFin.position.set(-2.22, -0.22 + this.boardRocker(-2.22), 0);
    this.board.add(cFin);
    [-0.38, 0.38].forEach((fz) => {
      const sFin = new THREE.Mesh(finGeo, finMat);
      sFin.rotation.x = Math.PI;
      sFin.position.set(-1.66, -0.20 + this.boardRocker(-1.66), fz);
      this.board.add(sFin);
    });
  }

  /**
   * Where the surfer trims, as feet behind the peel line. Overhead plunging surf puts them deep
   * under the roof; small or mushy waves put them on the clean face just ahead of the curl.
   * The spot is constant, so the board holds the pocket while the wave crashes behind it.
   */
  boardLead(hydro) {
    const H = this.state.waveHeightFt;
    const { formLen, tubeLen } = this.tubeStages(hydro);
    // Commit to one line or the other: halfway would park their head right on the falling lip
    const makeable = H >= 4.3 && hydro.plungeFac > 0.74;
    // Tube: tail a few feet ahead of the closeout. Open face: right in front of the breaking lip
    return makeable ? formLen + tubeLen * 0.55 : lerp(0, 1.5, hydro.plungeFac);
  }

  /**
   * Seats the board on the live wave surface. The surfer rides away from the collapsing section
   * (+X), wave wall on the left, open shoulder ahead. The hull plane is fitted to surface samples
   * at nose, tail and both rails, then lifted just enough that the concave face never cuts the deck.
   */
  stepBoardPhysics(dt) {
    if (!this.board || !this.THREE) return;
    const THREE = this.THREE;
    const hydro = this.computeHydrodynamics();
    const H = this.state.waveHeightFt;
    const t = this.simTime;
    const bs = this.boardState;
    this.frameDt = dt;

    // Glide to a new trim spot while playing; snap when paused so knob edits show immediately
    const k = this.playing && bs.pos ? 1 - Math.exp(-dt * 3.5) : 1;
    bs.lead += (this.boardLead(hydro) - bs.lead) * k;
    const bx = -bs.lead;

    // Lower concave pocket: a fixed fraction of the way from the tube wall out to the foot
    const deep = smoothstep(0, 12, bs.lead); // 0 on the open face, 1 in the tube
    const outFrac = lerp(0.84, 0.66 - 0.06 * smoothstep(5, 9, H), deep);
    const track = (x) => {
      const F = this.sliceFrame(x, t, hydro);
      return F.lineCurveZ + F.footZ * outFrac;
    };
    const half = 2.4;
    const zC = track(bx);
    const drift = Math.max(-0.10, Math.min(0.10, (track(bx + half) - track(bx - half)) / (2 * half)));
    const zN = zC + drift * half;
    const zT = zC - drift * half;
    const at = (x, z) => new THREE.Vector3(x, this.surfaceAt(x, z, t, hydro)[1], z);

    const nose = at(bx + half, zN);
    const tail = at(bx - half, zT);
    const fwd = nose.clone().sub(tail).normalize();
    const railW = 0.6;
    const wallRail = at(bx, zC - railW);
    const outRail = at(bx, zC + railW);
    const right = outRail.clone().sub(wallRail);
    right.addScaledVector(fwd, -right.dot(fwd)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

    // Lift so the hull rests on the highest contact point, with the rails biting slightly
    const mid = nose.clone().add(tail).multiplyScalar(0.5);
    let lift = -Infinity;
    for (let ax = -2.6; ax <= 2.0; ax += 1.15) {
      for (const az of [-0.62, 0, 0.62]) {
        lift = Math.max(lift, at(bx + ax, zC + drift * ax + az).sub(mid).dot(up));
      }
    }
    const pos = mid.addScaledVector(up, lift + 0.02);

    this.board.position.copy(pos);
    this.board.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, up, right));

    this.placeSurfer(pos, fwd, up, hydro);

    bs.pos = pos;
    bs.fwd = fwd;
    bs.normal = up;
    bs.right = right;
  }

  /**
   * Stands the 5'7" surfer on the deck in every view except 1st Person (where the camera is their
   * eyes). They balance between the deck and true vertical, and crouch to fit under the roof.
   */
  placeSurfer(pos, fwd, up, hydro) {
    if (!this.surfer) return;
    this.surfer.visible = this.state.viewMode !== "fpv";
    if (!this.surfer.visible) return;
    const THREE = this.THREE;
    const stand = new THREE.Vector3(0, 1, 0).addScaledVector(up, 1.1);
    stand.addScaledVector(fwd, -stand.dot(fwd)).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, stand).normalize();

    const want = this.state.stance === "crouched" ? 2.95 : 4.35;
    const eye = Math.round(this.headroom(pos, stand, want, hydro, 0.75) / 0.3) * 0.3;
    if (eye !== this.surfer.userData.eye) {
      if (!this.surferPoses.has(eye)) this.surferPoses.set(eye, buildSurferGeometry(THREE, eye));
      this.surfer.geometry = this.surferPoses.get(eye);
      this.surfer.userData.eye = eye;
    }
    // Small balance corrections so the figure looks alive without leaving its spot
    const sway = Math.sin(this.simTime * 1.3) * 0.03 + Math.sin(this.simTime * 2.9) * 0.012;
    this.surfer.position.copy(pos).addScaledVector(up, 0.03);
    this.surfer.quaternion
      .setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, stand, right))
      .premultiply(new THREE.Quaternion().setFromAxisAngle(fwd, sway));
  }

  applyWeatherMood() {
    if (!this.skyMat || !this.waterMat || !this.scene) return;
    const wc = this.state.weatherCode;
    const overcast = wc >= 3 && wc <= 49;
    const stormy = wc >= 50;

    // Preserve the crisp, luminous sky & backlit ocean mood from wave-sim.html
    // with only subtle atmospheric shifts for overcast/stormy conditions.
    if (stormy) {
      this.skyMat.uniforms.uTop.value.set("#365d73");
      this.skyMat.uniforms.uHor.value.set("#95b2be");
      this.scene.fog.color.set("#95b2be");
      this.waterMat.uniforms.uFogColor.value.set("#95b2be");
    } else if (overcast) {
      this.skyMat.uniforms.uTop.value.set("#42748f");
      this.skyMat.uniforms.uHor.value.set("#b1cfd9");
      this.scene.fog.color.set("#b1cfd9");
      this.waterMat.uniforms.uFogColor.value.set("#b1cfd9");
    } else {
      this.skyMat.uniforms.uTop.value.set("#3b738f");
      this.skyMat.uniforms.uHor.value.set("#b8d9e2");
      this.scene.fog.color.set("#b8d9e2");
      this.waterMat.uniforms.uFogColor.value.set("#b8d9e2");
    }
  }

  /**
   * The scene rides along with the break: the lip always starts pitching at x = 0 (-X has broken,
   * +X is open shoulder) and the water streams past toward -X at the speed the wave peels.
   */
  advance(dt) {
    this.simTime += dt;
    this.travel = (this.travel + this.peelSpeed() * dt) % 20000;
  }

  /** Down-the-line speed (ft/s), scaled from the shallow-water breaking celerity sqrt(g * H / 0.78). */
  peelSpeed() {
    return 0.7 * Math.sqrt((G_FT * this.state.waveHeightFt) / 0.78);
  }

  /**
   * Lengths (ft) of the breaking stages behind the peel line. The hollow section scales with
   * wave size and plunging strength, so a 10 ft slab holds a long tube and 2 ft surf barely curls.
   */
  tubeStages(hydro) {
    const H = this.state.waveHeightFt;
    const formLen = 4.5 + 0.75 * H;
    const tubeLen = (2 + 1.6 * H) * hydro.plungeFac * (0.72 + 0.28 * hydro.offshoreHold);
    // The closeout surges and backs off a little as it chases the board
    const surge = (Math.sin(this.simTime * 1.1) + 0.6 * Math.sin(this.simTime * 2.3)) * 0.05 * H;
    return { formLen, tubeLen, collapseAt: formLen + tubeLen + surge, collapseLen: 5 + 0.6 * H };
  }

  /** Feet behind the peel line where the lip hits the trough: always clear of the board's tail. */
  impactStation(hydro) {
    const { formLen, tubeLen } = this.tubeStages(hydro);
    return Math.max(this.boardLead(hydro) + 3.6, formLen + tubeLen * 0.42);
  }

  /** Weight (0..1) of the piece of lip that lands at water station xw. */
  burstAt(xw) {
    return smoothstep(0.28, 0.72, valueNoise(xw / (1.1 * this.state.waveHeightFt + 1.5), 3.7));
  }

  /** Tumbling whitewater relief: big lumps that roll over the crest and down the front (-1..1). */
  churn(F, roll) {
    const k = 1 / (0.42 * F.h + 0.5);
    return turbulence(F.xw * k, roll * 3.2 - F.t * 1.5) * 2 - 1;
  }

  /**
   * Everything about the wave cross-section at one X station that does not depend on u.
   * Separate stages run down the line, so a landing lip never fills in the tube:
   *   curl     - crest pitches forward (classic wave-sim.html hook)
   *   thrown   - lip sheet falls to the trough, leaving a hollow almond tube behind it
   *   impact   - the lip slams the trough and throws water back up (splash-up)
   *   collapse - roof caves in and surges shoreward as a tall tumbling bore
   *   decay    - the bore loses height and spreads out as it rolls away
   */
  sliceFrame(x, t, hydro) {
    const H = this.state.waveHeightFt;
    const s = -x;
    const { formLen, tubeLen, collapseAt, collapseLen } = this.tubeStages(hydro);

    const breakPhase = smoothstep(-4.0, Math.min(28, 8 + 2 * H), s);
    const curl = smoothstep(-4.0, formLen + 2 + 0.4 * H, s);
    const c = hydro.plungeFac * curl;
    // The lip only lets go once the hook is fully formed (keeps both faces of the sheet apart)
    const thrown =
      smoothstep(formLen * 0.35, formLen + tubeLen * 0.5, s) *
      smoothstep(0.55, 0.95, curl) *
      smoothstep(0.55, 0.95, hydro.plungeFac);
    const collapse =
      smoothstep(collapseAt, collapseAt + collapseLen, s) * hydro.plungeFac;
    const spill = hydro.spillFac * breakPhase;
    const surge = hydro.surgeFac * breakPhase;

    const shoulderAmp = 0.22 + 0.78 * (1.0 - smoothstep(10.0, 50.0, x));
    const h =
      H * shoulderAmp * (0.76 + 0.24 * Math.min(1, breakPhase * 1.4)) * (1 - 0.14 * collapse) *
      (1 - 0.45 * smoothstep(collapseAt + collapseLen, collapseAt + collapseLen + 30 + 5 * H, s) * collapse);

    const openFoot = Math.max(4.0, h * (1.42 - 0.34 * surge + 0.58 * spill));
    const tubeFoot = h * (0.96 - 0.08 * thrown);
    const hold = 0.16 * hydro.offshoreHold;

    // Lip tip: hooks out, then falls along a ballistic arc to the trough
    const drop = Math.pow(thrown, 1.5);
    const lipZ = h * lerp(lerp(0.68 + hold, 1.1, thrown), 1.72, collapse);
    const lipY = h * lerp(0.76 - 0.71 * drop, 0.03, collapse);

    const xw = x + this.travel; // station in the water's own frame
    const xr = x + this.travel * 0.3; // surface ripples run partly with the wave
    // Each stretch of lip lands with its own weight, so explosions come in bursts, not a smooth ridge
    const burst = this.burstAt(xw);
    const impactAt = this.impactStation(hydro);
    const splash =
      hydro.plungeFac *
      smoothstep(impactAt, impactAt + 0.35 * H + 1.5, s) *
      (1 - smoothstep(collapseAt + collapseLen * 0.7, collapseAt + collapseLen + 2.2 * H + 4, s)) *
      (0.35 + 0.85 * burst);
    const farX = Math.exp(-(x * x) / 9025);

    return {
      x, t, H, h, c, xw, farX, burst, splash, s, thrown, collapse, spill, surge, breakPhase,
      lineCurveZ: Math.sin(x * 0.045) * 2.2 * Math.exp(-Math.pow(x / 130, 2)) - Math.max(-90, Math.min(90, x)) * 0.14,
      backSlopeW: Math.max(6.2, h * (2.05 - 0.58 * c - 0.25 * surge + 0.45 * spill)),
      footZ: lerp(openFoot, tubeFoot, c),
      openFoot,
      lipZ, lipY,
      landing: smoothstep(0.62, 1.0, thrown) * c,
      ripAmp: (0.24 + hydro.effChop * 1.15) * farX,
      ripS1: Math.sin(xr * 0.28 - t * 2.1),
      ripC1: Math.cos(xr * 0.28 - t * 2.1),
      ripS2: Math.sin(xr * 0.52 + t * 2.8),
      ripC2: Math.cos(xr * 0.52 + t * 2.8),
      // Outer roof + inner tube Bezier controls
      o1z: h * lerp(lerp(0.35, 0.52, thrown), 0.78, collapse),
      o1y: h * lerp(lerp(1.0, 1.06, thrown), 1.04, collapse),
      o2z: lerp(lipZ * 0.98, h * 1.70, collapse),
      o2y: h * lerp(lerp(0.86, 0.85, thrown), 0.92, collapse),
      i1z: h * lerp(lerp(0.12, 1.0, thrown), 1.25, collapse),
      i1y: h * lerp(lerp(0.81, 1.62, thrown), 0.04, collapse),
      i2z: h * lerp(lerp(-0.06, -0.72, thrown), 0.95, collapse),
      i2y: h * lerp(0.06 * (1 - thrown), 0.02, collapse)
    };
  }

  /** Open-ocean undulation, faded with distance so the coarse far grid stays flat and clean. */
  seaY(F, z, rip, k, w, amp) {
    const far = F.farX * Math.exp(-(z * z) / 7225);
    if (far < 1e-4) return 0;
    return (Math.sin(z * k - F.t * w) * amp + rip) * far;
  }

  evalSlice(x, u, t, hydro) {
    return this.evalFrame(this.sliceFrame(x, t, hydro), u);
  }

  /**
   * Point on the cross-section F at profile parameter u -> [z, y, foam, thickness].
   * trig is uTrig(u), precomputed per grid row because this runs for every vertex every frame.
   */
  evalFrame(F, u, trig = uTrig(u)) {
    const { x, t, H, h, c, thrown, collapse, spill, landing, footZ, lipZ, lipY } = F;
    const rip =
      ((F.ripS1 * trig[1] + F.ripC1 * trig[0]) * 0.11 + (F.ripC2 * trig[3] + F.ripS2 * trig[2]) * 0.07) * F.ripAmp;
    const sheetRip = rip * Math.min(1, h / 8) * 0.12; // shared by both faces of the lip so they never cross

    let z = 0;
    let y = 0;
    let foam = 0;
    let thick = 1.0;

    if (u <= 0.34) {
      // Back of the wave out to the horizon (cells grow with distance)
      const g = 1 - u / 0.34;
      z = -F.backSlopeW - (0.16 * g + 0.84 * g * g * g) * FAR_Z;
      y = this.seaY(F, z, rip * 0.7, 0.18, 1.2, 0.14 + H * 0.025);
      thick = 0.96;
    } else if (u <= 0.50) {
      const f = (u - 0.34) / 0.16;
      const bw = F.backSlopeW;
      const y0 = this.seaY(F, -bw, 0, 0.18, 1.2, 0.14 + H * 0.025);
      [z, y] = bezier2([-bw, y0], [-bw * 0.52, h * (0.10 + 0.08 * spill)], [-bw * 0.26, h * 0.98], [0, h], f);
      y += rip * (0.28 + 0.26 * (1 - f));
      if (collapse > 0.01) y += this.churn(F, f - 1) * collapse * h * 0.22 * f * f;
      thick = 0.90 - Math.pow(f, 1.3) * (0.62 + 0.24 * c);
      foam = smoothstep(0.55, 1.0, f) * collapse * 0.9;
    } else if (u <= 0.62) {
      // Outer roof: crest -> razor lip tip
      const f = (u - 0.50) / 0.12;
      const [oz, oy] = c >= 1 ? ORIGIN : bezier2([0, h], [F.openFoot * 0.12, h * 0.97], [F.openFoot * 0.24, h * 0.85], [F.openFoot * 0.28, h * 0.72], f);
      const [cz, cy] = c <= 0 ? ORIGIN : bezier2([0, h], [F.o1z, F.o1y], [F.o2z, F.o2y], [lipZ, lipY], f);
      z = lerp(oz, cz, c);
      y = lerp(oy, cy, c) + sheetRip * f + rip * 0.28 * (1 - f) * (1 - 0.7 * c);
      if (collapse > 0.01) {
        // Push lumps out of the rolling front, pinned at the toe where it meets the trough
        const puff = this.churn(F, f) * collapse * h * 0.30 * (1 - Math.pow(f, 5));
        const rz = z - h * 0.55;
        const ry = y - h * 0.1;
        const rl = Math.hypot(rz, ry) || 1;
        z += (rz / rl) * puff * smoothstep(0, 0.3, f);
        y += lerp(1, ry / rl, smoothstep(0, 0.3, f)) * puff * 0.75;
      }
      y = Math.max(0.05, y);
      thick = lerp(0.40 + f * 0.16, Math.max(0.015, 0.13 - f * 0.115), smoothstep(0, 0.6, c));

      // Whitewater lives on the lip edge; the rest of the sheet is glass until the roof caves in
      const lipFoam = smoothstep(0.80 - 0.10 * thrown, 1.0, f) * c * (0.42 + 0.5 * thrown);
      const curtainLace = smoothstep(0.25, 1.0, f) * thrown * c * 0.34;
      const caveIn = smoothstep(0.0, 0.55, collapse + 0.22 * f * smoothstep(0.0, 0.2, collapse)) * 0.96;
      const spillFoam = (0.55 + 0.45 * (1 - f)) * spill * 0.88;
      foam = Math.max(lipFoam, curtainLace, caveIn, spillFoam);
    } else if (u <= 0.82) {
      // Inner tube: lip tip -> ceiling -> concave wall -> foot
      const f = (u - 0.62) / 0.20;
      const [oz, oy] = c >= 1 ? ORIGIN : bezier2([F.openFoot * 0.28, h * 0.72], [F.openFoot * 0.54, h * 0.34], [F.openFoot * 0.78, h * 0.04], [F.openFoot, 0], f);
      const [cz, cy] = c <= 0 ? ORIGIN : bezier2([lipZ, lipY], [F.i1z, F.i1y], [F.i2z, F.i2y], [h * (0.96 - 0.08 * thrown), 0], f);
      z = lerp(oz, cz, c);
      const footSea = f > 0.7 ? this.seaY(F, footZ, rip * 0.65, 0.20, 1.35, 0.12 + H * 0.02) * smoothstep(0.7, 1.0, f) : 0;
      y = lerp(oy, cy, c) + sheetRip * (1 - f) + footSea;
      y = f < 0.7 ? Math.max(0.0, y) : y;
      thick = lerp(0.54 + f * 0.42, Math.min(0.95, 0.02 + f * Math.sqrt(Math.sqrt(f)) * 0.93), smoothstep(0, 0.6, c));

      const lipEdge = (1.0 - smoothstep(0.0, 0.06 + 0.05 * thrown, f)) * c * (0.45 + 0.17 * thrown);
      // Thin foam lines sucked off the trough and drawn up the lower wall
      const wallLace = smoothstep(0.62, 1.0, f) * thrown * c * 0.17;
      const caveIn = smoothstep(0.02, 0.5, collapse) * 0.95;
      const spillCascade = Math.max(1.0 - smoothstep(0.15, 0.88, f), smoothstep(0.35, 0.9, F.breakPhase)) * spill * 0.82;
      foam = Math.max(lipEdge, wallLace, caveIn, spillCascade);
      if (f > 0.7) {
        foam = Math.max(foam, this.troughFoam(F, z));
        y += this.splashY(F, z) * smoothstep(0.7, 1.0, f);
      }
    } else {
      // Trough and open water out to the horizon
      const g = (u - 0.82) / 0.18;
      // First half resolves the splash zone at wave scale; the rest stretches to the horizon
      const g2 = Math.max(0, g - 0.5) * 2;
      z = footZ + (3.4 * H + 3) * g * 2 + g2 * g2 * g2 * FAR_Z;
      y = this.seaY(F, z, rip * 0.65, 0.20, 1.35, 0.12 + H * 0.02) + this.splashY(F, z);
      thick = 0.96;
      foam = this.troughFoam(F, z);
    }

    return [z + F.lineCurveZ, y, foam, thick];
  }

  /**
   * Splash-up: water the lip blasts out of the trough. It erupts just shoreward of the impact,
   * leans outward, and stands taller wherever a heavier stretch of lip came down.
   */
  splashY(F, z) {
    let y = 0;
    const { h, splash, collapse } = F;
    if (splash > 0.01) {
      const d = z - F.lipZ - h * 0.24;
      const w = d < 0 ? 0.17 * h + 0.1 : 0.42 * h + 0.2;
      const q = d / w;
      if (q > -3 && q < 3) {
        const lump = Math.max(0, turbulence(F.xw / (0.20 * h + 0.35), z / (0.24 * h + 0.35) - F.t * 1.6) * 2.1 - 0.35);
        y += splash * h * 0.34 * Math.exp(-q * q) * lump;
      }
    }
    if (collapse > 0.01) {
      // Leftover boil heaving in front of the bore
      const d = (z - F.lipZ) / (1.1 * h + 1);
      if (d > -0.5 && d < 2) y += collapse * h * 0.13 * turbulence(F.xw / (0.5 * h + 0.5), z / (0.5 * h + 0.5)) * Math.exp(-d * d * 1.6);
    }
    return y;
  }

  /**
   * Trough whitewater: a tight boil where the lip lands that sprays shoreward (never back
   * into the tube floor), widening into a full bore once the roof has collapsed.
   */
  troughFoam(F, z) {
    const { h, c, landing, collapse, spill, breakPhase, lipZ, footZ } = F;
    let foam = 0;
    if (landing > 0.01) {
      const d = z - lipZ + h * 0.05 * (Math.sin(F.xw * 0.7 + F.t) + Math.sin(F.xw * 0.31 - F.t * 1.7));
      const out = 1.5 + h * (0.35 + 0.5 * landing + 0.9 * F.splash + 1.2 * collapse);
      const fall = d < 0 ? Math.exp(-Math.pow(d / (0.10 * h + 0.15), 2)) : Math.max(0, 1 - d / out);
      foam = landing * 0.92 * fall;
    }
    const bore = Math.max(collapse, spill * 0.9) * breakPhase;
    const reach = (6.0 + h * 2.8) * bore;
    if (reach > 0.5) {
      foam = Math.max(foam, Math.max(0, 1 - Math.max(0, z - footZ) / reach) * 0.86 * Math.min(1, bore * 1.25));
    }
    return foam;
  }

  /** Lowest-wall/trough surface at world (x, z): bisects u where z rises monotonically. */
  surfaceAt(x, zWorld, t, hydro) {
    const F = this.sliceFrame(x, t, hydro);
    let lo = 0.76;
    let hi = 0.90;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (this.evalFrame(F, mid)[0] < zWorld) lo = mid;
      else hi = mid;
    }
    return this.evalFrame(F, (lo + hi) / 2);
  }

  /** Non-uniform grid: dense through the barrel, stretching to the horizon at both ends. */
  buildGridLines() {
    const xs = new Float32Array(this.NX + 1);
    const nL = 26;
    const nR = 34;
    const nC = this.NX - nL - nR;
    const X0 = -62;
    const X1 = 14;
    const step = (X1 - X0) / nC;
    for (let i = 0; i <= nC; i++) xs[nL + i] = X0 + i * step;
    const grow = (n, span) => (i) => {
      const g = i / n;
      return step * n * g + (span - step * n) * g * g * g;
    };
    const gl = grow(nL, FAR_X);
    const gr = grow(nR, FAR_X);
    for (let i = 1; i <= nL; i++) xs[nL - i] = X0 - gl(i);
    for (let i = 1; i <= nR; i++) xs[nL + nC + i] = X1 + gr(i);
    // Mesh column nearest to x within the uniform middle section
    this.columnAt = (x) => nL + Math.max(0, Math.min(nC, Math.round((x - X0) / step)));
    this.frames = [];

    // Rows per profile band: [u0, u1, share]
    const bands = [[0, 0.34, 18], [0.34, 0.5, 18], [0.5, 0.62, 26], [0.62, 0.82, 44], [0.82, 1, 34]];
    const us = [0];
    for (const [a, b, n] of bands) for (let i = 1; i <= n; i++) us.push(a + ((b - a) * i) / n);
    this.gridX = xs;
    this.gridU = Float64Array.from(us);
    this.gridTrig = us.map(uTrig);
  }

  updateWave() {
    if (!this.geom) return;
    const hydro = this.computeHydrodynamics();
    const H = this.state.waveHeightFt;
    const t = this.simTime;

    const pos = this.geom.attributes.position.array;
    const foamArr = this.geom.attributes.aFoam.array;
    const thickArr = this.geom.attributes.aThick.array;
    const tubeArr = this.geom.attributes.aTube.array;
    const crashArr = this.geom.attributes.aCrash.array;
    const uv = this.geom.attributes.uv.array;
    const nU = this.NU + 1;
    const lipRow = 62; // grid row at u = 0.62 (lip tip): arc-length origin

    for (let ix = 0; ix <= this.NX; ix++) {
      const x = this.gridX[ix];
      const F = this.sliceFrame(x, t, hydro);
      this.frames[ix] = F; // reused by the spray
      const base = ix * nU;
      const crashing = Math.min(1, Math.max(F.collapse, F.splash * 1.4));
      const enclosed = F.c * smoothstep(0.05, 0.6, F.thrown) * (1 - F.collapse);
      const tipZ = F.lipZ + F.lineCurveZ + H * 0.1;
      let arc = 0;
      let arcAtLip = 0;
      let pz = 0;
      let py = 0;
      for (let iu = 0; iu < nU; iu++) {
        const [z, y, foam, thick] = this.evalFrame(F, this.gridU[iu], this.gridTrig[iu]);
        const k = base + iu;
        pos[k * 3] = x;
        pos[k * 3 + 1] = y;
        pos[k * 3 + 2] = z;
        foamArr[k] = foam;
        thickArr[k] = thick;
        crashArr[k] = crashing * smoothstep(0.35, 0.8, foam);
        tubeArr[k] = this.gridU[iu] >= 0.62 ? enclosed * (1 - smoothstep(tipZ - H * 0.15, tipZ + 0.1, z)) : 0;
        if (iu > 0) arc += Math.hypot(z - pz, y - py);
        if (iu === lipRow) arcAtLip = arc;
        uv[k * 2] = arc;
        uv[k * 2 + 1] = this.gridU[iu];
        pz = z;
        py = y;
      }
      // Surface distance (ft) from the lip tip, so foam and ripples follow the curl unstretched
      for (let iu = 0; iu < nU; iu++) uv[(base + iu) * 2] -= arcAtLip;
    }
    this.geom.attributes.position.needsUpdate = true;
    this.geom.attributes.aFoam.needsUpdate = true;
    this.geom.attributes.aThick.needsUpdate = true;
    this.geom.attributes.aTube.needsUpdate = true;
    this.geom.attributes.aCrash.needsUpdate = true;
    this.geom.attributes.uv.needsUpdate = true;
    this.geom.computeVertexNormals();

    this.waterMat.uniforms.uTime.value = t;
    this.waterMat.uniforms.uTravel.value = this.travel;
    this.waterMat.uniforms.uChop.value = hydro.effChop;
    this.updateSpray(hydro, H, t);
  }

  /**
   * Mist feathers off the pitching lip; where the lip lands, droplets and foam plumes are thrown
   * up on real ballistic arcs (g = 32.2 ft/s^2) and fall behind as the peel runs on.
   */
  updateSpray(hydro, H, t) {
    const pos = this.spGeo.attributes.position.array;
    const size = this.spGeo.attributes.aSize.array;
    const alpha = this.spGeo.attributes.aAlpha.array;
    this.spMat.uniforms.uPx.value =
      this.renderer.domElement.height * 0.5 * this.camera.projectionMatrix.elements[5];

    const speed = this.peelSpeed();
    const { formLen, tubeLen, collapseAt, collapseLen } = this.tubeStages(hydro);
    const impactAt = this.impactStation(hydro);
    const windZ = hydro.windNorm * 9;
    const crash = Math.max(hydro.plungeFac, hydro.spillFac * 0.4);
    const jet = 0.84 * Math.sqrt(2 * G_FT * H); // tallest bursts top out a little over one wave height

    for (let i = 0; i < this.SPRAY_COUNT; i++) {
      const { kind, phase, r } = this.spSeed[i];
      const life =
        kind === "mist" ? 0.7 + r[0] * 0.8 : ((2 * jet) / G_FT) * (kind === "drop" ? 0.65 + 0.5 * r[0] : 0.45 + 0.75 * r[0]);
      const cycle = t / life + phase;
      const n = Math.floor(cycle);
      const age = (cycle - n) * life;
      // Fresh launch each cycle without storing particle state
      const q = (k) => {
        const v = Math.sin((i + 1) * 12.9898 + n * 78.233 + k * 37.719) * 43758.5453;
        return v - Math.floor(v);
      };
      let a = 0;
      let x = 0;
      let y = -30;
      let z = 0;
      let sz = 0.1;
      const f = age / life;
      if (kind === "mist") {
        const s0 = 1 + q(1) * (formLen + tubeLen * 0.6);
        const F = this.frames[this.columnAt(-s0)];
        x = -s0 - speed * age * 0.5;
        z = F.lineCurveZ + lerp(F.openFoot * 0.28, F.lipZ, F.c) + windZ * age * 0.35 + q(2) * age;
        y = lerp(F.h * 0.72, F.lipY, F.c) + (0.5 + 2.4 * hydro.offshoreHold + q(3)) * age * 1.6 - 3.2 * age * age;
        a = 0.26 * F.c * (1 - f) * (0.4 + hydro.offshoreHold);
        sz = (0.10 + 0.02 * H) * (0.6 + f);
      } else {
        // Most launches come from the impact, the rest from the tumbling bore behind it
        const inBore = q(1) > 0.74;
        const s0 = inBore
          ? collapseAt + q(2) * (collapseLen + 1.2 * H)
          : impactAt + Math.pow(q(2), 1.5) * (collapseAt + collapseLen - impactAt);
        const F = this.frames[this.columnAt(-s0)];
        // Strength is set by the piece of lip that landed at launch time, then stays fixed in flight
        const strength = crash * (inBore ? 0.45 : 0.38 + 0.85 * this.burstAt(this.travel - speed * age - s0));
        // Many low bursts, few tall jets: the plume is dense at its foot and ragged on top
        const vy = jet * Math.sqrt(strength) * (kind === "drop" ? 0.45 + 0.85 * q(3) : 0.26 + 0.98 * Math.pow(q(3), 1.25));
        const vz = jet * (0.02 + 0.40 * q(4)) * (inBore ? 0.8 : 1) + windZ * 0.3;
        const drag = kind === "drop" ? 0 : 0.55;
        // The jet keeps much of the lip's own down-the-line momentum
        x = -s0 - speed * 0.45 * age + (q(5) - 0.5) * jet * 0.28 * age;
        z = F.lineCurveZ + F.lipZ * (inBore ? 0.6 + 0.4 * q(6) : 1) + F.h * 0.12 + vz * age * (1 - drag * f * 0.5);
        y = (inBore ? F.h * 0.55 : 0.1) + vy * age - 0.5 * G_FT * age * age * (1 - drag * 0.35);
        if (kind === "drop") {
          sz = (0.05 + 0.016 * H) * (0.6 + 0.9 * q(7));
          a = 0.85 * smoothstep(0, 0.06, f) * (1 - smoothstep(0.75, 1, f));
        } else {
          sz = H * (0.12 + 0.20 * q(7)) * (0.6 + 1.2 * f) + 0.15;
          a = 0.72 * smoothstep(0, 0.10, f) * (1 - smoothstep(0.4, 1, f));
        }
        a *= Math.min(1, strength * 1.6);
        if (y < 0) a = 0;
      }
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      size[i] = sz;
      alpha[i] = a;
    }
    for (const k of ["position", "aSize", "aAlpha"]) this.spGeo.attributes[k].needsUpdate = true;
  }

  /** How tall the surfer can rise along standDir before their head meets the roof. */
  headroom(base, standDir, eyeH, hydro, clearance) {
    const F = this.sliceFrame(base.x, this.simTime, hydro);
    const roof = [];
    for (let i = 0; i <= 40; i++) roof.push(this.evalFrame(F, 0.62 + (0.16 * i) / 40));
    const blocked = (e) => {
      const y = base.y + standDir.y * e;
      const z = base.z + standDir.z * e;
      return roof.some(([rz, ry]) => {
        const up = ry - y;
        return Math.abs(rz - z) < 1.2 && up < clearance && up > -3 && ry > base.y + 1.2;
      });
    };
    let lo = 1.7;
    let hi = eyeH;
    if (!blocked(hi) || F.c < 0.5) return hi;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (blocked(mid)) hi = mid;
      else lo = mid;
    }
    return lo;
  }

  /**
   * Keeps the eye a head's width clear of the wall, ceiling and lip at its own X station:
   * the surfer ducks and leans off the wall exactly as much as the tube demands.
   */
  clearEyeFromWave(eye, hydro, clearance) {
    const F = this.sliceFrame(eye.x, this.simTime, hydro);
    const pts = [];
    for (let i = 0; i <= 56; i++) pts.push(this.evalFrame(F, 0.5 + (0.36 * i) / 56));
    for (let pass = 0; pass < 6; pass++) {
      let best = Infinity;
      let bz = 0;
      let by = 0;
      for (const [z, y] of pts) {
        const d = Math.hypot(eye.z - z, eye.y - y);
        if (d < best) {
          best = d;
          bz = z;
          by = y;
        }
      }
      if (best >= clearance || best < 1e-4) break;
      const push = (clearance - best) / best;
      eye.z += (eye.z - bz) * push;
      eye.y += (eye.y - by) * push;
    }
  }

  /**
   * 1st Person: 5'7" surfer's eyes over the board's sweet spot, looking down the line out of the
   * barrel - wall on the left, roof overhead, lip falling on the right, board nose below.
   */
  updateFpvCamera() {
    if (!this.camera || !this.board || !this.boardState.pos) return;
    const THREE = this.THREE;
    const { pos, fwd, normal } = this.boardState;
    const crouch = this.state.stance === "crouched";
    const eyeH = crouch ? 2.95 : 4.65;
    const hydro = this.computeHydrodynamics();

    // Balance: body stacks between true vertical and the board's own deck normal
    const standDir = new THREE.Vector3(0, 1, 0).addScaledVector(normal, 0.6).normalize();
    const eye = pos.clone().addScaledVector(fwd, -1.7);
    eye.addScaledVector(standDir, this.headroom(eye, standDir, eyeH, hydro, 1.0));
    this.clearEyeFromWave(eye, hydro, 1.15);
    // Knees absorb quick changes in headroom; snap when paused so edits show immediately
    const offset = eye.sub(pos);
    const bs = this.boardState;
    if (this.playing && bs.eyeOffset) bs.eyeOffset.lerp(offset, 1 - Math.exp(-this.frameDt * 7));
    else bs.eyeOffset = offset.clone();
    eye.copy(pos).add(bs.eyeOffset);
    this.camera.position.copy(eye);

    // Riding the open face there is no roof to frame, so glance slightly toward the wave wall
    const glance = this.boardState.lead > 4 ? 0 : -0.14 * (1 - Math.max(0, this.boardState.lead) / 4);
    const yaw = Math.atan2(fwd.z, fwd.x) + glance + this.fpvYaw;
    // Overhead tubes: lift the gaze so the roof arches through the top of the frame
    const pitch = (crouch ? -0.13 : -0.31) + 0.055 * smoothstep(6, 10, this.state.waveHeightFt) + this.fpvPitch;
    this.camera.lookAt(
      eye.x + Math.cos(yaw) * Math.cos(pitch) * 16,
      eye.y + Math.sin(pitch) * 16,
      eye.z + Math.sin(yaw) * Math.cos(pitch) * 16
    );
  }

  setPlaying(isPlaying) {
    this.playing = Boolean(isPlaying);
    if (this.playing) this.lastTime = performance.now();
  }

  resetCamera() {
    this.applyViewMode(this.state.viewMode);
  }

  updatePocketCamera() {
    if (!this.camera || !this.controls) return;
    const H = this.state.waveHeightFt;
    const eyeY = Math.max(1.8, Math.min(4.8, 1.3 + H * 0.28)) + (this.playing ? Math.sin(this.simTime * 1.6) * 0.12 : 0);
    // Always ahead of the rider, so the board and the crash chasing it are both in frame
    const camX = Math.max(-1.5, 10 - this.boardState.lead);
    this.camera.position.set(camX, eyeY, Math.max(4.8, H * 0.68 + 1.8));
    this.controls.target.set(camX - 22.5, H * 0.48, -0.3);
  }

  applyViewMode(mode) {
    this.state.viewMode = mode;
    if (!this.ready) return;

    const H = this.state.waveHeightFt;
    if (this.board) this.board.visible = true;

    const targetFov = mode === "fpv" ? 60 : 46;
    if (this.camera.fov !== targetFov) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    if (this.surfer) this.surfer.visible = mode !== "fpv";
    if (mode === "fpv") {
      this.controls.enabled = false;
      this.fpvYaw = 0;
      this.fpvPitch = 0;
      this.boardState.eyeOffset = null; // cut straight to the right eye height on entry
      this.stepBoardPhysics(0.016);
      this.updateFpvCamera();
      return;
    }

    this.controls.enabled = true;
    this.stepBoardPhysics(0); // seats the surfer when leaving 1st Person while paused
    if (mode === "pocket") {
      // Exact wave-sim.html hollow barrel pocket view looking straight into the curling lip & crash
      this.updatePocketCamera();
    } else if (mode === "side") {
      // Exact wave-sim.html barrel side profile showing the open tube peeling into the crashing far side
      const dist = Math.max(20, 14 + H * 1.45);
      this.camera.position.set(dist * 0.96, Math.max(3.6, H * 0.52 + 1.2), Math.max(10, H * 0.88 + 4));
      this.controls.target.set(-14, H * 0.40, 2.2);
    } else {
      const dist = Math.max(24, 16 + H * 1.6);
      // Far enough round toward the open face to see the surfer under the lip
      this.camera.position.set(dist * 0.78, Math.max(6, H * 0.62 + 3), dist * 0.66);
      this.controls.target.set(-10, H * 0.36, 1.5);
    }
    this.controls.update();
  }

  updateState(partial) {
    const prevMode = this.state.viewMode;
    const prevH = this.state.waveHeightFt;
    Object.assign(this.state, partial);
    if (!this.ready) return;

    this.applyWeatherMood();
    this.stepBoardPhysics(0.016);

    if (prevMode !== this.state.viewMode) {
      this.applyViewMode(this.state.viewMode);
    } else if (this.state.viewMode === "fpv") {
      this.updateFpvCamera(); // any knob or stance change can move the eye, even while paused
    } else if (prevH !== this.state.waveHeightFt && this.state.viewMode !== "orbit") {
      this.applyViewMode(this.state.viewMode);
    }
    this.updateWave();
  }

  resize() {
    if (!this.ready || !this.renderer || !this.camera) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  start() {
    if (this.rafId) return;
    this.resize();
    this.lastTime = performance.now();
    const loop = (now) => {
      this.rafId = requestAnimationFrame(loop);
      if (!this.ready) return;
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      if (this.playing) {
        this.advance(dt);
        this.updateWave();
        this.stepBoardPhysics(dt);
        if (this.state.viewMode === "fpv") {
          this.updateFpvCamera();
        } else if (this.state.viewMode === "pocket") {
          this.updatePocketCamera();
        }
      }
      if (this.state.viewMode !== "fpv") {
        this.controls.update();
      }
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  destroy() {
    this.stop();
    window.removeEventListener("resize", this.onResize);
    if (this.controls) this.controls.dispose();
    if (this.renderer) this.renderer.dispose();
  }
}
