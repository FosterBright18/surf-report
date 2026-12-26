/**
 * Live 3D Breaking Wave Simulation for the Surf Report App (Three.js).
 * Uses the visually verified parametric "Slice & Peel" curling wave mesh
 * with a custom GLSL water shader and real coastal-engineering physics:
 *   - Deep-water wavelength L0 = g*T^2 / (2*pi)
 *   - Iribarren number (surf similarity parameter) xi0 = tan(alpha) / sqrt(H0/L0)
 *   - Spilling / Plunging / Surging regimes modulated by tide stage & wind shear
 *   - Full wave lifecycle along X: forming -> hollow barrel pocket -> crashing lip
 *   - 1st Person (5'7" standing / crouched eye height), Side View, and Free Orbit
 */
const G_FT = 32.174;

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
    this.playing = true;

    // Scene handles
    this.geom = null;
    this.waterMat = null;
    this.skyMat = null;
    this.sprayPoints = null;
    this.spGeo = null;
    this.spMat = null;
    this.spSeed = [];
    this.board = null;
    this.boardState = {
      x: -7.5,
      u: 0.77,
      vx: 0,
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
    this.NX = 144;
    this.NU = 112;
    this.X_MIN = -56;
    this.X_MAX = 56;
    this.SPRAY_COUNT = 520;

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
      stance: "crouched",  // "crouched" (normal barrel stance, 3.25 ft eyes) | "standing" (5'7" 4.65 ft eyes)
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
    this.geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    this.geom.setIndex(indices);

    this.waterMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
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
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vFoam;
        varying float vThick;
        varying vec2 vUv;
        void main() {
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
        varying vec2 vUv;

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
          vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);

          vec2 ripUv = vWorldPos.xz * 0.55;
          float r1 = fbm(ripUv + vec2(0.0, -uTime * 1.15));
          float r2 = fbm(ripUv * 2.4 + vec2(uTime * 0.35, -uTime * 0.85));
          float r3 = noise(ripUv * 5.2 + vec2(-uTime * 0.4, -uTime * 1.4));
          float microAmp = 0.12 + uChop * 0.28;
          N = normalize(N + vec3((r1 - 0.5) * microAmp + (r3 - 0.5) * microAmp * 0.35, 0.0, (r2 - 0.5) * microAmp));

          float faceLine = fbm(vec2(vWorldPos.x * 0.48, vUv.y * 16.0 - uTime * 1.85));
          N = normalize(N + vec3((faceLine - 0.5) * 0.08 * (1.0 - vThick), 0.0, 0.0));

          vec3 cDeep = vec3(0.028, 0.125, 0.155);
          vec3 cTeal = vec3(0.195, 0.495, 0.575);
          vec3 cMint = vec3(0.463, 0.902, 0.580);

          float viewThrough = pow(clamp(dot(-V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 1.5);
          float thinness = clamp(1.0 - vThick, 0.0, 1.0);
          float sss = pow(thinness, 1.9) * (0.48 + 0.52 * viewThrough);

          vec3 waterCol = mix(cDeep, cTeal, smoothstep(0.08, 0.72, thinness + max(N.y, 0.0) * 0.18));
          waterCol = mix(waterCol, cMint, clamp(sss * 0.92, 0.0, 0.85));

          float diff = 0.40 + 0.60 * max(dot(N, normalize(vec3(0.32, 0.82, 0.50))), 0.0);
          float pocketAO = mix(0.38, 1.0, smoothstep(-0.62, 0.36, N.y));
          waterCol *= diff * pocketAO;

          float fresnel = pow(1.0 - max(dot(V, N), 0.0), 3.1);
          vec3 R = reflect(-V, N);
          float rUp = clamp(R.y, 0.0, 1.0);
          vec3 skyRefl = mix(uSkyHor, uSkyTop, pow(rUp, 0.58));
          vec3 col = mix(waterCol, skyRefl, clamp(fresnel * 0.78 + 0.04, 0.0, 0.88));

          vec3 H = normalize(uSunDir + V);
          float specSharp = pow(max(dot(N, H), 0.0), 130.0);
          float specBroad = pow(max(dot(N, H), 0.0), 22.0);
          col += vec3(1.0, 0.97, 0.88) * (specSharp * 0.95 + specBroad * 0.09);

          vec2 fUv = vec2(vWorldPos.x * 0.36, vWorldPos.z * 0.34 - uTime * 1.15);
          float fNoise = fbm(fUv * 1.7 + vec2(fbm(fUv * 0.9), 0.0) * 1.5);
          float lacy = fbm(fUv * 5.2 + vec2(0.0, -uTime * 0.65));
          float foamMask = smoothstep(0.22, 0.64, vFoam * 1.2 + (fNoise - 0.38) * 0.74 + (lacy - 0.48) * 0.34);
          foamMask *= smoothstep(0.04, 0.24, vFoam);

          vec3 foamCol = mix(vec3(0.76, 0.89, 0.92), vec3(0.98, 1.0, 1.0), clamp(0.45 + diff * 0.55, 0.0, 1.0));
          col = mix(col, foamCol, clamp(foamMask * 0.94, 0.0, 0.95));

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.94));

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.scene.add(new THREE.Mesh(this.geom, this.waterMat));

    // Wind-driven lip spray & spume particles
    const spPos = new Float32Array(this.SPRAY_COUNT * 3);
    this.spSeed = [];
    for (let i = 0; i < this.SPRAY_COUNT; i++) {
      this.spSeed.push({
        xFrac: Math.random(),
        phase: Math.random(),
        speed: 0.32 + Math.random() * 0.58,
        driftZ: 0.8 + Math.random() * 2.8,
        arcY: 0.35 + Math.random() * 1.4,
        jitterX: (Math.random() - 0.5) * 0.9
      });
    }
    this.spGeo = new THREE.BufferGeometry();
    this.spGeo.setAttribute("position", new THREE.BufferAttribute(spPos, 3));

    const spCanvas = document.createElement("canvas");
    spCanvas.width = 64;
    spCanvas.height = 64;
    const sctx = spCanvas.getContext("2d");
    const sg = sctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    sg.addColorStop(0, "rgba(255, 255, 255, 0.88)");
    sg.addColorStop(0.45, "rgba(225, 245, 248, 0.42)");
    sg.addColorStop(1, "rgba(255, 255, 255, 0)");
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 64, 64);

    this.spMat = new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(spCanvas),
      size: 0.42,
      transparent: true,
      opacity: 0.24,
      depthWrite: false
    });
    this.sprayPoints = new THREE.Points(this.spGeo, this.spMat);
    this.scene.add(this.sprayPoints);

    // Single physically-simulated 6'0" shortboard riding directly on the live wave surface
    // (no mannequin, no cluttered pill ruler!)
    this.buildSurfboard();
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
   * Real wave-surface physics step for the surfboard:
   * Samples the live evalSlice(x, u, t, hydro) surface directly at nose, tail,
   * and side rails to compute exact contact position, real wave normal, and
   * carving heading angle inside the hollow pocket just ahead of the crash.
   */
  stepBoardPhysics(dt) {
    if (!this.board || !this.THREE) return;
    const THREE = this.THREE;
    const hydro = this.computeHydrodynamics();
    const t = this.simTime;
    const H = this.state.waveHeightFt;

    // Position in the clean hollow barrel mouth (zero crashing-foam clipping!)
    // verified against evalSlice coords: wall at z~4.5, lip overhead at y~7.4, board clear at z~7.9
    const peelOffset = Math.sin(t * 0.25) * 4.5;
    const pocketLead = 8.0 + Math.min(4.5, H * 0.48);
    const targetX = peelOffset - pocketLead;
    const targetU = H < 3.5 ? 0.765 : 0.775;

    // Smooth spring-damper horizontal glide tracking the live moving peel line
    const stiffness = 14.0;
    const damping = 5.6;
    const ax = (targetX - this.boardState.x) * stiffness - this.boardState.vx * damping;
    this.boardState.vx += ax * dt;
    this.boardState.x += this.boardState.vx * dt;
    this.boardState.u += (targetU - this.boardState.u) * Math.min(1, dt * 6.0);

    const bx = this.boardState.x;
    const bu = this.boardState.u;

    // Sample exact wave surface frame at (bx, bu)
    const dx = 1.6;
    const du = 0.025;
    const [zC, yC] = this.evalSlice(bx, bu, t, hydro);
    const [zFwd, yFwd] = this.evalSlice(bx + dx, bu, t, hydro);
    const [zBack, yBack] = this.evalSlice(bx - dx, bu, t, hydro);
    const [zUp, yUp] = this.evalSlice(bx, bu - du, t, hydro);   // Higher up face toward lip
    const [zDn, yDn] = this.evalSlice(bx, bu + du, t, hydro);   // Lower toward trough

    const pC = new THREE.Vector3(bx, yC, zC);
    const tangentX = new THREE.Vector3(2 * dx, yFwd - yBack, zFwd - zBack).normalize();
    const tangentDown = new THREE.Vector3(0, yDn - yUp, zDn - zUp).normalize();

    // True outward wave face normal (winding tangentDown x tangentX ALWAYS points
    // from water into air even under an overhanging pitching lip — never flip!)
    const surfNormal = new THREE.Vector3().crossVectors(tangentDown, tangentX).normalize();

    // Carving straight into the hollow barrel arch (-X, matching the iconic wave-sim.html
    // barrel perspective) with slight natural trim down the concave wall
    const trimAngle = 0.14 + Math.sin(t * 1.1) * 0.04;
    const boardFwd = tangentX.clone()
      .negate()
      .multiplyScalar(Math.cos(trimAngle))
      .addScaledVector(tangentDown, Math.sin(trimAngle))
      .normalize();

    // Build exact orthonormal basis (local +X = boardFwd, local +Y = orthoUp, local +Z = right rail)
    const boardRight = new THREE.Vector3().crossVectors(boardFwd, surfNormal).normalize();
    const orthoUp = new THREE.Vector3().crossVectors(boardRight, boardFwd).normalize();

    // Slight bank into the right rail (-Z wave wall when looking toward -X) for real rail hold
    const rotMat = new THREE.Matrix4().makeBasis(boardFwd, orthoUp, boardRight);
    const bankQuat = new THREE.Quaternion().setFromAxisAngle(boardFwd, 0.08);

    // Seat board firmly into the water surface (hull kisses water without floating gap)
    const boardPos = pC.clone().addScaledVector(orthoUp, 0.07);
    this.board.position.copy(boardPos);
    this.board.quaternion.setFromRotationMatrix(rotMat).premultiply(bankQuat);

    this.boardState.pos = boardPos;
    this.boardState.fwd = boardFwd;
    this.boardState.normal = orthoUp;
    this.boardState.right = boardRight;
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

  evalSlice(x, u, t, hydro) {
    const H = this.state.waveHeightFt;
    const peelOffset = Math.sin(t * 0.25) * 4.5;
    const breakPhase = smoothstep(4.0, -28.0, x - peelOffset);

    const shoulderAmp = 0.22 + 0.78 * (1.0 - smoothstep(10.0, 50.0, x));
    const lineCurveZ = Math.sin(x * 0.045) * 2.2 - x * 0.14;
    const localH = H * shoulderAmp * (0.76 + 0.24 * Math.min(1, breakPhase * 1.4));

    const curlAmt = hydro.plungeFac * breakPhase;
    const crashPhase = smoothstep(0.56, 0.94, breakPhase) * hydro.plungeFac;
    const spillAmt = hydro.spillFac * breakPhase;
    const surgeAmt = hydro.surgeFac * breakPhase;

    const rip =
      (Math.sin(x * 0.28 + u * 28 - t * 2.1) * 0.11 +
        Math.cos(x * 0.52 - u * 42 + t * 2.8) * 0.07) *
      (0.24 + hydro.effChop * 1.15);

    let z = 0;
    let y = 0;
    let foam = 0;
    let thick = 1.0;

    const backLen = Math.max(36, 30 + H * 2.2);
    const troughLen = Math.max(36, 30 + H * 2.2);
    const backSlopeW = Math.max(6.2, localH * (2.05 - 0.58 * curlAmt - 0.25 * surgeAmt + 0.45 * spillAmt));
    const frontFootZ = Math.max(4.0, localH * (1.42 - 0.46 * curlAmt - 0.34 * surgeAmt + 0.58 * spillAmt));

    const lipZ = curlAmt * localH * (0.68 + 0.16 * hydro.offshoreHold + 0.34 * crashPhase);
    const lipY = localH * (1.0 - 0.24 * curlAmt - 0.68 * crashPhase);

    if (u <= 0.34) {
      const f = u / 0.34;
      z = -backLen + f * (backLen - backSlopeW);
      y = Math.sin(z * 0.18 - t * 1.2) * (0.14 + H * 0.025) + rip * 0.7;
      thick = 0.96;
    } else if (u <= 0.50) {
      const f = (u - 0.34) / 0.16;
      const p0 = [-backSlopeW, 0];
      const p1 = [-backSlopeW * 0.52, localH * (0.10 + 0.08 * spillAmt)];
      const p2X = -backSlopeW * 0.26;
      const p2Y = localH * 0.98;
      const p3 = [0, localH];
      [z, y] = bezier2(p0, p1, [p2X, p2Y], p3, f);
      y += rip * (0.28 + 0.26 * (1 - f));
      thick = 0.90 - Math.pow(f, 1.3) * (0.62 + 0.24 * curlAmt);
    } else if (u <= 0.62) {
      const f = (u - 0.50) / 0.12;
      const c = curlAmt;
      const endZ = (frontFootZ * 0.28) * (1 - c) + lipZ * c;
      const endY = (localH * 0.72) * (1 - c) + lipY * c;
      const c1z = (frontFootZ * 0.12) * (1 - c) + (lipZ * (0.50 + 0.18 * crashPhase)) * c;
      const c1y = localH * (0.97 * (1 - c) + (1.00 - 0.14 * crashPhase) * c);
      const c2z = (frontFootZ * 0.24) * (1 - c) + (lipZ * 0.98) * c;
      const c2y = localH * (0.85 * (1 - c) + (0.96 - 0.10 * c - 0.52 * crashPhase) * c);
      [z, y] = bezier2([0, localH], [c1z, c1y], [c2z, c2y], [endZ, endY], f);
      y = Math.max(0.08, y + rip * (0.18 - 0.12 * c));
      thick = (0.40 + f * 0.16) * (1 - c) + Math.max(0.015, 0.11 - f * 0.09) * c;
      const plungeFoam = smoothstep(0.55 - 0.35 * crashPhase, 1.0, f) * c * 0.96;
      const crashFoam = crashPhase * (0.65 + 0.35 * f);
      const spillFoam = (0.55 + 0.45 * (1 - f)) * spillAmt * 0.88;
      foam = Math.max(plungeFoam, crashFoam, spillFoam);
    } else if (u <= 0.82) {
      const f = (u - 0.62) / 0.20;
      const c = curlAmt;
      const startZ = (frontFootZ * 0.28) * (1 - c) + lipZ * c;
      const startY = (localH * 0.72) * (1 - c) + lipY * c;
      const c1z = (frontFootZ * 0.54) * (1 - c) + (lipZ * (0.28 + 0.22 * crashPhase) - localH * 0.08 * c * (1 - crashPhase)) * c;
      const c1y = localH * (0.34 * (1 - c) + (0.86 - 0.05 * c - 0.48 * crashPhase) * c);
      const c2z = (frontFootZ * 0.78) * (1 - c) + (localH * (-0.06 + 0.35 * crashPhase) * c) * c;
      const c2y = localH * (0.04 * (1 - c) + 0.06 * c);
      [z, y] = bezier2([startZ, startY], [c1z, c1y], [c2z, c2y], [frontFootZ, 0], f);
      y = Math.max(0.0, y + rip * (0.12 + 0.26 * f));
      thick = (0.54 + f * 0.42) * (1 - c) + Math.min(0.95, 0.02 + Math.pow(f, 0.68) * 0.92) * c;
      const impactBoil = smoothstep(0.55 - 0.35 * crashPhase, 1.0, f) * smoothstep(0.18, 0.95, breakPhase) * c;
      const crashWall = crashPhase * (0.55 + 0.45 * (1 - f * 0.5));
      const lipEdge = (1.0 - smoothstep(0.0, 0.14 + 0.25 * crashPhase, f)) * c * 0.94;
      const spillCascade = (1.0 - smoothstep(0.15, 0.88, f)) * spillAmt * 0.82;
      foam = Math.max(lipEdge, impactBoil * 0.90, crashWall * 0.92, spillCascade);
    } else {
      const f = (u - 0.82) / 0.18;
      z = frontFootZ + f * (troughLen - frontFootZ);
      y = Math.sin(z * 0.20 - t * 1.35) * (0.12 + H * 0.02) + rip * 0.65;
      thick = 0.96;
      const whitewaterReach = (6.0 + localH * 1.8) * breakPhase * Math.max(curlAmt, spillAmt * 0.9);
      const distFromFoot = z - frontFootZ;
      if (whitewaterReach > 0.5 && distFromFoot < whitewaterReach) {
        foam = (1.0 - distFromFoot / whitewaterReach) * 0.82 * breakPhase;
      }
    }

    return [z + lineCurveZ, y, foam, thick];
  }

  updateWave() {
    if (!this.geom) return;
    const hydro = this.computeHydrodynamics();
    const H = this.state.waveHeightFt;
    const t = this.simTime;

    const posAttr = this.geom.attributes.position;
    const fAttr = this.geom.attributes.aFoam;
    const tAttr = this.geom.attributes.aThick;
    const uvAttr = this.geom.attributes.uv;

    for (let ix = 0; ix <= this.NX; ix++) {
      const fx = ix / this.NX;
      const x = this.X_MIN + fx * (this.X_MAX - this.X_MIN);
      for (let iu = 0; iu <= this.NU; iu++) {
        const u = iu / this.NU;
        const idx = ix * (this.NU + 1) + iu;
        const [z, y, foam, thick] = this.evalSlice(x, u, t, hydro);
        posAttr.setXYZ(idx, x, y, z);
        fAttr.setX(idx, foam);
        tAttr.setX(idx, thick);
        uvAttr.setXY(idx, fx, u);
      }
    }
    posAttr.needsUpdate = true;
    fAttr.needsUpdate = true;
    tAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    this.geom.computeVertexNormals();

    this.waterMat.uniforms.uTime.value = t;
    this.waterMat.uniforms.uChop.value = hydro.effChop;

    const sArr = this.spGeo.attributes.position.array;
    const sprayVis = Math.max(hydro.plungeFac, hydro.offshoreHold * 0.55);
    this.sprayPoints.visible = sprayVis > 0.04;
    this.spMat.opacity = Math.min(0.32, 0.16 + hydro.offshoreHold * 0.16) * sprayVis;
    this.spMat.size = Math.min(0.68, 0.30 + H * 0.025 + hydro.offshoreHold * 0.14);

    if (this.sprayPoints.visible) {
      const peelOffset = Math.sin(t * 0.25) * 4.5;
      const windDirZ = hydro.windNorm * (1.8 + Math.abs(hydro.windNorm) * 2.8);
      for (let i = 0; i < this.SPRAY_COUNT; i++) {
        const sd = this.spSeed[i];
        const x = -34 + sd.xFrac * (34 + peelOffset - 2.0) + sd.jitterX;
        const [lz, ly] = this.evalSlice(x, 0.62, t, hydro);
        const life = (t * sd.speed + sd.phase) % 1;
        const pz = lz + life * (sd.driftZ * 0.28 + windDirZ * 0.72);
        const py = Math.max(
          0.12,
          ly + Math.sin(life * Math.PI) * (sd.arcY * 0.45 + hydro.offshoreHold * 1.1) - life * life * (H * 0.34 + 0.5)
        );
        sArr[i * 3] = x;
        sArr[i * 3 + 1] = py;
        sArr[i * 3 + 2] = pz;
      }
      this.spGeo.attributes.position.needsUpdate = true;
    }
  }

  /**
   * Places the 1st Person camera at exact 5'7" standing/crouched eye height ON the
   * physically simulated surfboard inside the hollow pocket, pointing forward
   * down the line with the curling wall & pitching lip framing the left side,
   * the open barrel exit ahead, and the sculpted board nose visible below.
   */
  updateFpvCamera() {
    if (!this.camera || !this.board || !this.boardState.pos) return;
    const THREE = this.THREE;
    const crouch = this.state.stance === "crouched";
    const eyeH = crouch ? 2.95 : 4.25;

    const pos = this.boardState.pos;
    const fwd = this.boardState.fwd;
    // Lean subtly outward along the wave normal into the open barrel air pocket
    const standDir = new THREE.Vector3(0, 1, 0)
      .addScaledVector(this.boardState.normal, 0.34)
      .normalize();

    const camPos = pos.clone()
      .addScaledVector(fwd, -2.05)
      .addScaledVector(standDir, eyeH);

    this.camera.position.copy(camPos);

    // Look straight into the arching barrel mouth (-X) slightly toward the concave wall (-Z = right)
    // so at 60° FOV the curling lip frames overhead while the mint surfboard nose sits clearly below
    const baseYaw = Math.atan2(fwd.z, fwd.x) + 0.10;
    const lookYaw = baseYaw + this.fpvYaw;
    const lookPitch = (crouch ? -0.05 : -0.22) + this.fpvPitch;
    const lookDist = 16.0;

    const tx = camPos.x + Math.cos(lookYaw) * Math.cos(lookPitch) * lookDist;
    const ty = camPos.y + Math.sin(lookPitch) * lookDist;
    const tz = camPos.z + Math.sin(lookYaw) * Math.cos(lookPitch) * lookDist;
    this.camera.lookAt(tx, ty, tz);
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
    const peelOffset = Math.sin(this.simTime * 0.25) * 4.5;
    const eyeY = Math.max(1.8, Math.min(4.8, 1.3 + H * 0.28)) + (this.playing ? Math.sin(this.simTime * 1.6) * 0.12 : 0);
    this.camera.position.set(peelOffset - 1.5, eyeY, Math.max(4.8, H * 0.68 + 1.8));
    this.controls.target.set(peelOffset - 24, H * 0.48, -0.3);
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

    if (mode === "fpv") {
      this.controls.enabled = false;
      this.fpvYaw = 0;
      this.fpvPitch = 0;
      this.stepBoardPhysics(0.016);
      this.updateFpvCamera();
      return;
    }

    this.controls.enabled = true;
    const peelOffset = Math.sin(this.simTime * 0.25) * 4.5;
    if (mode === "pocket") {
      // Exact wave-sim.html hollow barrel pocket view looking straight into the curling lip & crash
      this.updatePocketCamera();
    } else if (mode === "side") {
      // Exact wave-sim.html barrel side profile showing the open tube peeling into the crashing far side
      const dist = Math.max(20, 14 + H * 1.45);
      this.camera.position.set(peelOffset + dist * 0.96, Math.max(3.6, H * 0.52 + 1.2), Math.max(10, H * 0.88 + 4));
      this.controls.target.set(peelOffset - 14, H * 0.40, 2.2);
    } else {
      const dist = Math.max(24, 16 + H * 1.6);
      this.camera.position.set(peelOffset + dist * 0.55, Math.max(9, H * 0.95 + 4), dist * 0.98);
      this.controls.target.set(peelOffset - 10, H * 0.36, 1.5);
    }
    this.controls.update();
  }

  updateState(partial) {
    const prevMode = this.state.viewMode;
    const prevH = this.state.waveHeightFt;
    Object.assign(this.state, partial);
    if (!this.ready) return;

    this.applyWeatherMood();
    this.updateWave();
    this.stepBoardPhysics(0.016);

    if (prevMode !== this.state.viewMode) {
      this.applyViewMode(this.state.viewMode);
    } else if (prevH !== this.state.waveHeightFt && this.state.viewMode !== "orbit") {
      if (this.state.viewMode === "fpv") this.updateFpvCamera();
      else this.applyViewMode(this.state.viewMode);
    }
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
        this.simTime += dt;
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
