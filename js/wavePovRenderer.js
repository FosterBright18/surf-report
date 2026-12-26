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

    // Scene handles
    this.geom = null;
    this.waterMat = null;
    this.skyMat = null;
    this.sprayPoints = null;
    this.spGeo = null;
    this.spMat = null;
    this.spSeed = [];
    this.fpvBoard = null;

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
      stance: "standing",  // "standing" (5.25 ft eyes) | "crouched" (4.45 ft eyes)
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

    // Sculpted 3D shortboard nose for 1st Person mode
    this.fpvBoard = new THREE.Group();
    const bShape = new THREE.Shape();
    bShape.moveTo(3.15, 0);
    bShape.bezierCurveTo(2.4, 0.58, 0.9, 0.88, -0.4, 0.82);
    bShape.bezierCurveTo(-1.6, 0.75, -2.5, 0.52, -2.85, 0.22);
    bShape.lineTo(-2.95, 0);
    bShape.lineTo(-2.85, -0.22);
    bShape.bezierCurveTo(-2.5, -0.52, -1.6, -0.75, -0.4, -0.82);
    bShape.bezierCurveTo(0.9, -0.88, 2.4, -0.58, 3.15, 0);
    const bGeo = new THREE.ExtrudeGeometry(bShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.04,
      bevelSegments: 3,
      curveSegments: 20
    });
    bGeo.rotateX(-Math.PI / 2);
    const bPos = bGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      const bx = bPos.getX(i);
      const rocker = bx > 0.6 ? Math.pow((bx - 0.6) / 2.55, 2) * 0.44 : 0;
      bPos.setY(i, bPos.getY(i) + rocker);
    }
    bGeo.computeVertexNormals();
    this.fpvBoard.add(
      new THREE.Mesh(bGeo, new THREE.MeshStandardMaterial({ color: 0xf4fbfc, roughness: 0.26, metalness: 0.05 }))
    );
    const noseStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.04, 1.04),
      new THREE.MeshStandardMaterial({ color: 0x76e694, roughness: 0.35 })
    );
    noseStripe.position.set(1.62, 0.22, 0);
    noseStripe.rotation.z = 0.095;
    this.fpvBoard.add(noseStripe);
    const bStringer = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.03, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x3b8ea0, roughness: 0.4 })
    );
    bStringer.position.set(0.05, 0.21, 0);
    this.fpvBoard.add(bStringer);
    this.scene.add(new THREE.HemisphereLight(0xcbe8f0, 0x16424f, 1.35));
    const bLight = new THREE.DirectionalLight(0xfff6e0, 1.15);
    bLight.position.set(-8, 16, 12);
    this.scene.add(bLight);
    this.fpvBoard.visible = false;
    this.scene.add(this.fpvBoard);

    // Drag-to-look listeners for 1st Person view
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => {
      if (this.state.viewMode !== "fpv") return;
      this.fpvDragging = true;
      this.lastPtr = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.fpvDragging || this.state.viewMode !== "fpv") return;
      this.fpvYaw = Math.max(-1.6, Math.min(1.6, this.fpvYaw - (e.clientX - this.lastPtr.x) * 0.0045));
      this.fpvPitch = Math.max(-0.45, Math.min(0.65, this.fpvPitch - (e.clientY - this.lastPtr.y) * 0.0045));
      this.lastPtr = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("pointerup", () => {
      this.fpvDragging = false;
    });

    this.applyWeatherMood();
    this.updateWave();
    this.applyViewMode(this.state.viewMode);
  }

  applyWeatherMood() {
    if (!this.skyMat || !this.waterMat || !this.scene) return;
    const wc = this.state.weatherCode;
    const overcast = wc >= 3 && wc <= 49;
    const stormy = wc >= 50;

    if (stormy) {
      this.skyMat.uniforms.uTop.value.set("#284354");
      this.skyMat.uniforms.uHor.value.set("#77909c");
      this.scene.fog.color.set("#77909c");
      this.waterMat.uniforms.uFogColor.value.set("#77909c");
    } else if (overcast) {
      this.skyMat.uniforms.uTop.value.set("#446b80");
      this.skyMat.uniforms.uHor.value.set("#a2bcc7");
      this.scene.fog.color.set("#a2bcc7");
      this.waterMat.uniforms.uFogColor.value.set("#a2bcc7");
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

  updateFpvCamera() {
    if (!this.camera || !this.fpvBoard) return;
    const H = this.state.waveHeightFt;
    const t = this.simTime;
    const peelOffset = Math.sin(t * 0.25) * 4.5;
    const eyeH = this.state.stance === "crouched" ? 4.45 : 5.25;
    const bob = Math.sin(t * 1.75) * 0.12;
    const sway = Math.sin(t * 1.05) * 0.10;

    const baseZ = Math.max(5.8, H * 0.72 + 2.2);
    const bx = peelOffset + 2.8;
    const by = 0.22 + bob;
    const bz = baseZ + sway;

    this.camera.position.set(bx, by + eyeH, bz);

    const lookAngle = Math.PI + 0.18 + this.fpvYaw;
    const pitch = -0.18 + this.fpvPitch;
    const dist = 16;
    const tx = this.camera.position.x + Math.cos(lookAngle) * Math.cos(pitch) * dist;
    const ty = this.camera.position.y + Math.sin(pitch) * dist;
    const tz = this.camera.position.z + Math.sin(lookAngle) * Math.cos(pitch) * dist;
    this.camera.lookAt(tx, ty, tz);

    this.fpvBoard.visible = true;
    const fwdX = Math.cos(lookAngle);
    const fwdZ = Math.sin(lookAngle);
    const boardDist = this.state.stance === "crouched" ? 2.6 : 3.2;
    this.fpvBoard.position.set(bx + fwdX * boardDist, by + 0.18, bz + fwdZ * boardDist);
    this.fpvBoard.rotation.set(0.04 + Math.sin(t * 1.5) * 0.02, -lookAngle + 0.08, 0.06 + Math.cos(t * 1.3) * 0.02);
  }

  applyViewMode(mode) {
    this.state.viewMode = mode;
    if (!this.ready) return;

    const H = this.state.waveHeightFt;
    this.fpvBoard.visible = mode === "fpv";

    if (mode === "fpv") {
      this.controls.enabled = false;
      this.fpvYaw = 0;
      this.fpvPitch = 0;
      this.updateFpvCamera();
      return;
    }

    this.controls.enabled = true;
    if (mode === "side") {
      const dist = Math.max(20, 14 + H * 1.45);
      this.camera.position.set(dist * 0.96, Math.max(3.6, H * 0.52 + 1.2), Math.max(10, H * 0.88 + 4));
      this.controls.target.set(-14, H * 0.40, 2.2);
    } else {
      const dist = Math.max(24, 16 + H * 1.6);
      this.camera.position.set(dist * 0.55, Math.max(9, H * 0.95 + 4), dist * 0.98);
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
    this.updateWave();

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
      this.simTime += dt;
      this.updateWave();
      if (this.state.viewMode === "fpv") {
        this.updateFpvCamera();
      } else {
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
