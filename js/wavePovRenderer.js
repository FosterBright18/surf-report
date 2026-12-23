/**
 * Interactive 3D WebGL Wave & 5'7" Surfer Scale Visualizer (Three.js).
 *
 * World scale: 1 Three.js unit === 1 foot (exact).
 * Surfer height standing tall: 5.583 units (5'7" / 1.70 m).
 *
 * Camera modes:
 *   - "side"  : Clean side cross-section view with live foot/meter ruler
 *               comparing the 5'7" surfer directly against the curling wave face.
 *   - "pov"   : First-person view from the surfer's eye height looking down
 *               the surfboard nose into the peeling 3D wave face.
 *   - "orbit" : Free 360-degree OrbitControls to inspect the wave from any angle.
 */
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
    this.startTime = performance.now();

    // Dynamic 3D scene handles
    this.waveGeo = null;
    this.waveMat = null;
    this.waveBaseXZ = null;
    this.foamPoints = null;
    this.foamBase = null;
    this.surferGroup = null;
    this.surferRig = null;
    this.boardGroup = null;
    this.rulerGroup = null;
    this.headLine = null;
    this.lipLine = null;
    this.skyMat = null;
    this.sunMesh = null;
    this.dirLight = null;
    this.hemiLight = null;

    this.cameraLerpGoal = null;
    this.povDragYaw = 0;
    this.povDragPitch = 0;
    this.isPovDragging = false;
    this.lastPointer = { x: 0, y: 0 };

    this.state = {
      spotName: "Melbourne Shores",
      region: "Florida",
      waveHeightFt: 3.5,
      periodS: 12,
      windMph: 8,
      windLabel: "Offshore",
      waterTempF: 74,
      weatherCode: 1,
      viewMode: "side",      // "side" | "pov" | "orbit"
      stance: "standing",    // "standing" (5'7") | "crouched" (~4'9" riding height)
      showRuler: true,
      isMetric: false
    };

    this.onResize = () => this.resize();
    window.addEventListener("resize", this.onResize);
  }

  async ensureInitialized(onStatus) {
    if (this.ready) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        if (onStatus) onStatus("Loading 3D Ocean Engine...");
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
        if (onStatus) {
          onStatus("Could not load Three.js (check internet connection).");
        }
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
    this.scene.fog = new THREE.FogExp2(0x88cedb, 0.0095);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 400);
    this.camera.position.set(-4.5, 4.2, 22);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.container.innerHTML = "";
    this.container.appendChild(this.renderer.domElement);

    // OrbitControls for "side" and "orbit" inspection
    this.controls = new this.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 58;
    this.controls.target.set(0.5, 2.8, 0);

    // Drag-to-look support when in "pov" mode
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => {
      if (this.state.viewMode !== "pov") return;
      this.isPovDragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.isPovDragging || this.state.viewMode !== "pov") return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.povDragYaw = Math.max(-0.85, Math.min(0.85, this.povDragYaw - dx * 0.004));
      this.povDragPitch = Math.max(-0.35, Math.min(0.45, this.povDragPitch - dy * 0.004));
    });
    window.addEventListener("pointerup", () => {
      this.isPovDragging = false;
    });

    // Lighting rig
    this.hemiLight = new THREE.HemisphereLight(0xbef0ff, 0x0e4d5f, 1.15);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xfff5dc, 2.15);
    this.dirLight.position.set(16, 26, 18);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 80;
    const sc = 16;
    this.dirLight.shadow.camera.left = -sc;
    this.dirLight.shadow.camera.right = sc;
    this.dirLight.shadow.camera.top = sc;
    this.dirLight.shadow.camera.bottom = -sc;
    this.scene.add(this.dirLight);

    // Subtle mint bounce backlight from behind the crest for translucent wave lip feel
    const rimLight = new THREE.DirectionalLight(0x76e694, 0.95);
    rimLight.position.set(-10, 12, -22);
    this.scene.add(rimLight);

    this.buildSkyDome();
    this.buildWaveMesh();
    this.buildFoamParticles();
    this.buildSurferAndBoard();
    this.buildScaleRuler();

    this.applyPalette();
    this.applyViewMode(this.state.viewMode, true);
  }

  buildSkyDome() {
    const THREE = this.THREE;
    const skyGeo = new THREE.SphereGeometry(220, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x1f6e8c) },
        horizonColor: { value: new THREE.Color(0x9be2ed) },
        sunDir: { value: new THREE.Vector3(0.45, 0.32, -0.82).normalize() }
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        varying vec3 vWorldPos;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y * 1.45 + 0.08, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.65));
          float sunDot = max(dot(dir, sunDir), 0.0);
          col += vec3(1.0, 0.96, 0.84) * pow(sunDot, 22.0) * 0.42;
          col += vec3(1.0, 0.99, 0.92) * smoothstep(0.997, 0.9995, sunDot) * 1.1;
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(sky);
  }

  buildWaveMesh() {
    const THREE = this.THREE;
    // Wide along the wave line (X: -48..48), deep from foreground trough to distant horizon (Z: -56..30)
    const segX = 112;
    const segZ = 76;
    const widthX = 96;
    const depthZ = 86;

    this.waveGeo = new THREE.PlaneGeometry(widthX, depthZ, segX, segZ);
    this.waveGeo.rotateX(-Math.PI / 2);
    // Shift so foreground trough sits around z = +2..+24 and wave rises around z = -4..-12
    this.waveGeo.translate(0, 0, -14);

    const pos = this.waveGeo.attributes.position;
    this.waveBaseXZ = new Float32Array(pos.count * 2);
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      this.waveBaseXZ[i * 2] = pos.getX(i);
      this.waveBaseXZ[i * 2 + 1] = pos.getZ(i);
      colors[i * 3] = 0.2;
      colors[i * 3 + 1] = 0.55;
      colors[i * 3 + 2] = 0.62;
    }
    this.waveGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    this.waveMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.16,
      metalness: 0.04,
      transmission: 0.0,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      reflectivity: 0.9,
      side: THREE.DoubleSide
    });

    const waveMesh = new THREE.Mesh(this.waveGeo, this.waveMat);
    waveMesh.receiveShadow = true;
    this.scene.add(waveMesh);
  }

  buildFoamParticles() {
    const THREE = this.THREE;
    const count = 420;
    const positions = new Float32Array(count * 3);
    this.foamBase = [];

    for (let i = 0; i < count; i++) {
      const alongX = -22 + Math.random() * 29; // Breaking mostly left-of-center and peeling right
      const jitterZ = (Math.random() - 0.5) * 1.8;
      const jitterY = Math.random() * 1.2;
      const speed = 0.4 + Math.random() * 1.3;
      const phase = Math.random() * Math.PI * 2;
      const isSpray = Math.random() > 0.52;
      this.foamBase.push({ alongX, jitterZ, jitterY, speed, phase, isSpray });

      positions[i * 3] = alongX;
      positions[i * 3 + 1] = 2 + jitterY;
      positions[i * 3 + 2] = -3 + jitterZ;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    // Soft circular particle sprite
    const spCanvas = document.createElement("canvas");
    spCanvas.width = 64;
    spCanvas.height = 64;
    const sctx = spCanvas.getContext("2d");
    const grad = sctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,0.95)");
    grad.addColorStop(0.55, "rgba(235,252,250,0.55)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(spCanvas);
    const mat = new THREE.PointsMaterial({
      map: tex,
      size: 1.05,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.NormalBlending
    });

    this.foamPoints = new THREE.Points(geo, mat);
    this.scene.add(this.foamPoints);
  }

  /**
   * Builds a sculpted 6'0" shortboard + anatomically proportioned 5'7" surfer.
   * Local Y=0 is the bottom of the surfer's feet resting on the surfboard deck.
   */
  buildSurferAndBoard() {
    const THREE = this.THREE;
    this.boardGroup = new THREE.Group();
    this.boardGroup.position.set(1.2, 0.25, 2.5);
    this.scene.add(this.boardGroup);

    // --- 1. Sculpted 6'0" Shortboard (oriented along +X down the line) ---
    const boardShape = new THREE.Shape();
    // Nose at +3.1, tail at -2.9 (6.0 ft long), max width ~1.65 ft
    boardShape.moveTo(3.15, 0);
    boardShape.bezierCurveTo(2.4, 0.62, 0.9, 0.92, -0.4, 0.86);
    boardShape.bezierCurveTo(-1.6, 0.78, -2.5, 0.56, -2.85, 0.26);
    boardShape.lineTo(-2.95, 0);
    boardShape.lineTo(-2.85, -0.26);
    boardShape.bezierCurveTo(-2.5, -0.56, -1.6, -0.78, -0.4, -0.86);
    boardShape.bezierCurveTo(0.9, -0.92, 2.4, -0.62, 3.15, 0);

    const boardGeo = new THREE.ExtrudeGeometry(boardShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.05,
      bevelSegments: 4,
      curveSegments: 24
    });
    boardGeo.rotateX(-Math.PI / 2);

    // Add gentle upward nose rocker along +X
    const bPos = boardGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      const bx = bPos.getX(i);
      const rocker = bx > 0.6 ? Math.pow((bx - 0.6) / 2.55, 2) * 0.42 : Math.pow(Math.min(0, bx + 0.8) / 2.2, 2) * 0.14;
      bPos.setY(i, bPos.getY(i) + rocker);
    }
    boardGeo.computeVertexNormals();

    const boardMat = new THREE.MeshPhysicalMaterial({
      color: 0xf7fbfc,
      roughness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.15
    });
    const boardMesh = new THREE.Mesh(boardGeo, boardMat);
    boardMesh.castShadow = true;
    boardMesh.receiveShadow = true;
    this.boardGroup.add(boardMesh);

    // Signature mint nose stripe (#76E694)
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0x76e694, roughness: 0.3 });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.04, 1.15), stripeMat);
    stripe.position.set(1.55, 0.22, 0);
    stripe.rotation.z = 0.09;
    this.boardGroup.add(stripe);

    // Wooden center stringer
    const stringer = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.03, 0.045),
      new THREE.MeshStandardMaterial({ color: 0x3b8ea0, roughness: 0.45 })
    );
    stringer.position.set(0.05, 0.21, 0);
    this.boardGroup.add(stringer);

    // Tail traction pad
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.04, 0.92),
      new THREE.MeshStandardMaterial({ color: 0x0b2a30, roughness: 0.9 })
    );
    pad.position.set(-1.95, 0.22, 0);
    this.boardGroup.add(pad);

    // Thruster fins (3 fins under tail)
    const finGeo = new THREE.ConeGeometry(0.18, 0.42, 4);
    finGeo.scale(1.4, 1, 0.22);
    const finMat = new THREE.MeshStandardMaterial({ color: 0x0b2a30, roughness: 0.35 });
    const centerFin = new THREE.Mesh(finGeo, finMat);
    centerFin.rotation.x = Math.PI;
    centerFin.position.set(-2.25, -0.18, 0);
    this.boardGroup.add(centerFin);

    [-0.44, 0.44].forEach((fz) => {
      const sideFin = new THREE.Mesh(finGeo, finMat);
      sideFin.rotation.x = Math.PI;
      sideFin.position.set(-1.68, -0.16, fz);
      this.boardGroup.add(sideFin);
    });

    // --- 2. Sculpted 5'7" Surfer (5.583 ft tall standing) ---
    const suitDark = new THREE.MeshStandardMaterial({ color: 0x0b2a30, roughness: 0.58, metalness: 0.08 });
    const suitTeal = new THREE.MeshStandardMaterial({ color: 0x3b8ea0, roughness: 0.5, metalness: 0.1 });
    const suitMint = new THREE.MeshStandardMaterial({ color: 0x76e694, roughness: 0.42 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xdba982, roughness: 0.68 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.82 });

    this.surferGroup = new THREE.Group();
    this.surferGroup.position.set(-0.2, 0.22, 0);
    this.boardGroup.add(this.surferGroup);

    const pelvis = new THREE.Group();
    pelvis.position.set(0, 2.88, 0);
    this.surferGroup.add(pelvis);

    // Hips / shorts band
    const hipMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.22, 8, 16), suitDark);
    hipMesh.rotation.z = Math.PI / 2;
    hipMesh.scale.set(0.75, 1.0, 0.72);
    hipMesh.castShadow = true;
    pelvis.add(hipMesh);

    // Torso (tapered chest wetsuit with teal side panels)
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 0.15, 0);
    pelvis.add(torsoGroup);

    const abdomen = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.36, 0.95, 18), suitDark);
    abdomen.position.set(0, 0.5, 0);
    abdomen.scale.set(0.78, 1, 1.0);
    abdomen.castShadow = true;
    torsoGroup.add(abdomen);

    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.46, 0.42, 10, 18), suitTeal);
    chest.position.set(0, 1.18, 0);
    chest.rotation.x = Math.PI / 2;
    chest.scale.set(0.76, 1.05, 0.78);
    chest.castShadow = true;
    torsoGroup.add(chest);

    // Crisp mint shoulder seam stripe
    const collarStripe = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.045, 8, 20), suitMint);
    collarStripe.rotation.x = Math.PI / 2;
    collarStripe.position.set(0, 1.56, 0);
    torsoGroup.add(collarStripe);

    // Neck + Head (top of head reaches exact y = 5.583 ft standing!)
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.3, 14), skinMat);
    neck.position.set(0, 1.66, 0);
    torsoGroup.add(neck);

    const headGroup = new THREE.Group();
    headGroup.position.set(0.06, 2.08, 0);
    torsoGroup.add(headGroup);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.39, 20, 18), skinMat);
    skull.scale.set(0.95, 1.12, 0.9);
    skull.castShadow = true;
    headGroup.add(skull);

    // Sculpted hair cap
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.41, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    hair.position.set(-0.03, 0.07, 0);
    hair.scale.set(0.98, 1.05, 0.94);
    headGroup.add(hair);

    // Subtle surfer sunglasses / visor facing down the line (+X)
    const shades = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.13, 0.48),
      new THREE.MeshStandardMaterial({ color: 0x101820, roughness: 0.2, metalness: 0.6 })
    );
    shades.position.set(0.34, 0.04, 0);
    headGroup.add(shades);

    // Limb factory with thigh/calf/foot or upper/forearm/hand
    const makeLimb = (len, rTop, rBot, mat) => {
      const g = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry((rTop + rBot) / 2, Math.max(0.05, len - (rTop + rBot)), 8, 12), mat);
      mesh.position.set(0, -len / 2, 0);
      mesh.castShadow = true;
      g.add(mesh);
      return g;
    };

    // Left (Back) Leg & Right (Front) Leg
    const backHip = new THREE.Group();
    backHip.position.set(-0.34, -0.05, 0.14);
    pelvis.add(backHip);
    const backThigh = makeLimb(1.38, 0.23, 0.18, suitDark);
    backHip.add(backThigh);
    const backKnee = new THREE.Group();
    backKnee.position.set(0, -1.34, 0);
    backThigh.add(backKnee);
    const backShin = makeLimb(1.34, 0.17, 0.12, suitDark);
    backKnee.add(backShin);
    const backFoot = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.22), skinMat);
    backFoot.position.set(0.06, -1.38, 0);
    backShin.add(backFoot);

    const frontHip = new THREE.Group();
    frontHip.position.set(0.34, -0.05, -0.1);
    pelvis.add(frontHip);
    const frontThigh = makeLimb(1.38, 0.23, 0.18, suitDark);
    frontHip.add(frontThigh);
    const frontKnee = new THREE.Group();
    frontKnee.position.set(0, -1.34, 0);
    frontThigh.add(frontKnee);
    const frontShin = makeLimb(1.34, 0.17, 0.12, suitDark);
    frontKnee.add(frontShin);
    const frontFoot = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.22), skinMat);
    frontFoot.position.set(0.08, -1.38, 0);
    frontShin.add(frontFoot);

    // Arms (balanced surf stance)
    const frontShoulder = new THREE.Group();
    frontShoulder.position.set(0.18, 1.38, -0.58);
    torsoGroup.add(frontShoulder);
    const frontUpper = makeLimb(1.02, 0.14, 0.12, suitTeal);
    frontShoulder.add(frontUpper);
    const frontElbow = new THREE.Group();
    frontElbow.position.set(0, -0.96, 0);
    frontUpper.add(frontElbow);
    const frontFore = makeLimb(0.92, 0.11, 0.08, suitDark);
    frontElbow.add(frontFore);
    const frontHand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 10), skinMat);
    frontHand.position.set(0, -0.94, 0);
    frontFore.add(frontHand);

    const backShoulder = new THREE.Group();
    backShoulder.position.set(-0.18, 1.38, 0.58);
    torsoGroup.add(backShoulder);
    const backUpper = makeLimb(1.02, 0.14, 0.12, suitTeal);
    backShoulder.add(backUpper);
    const backElbow = new THREE.Group();
    backElbow.position.set(0, -0.96, 0);
    backUpper.add(backElbow);
    const backFore = makeLimb(0.92, 0.11, 0.08, suitDark);
    backElbow.add(backFore);
    const backHand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 10), skinMat);
    backHand.position.set(0, -0.94, 0);
    backFore.add(backHand);

    this.surferRig = {
      pelvis,
      torsoGroup,
      headGroup,
      backHip,
      backKnee,
      frontHip,
      frontKnee,
      frontShoulder,
      frontElbow,
      backShoulder,
      backElbow
    };

    this.applyStancePose(0);
  }

  applyStancePose(t) {
    if (!this.surferRig) return;
    const r = this.surferRig;
    const crouch = this.state.stance === "crouched";
    const sway = Math.sin(t * 2.2) * 0.035;

    if (crouch) {
      // Athletic bottom-turn / barrel riding crouch (~4.6 ft tall)
      r.pelvis.position.y = 2.02 + Math.sin(t * 2.8) * 0.04;
      r.torsoGroup.rotation.set(0.12, -0.18, -0.22 + sway);
      r.headGroup.rotation.set(0, 0.18, 0.18);

      r.frontHip.rotation.set(-0.12, 0, -0.78);
      r.frontKnee.rotation.set(0, 0, 1.18);
      r.backHip.rotation.set(0.18, 0, 0.62);
      r.backKnee.rotation.set(0, 0, 0.92);

      r.frontShoulder.rotation.set(-0.32, 0.1, -1.18 + sway);
      r.frontElbow.rotation.set(0, 0, -0.45);
      r.backShoulder.rotation.set(0.28, 0, 1.05 - sway);
      r.backElbow.rotation.set(0, 0, 0.65);
    } else {
      // Natural standing trim stance (exact 5'7" = 5.583 ft!)
      r.pelvis.position.y = 2.82 + Math.sin(t * 1.9) * 0.02;
      r.torsoGroup.rotation.set(0.04, -0.1, -0.06 + sway * 0.6);
      r.headGroup.rotation.set(0, 0.12, 0.04);

      r.frontHip.rotation.set(-0.04, 0, -0.26);
      r.frontKnee.rotation.set(0, 0, 0.34);
      r.backHip.rotation.set(0.05, 0, 0.24);
      r.backKnee.rotation.set(0, 0, 0.3);

      r.frontShoulder.rotation.set(-0.18, 0, -0.92 + sway);
      r.frontElbow.rotation.set(0, 0, -0.35);
      r.backShoulder.rotation.set(0.16, 0, 0.88 - sway);
      r.backElbow.rotation.set(0, 0, 0.32);
    }
  }

  /**
   * Builds a crisp vertical foot/meter ruler right beside the surfer & wave face.
   */
  buildScaleRuler() {
    const THREE = this.THREE;
    this.rulerGroup = new THREE.Group();
    this.scene.add(this.rulerGroup);
    this.rebuildRulerLabels();
  }

  makeSpriteLabel(text, bgColor = "#0B2A30", fgColor = "#FFFFFF") {
    const THREE = this.THREE;
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext("2d");

    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(8, 10, 240, 44, 22);
    ctx.fill();

    ctx.font = "700 24px 'Futura', 'Avenir Next', sans-serif";
    ctx.fillStyle = fgColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 128, 33);

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(2.8, 0.7, 1);
    sp.renderOrder = 10;
    return sp;
  }

  rebuildRulerLabels() {
    if (!this.rulerGroup) return;
    const THREE = this.THREE;
    while (this.rulerGroup.children.length) {
      const child = this.rulerGroup.children[0];
      this.rulerGroup.remove(child);
    }

    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const maxFt = Math.max(8, Math.ceil(H + 2));
    const rx = -4.8;
    const rz = 2.5;

    // Main vertical pole
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, maxFt, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 })
    );
    pole.position.set(rx, maxFt / 2, rz);
    this.rulerGroup.add(pole);

    // Foot tick lines + sprite labels
    const tickMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 });
    const step = maxFt > 14 ? 2 : 1;
    for (let ft = 0; ft <= maxFt; ft += step) {
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.04, 0.04), tickMat);
      tick.position.set(rx + 0.42, ft, rz);
      this.rulerGroup.add(tick);

      const lblText = this.state.isMetric ? `${(ft * 0.3048).toFixed(1)} m` : `${ft} ft`;
      const sp = this.makeSpriteLabel(lblText, "rgba(11,42,48,0.78)", "#FFFFFF");
      sp.position.set(rx - 1.55, ft, rz);
      this.rulerGroup.add(sp);
    }

    // 5'7" Surfer Head Height Reference Line
    const headY = this.state.stance === "crouched" ? 4.82 : 5.583;
    const headGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(rx, headY, rz),
      new THREE.Vector3(5.5, headY, rz)
    ]);
    this.headLine = new THREE.Line(headGeo, new THREE.LineDashedMaterial({
      color: 0xffffff,
      dashSize: 0.35,
      gapSize: 0.2
    }));
    this.headLine.computeLineDistances();
    this.rulerGroup.add(this.headLine);

    const headSp = this.makeSpriteLabel(
      this.state.stance === "crouched" ? "CROUCHED · ~4'10\"" : "YOU · 5'7\" HEAD",
      "#3B8EA0",
      "#FFFFFF"
    );
    headSp.position.set(4.1, headY + 0.55, rz);
    this.rulerGroup.add(headSp);

    // Mint Green Live Wave Lip Marker
    const lipGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(rx, H, rz),
      new THREE.Vector3(6.2, H, -3.5)
    ]);
    this.lipLine = new THREE.Line(lipGeo, new THREE.LineBasicMaterial({ color: 0x76e694 }));
    this.rulerGroup.add(this.lipLine);

    const lipText = this.state.isMetric
      ? `LIP · ${(H * 0.3048).toFixed(1)} m`
      : `WAVE LIP · ${H.toFixed(1)} ft`;
    const lipSp = this.makeSpriteLabel(lipText, "#0B2A30", "#76E694");
    lipSp.scale.set(3.2, 0.8, 1);
    lipSp.position.set(4.8, H + 0.65, -2.5);
    this.rulerGroup.add(lipSp);

    this.rulerGroup.visible = this.state.showRuler && this.state.viewMode !== "pov";
  }

  applyPalette() {
    if (!this.skyMat || !this.scene) return;
    const { waterTempF, weatherCode } = this.state;
    const overcast = weatherCode >= 3 && weatherCode <= 49;
    const stormy = weatherCode >= 50;

    if (stormy) {
      this.skyMat.uniforms.topColor.value.setHex(0x233b4a);
      this.skyMat.uniforms.horizonColor.value.setHex(0x637e8d);
      this.scene.fog.color.setHex(0x637e8d);
      this.dirLight.intensity = 1.1;
    } else if (overcast) {
      this.skyMat.uniforms.topColor.value.setHex(0x628594);
      this.skyMat.uniforms.horizonColor.value.setHex(0xb8cdd6);
      this.scene.fog.color.setHex(0xb8cdd6);
      this.dirLight.intensity = 1.45;
    } else if (waterTempF >= 72) {
      this.skyMat.uniforms.topColor.value.setHex(0x1f7596);
      this.skyMat.uniforms.horizonColor.value.setHex(0x9ce3ee);
      this.scene.fog.color.setHex(0x9ce3ee);
      this.dirLight.intensity = 2.25;
    } else {
      this.skyMat.uniforms.topColor.value.setHex(0x1c5c7a);
      this.skyMat.uniforms.horizonColor.value.setHex(0x8ec7d6);
      this.scene.fog.color.setHex(0x8ec7d6);
      this.dirLight.intensity = 2.05;
    }
  }

  updateState(partial) {
    const prevMode = this.state.viewMode;
    const prevH = this.state.waveHeightFt;
    const prevStance = this.state.stance;
    const prevMetric = this.state.isMetric;
    const prevRuler = this.state.showRuler;

    Object.assign(this.state, partial);

    if (!this.ready) return;

    this.applyPalette();

    if (prevH !== this.state.waveHeightFt || prevStance !== this.state.stance || prevMetric !== this.state.isMetric) {
      this.rebuildRulerLabels();
    }
    if (prevRuler !== this.state.showRuler && this.rulerGroup) {
      this.rulerGroup.visible = this.state.showRuler && this.state.viewMode !== "pov";
    }
    if (prevMode !== this.state.viewMode) {
      this.applyViewMode(this.state.viewMode, false);
    }
  }

  applyViewMode(mode, instant = false) {
    if (!this.ready) return;
    this.state.viewMode = mode;
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));

    if (this.rulerGroup) {
      this.rulerGroup.visible = this.state.showRuler && mode !== "pov";
    }

    if (mode === "side") {
      this.controls.enabled = true;
      const dist = Math.max(17, 13.5 + H * 1.1);
      const midY = Math.max(3.0, H * 0.48 + 1.2);
      const goalPos = new this.THREE.Vector3(0.4, midY + 0.6, dist);
      const goalTarget = new this.THREE.Vector3(0.0, midY, -0.5);
      if (instant) {
        this.camera.position.copy(goalPos);
        this.controls.target.copy(goalTarget);
      } else {
        this.cameraLerpGoal = { pos: goalPos, target: goalTarget };
      }
    } else if (mode === "orbit") {
      this.controls.enabled = true;
      const goalPos = new this.THREE.Vector3(14, Math.max(7.5, H + 3.5), 14);
      const goalTarget = new this.THREE.Vector3(0, H * 0.45, -1.5);
      if (instant) {
        this.camera.position.copy(goalPos);
        this.controls.target.copy(goalTarget);
      } else {
        this.cameraLerpGoal = { pos: goalPos, target: goalTarget };
      }
    } else if (mode === "pov") {
      this.controls.enabled = false;
      this.povDragYaw = 0;
      this.povDragPitch = 0;
      this.cameraLerpGoal = null;
    }
  }

  /**
   * Computes authentic 3D wave vertex height & curl offset at (x, z, t).
   */
  updateWaveGeometry(t) {
    const pos = this.waveGeo.attributes.position;
    const col = this.waveGeo.attributes.color;
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const period = Math.max(5, Math.min(20, this.state.periodS));
    const isOnshore = this.state.windLabel.includes("Onshore") || this.state.windLabel.includes("Chop");
    const isGlassy = this.state.windLabel === "Glassy";
    const isWarm = this.state.waterTempF >= 72;

    // Steepness increases with swell period & wave height
    const steep = Math.max(0.25, Math.min(1.0, (period - 5) / 11 + H * 0.02));
    const chopAmp = isGlassy ? 0.04 : isOnshore ? 0.24 : 0.09;

    // Base palette colors (deep trough -> mid face -> sunlit mint lip -> white foam)
    const cDeep = isWarm ? [0.045, 0.27, 0.34] : [0.04, 0.21, 0.29];
    const cMid = isWarm ? [0.16, 0.56, 0.63] : [0.13, 0.44, 0.54];
    const cLip = isWarm ? [0.46, 0.90, 0.58] : [0.36, 0.78, 0.64];
    const cFoam = [0.95, 0.99, 0.98];

    for (let i = 0; i < pos.count; i++) {
      const x = this.waveBaseXZ[i * 2];
      const z = this.waveBaseXZ[i * 2 + 1];

      // Peeling wave line angles slightly backward toward the right shoulder (+X)
      const crestZ = -3.8 - x * 0.14 + Math.sin(x * 0.08 + t * 0.7) * 0.65;
      const dist = z - crestZ; // negative = behind wave, positive = front face/trough

      // Asymmetric surf profile: steep concave face in front, gentle slope behind
      const frontWidth = Math.max(3.8, 5.2 + H * 0.36 - steep * 1.4);
      const backWidth = Math.max(7.0, 9.5 + H * 0.5);
      const wFactor = dist >= 0 ? frontWidth : backWidth;
      const mainProfile = Math.exp(-Math.pow(dist / wFactor, 2));

      // Shoulder taper (wave peaks taller left/center, slopes down gracefully far right)
      const shoulder = 0.68 + 0.32 * (1 / (1 + Math.exp((x - 10) * 0.16)));
      const yMain = H * mainProfile * shoulder;

      // Secondary trailing swell bump further out for horizon depth
      const swell2 = Math.sin((z + t * 3.8) * 0.26 + Math.sin(x * 0.06)) * (0.28 + H * 0.045) * (dist < -5 ? 1 : 0.15);

      // Subtle wind chop ripples across ocean
      const chop =
        (Math.sin(x * 0.65 + z * 0.8 + t * 2.6) * 0.55 +
          Math.cos(x * 1.3 - z * 1.1 + t * 3.4) * 0.45) *
        chopAmp;

      // Pitching lip forward curl (creates authentic hollow surf face!)
      let curlZ = 0;
      if (dist > -1.2 && dist < 3.6 && mainProfile > 0.55) {
        const lipZone = Math.pow(mainProfile, 2.2);
        const breakIntensity = Math.max(0.15, Math.min(1.0, 1 - (x + 12) / 30));
        curlZ = lipZone * (0.7 + H * 0.22) * steep * breakIntensity;
      }

      const finalY = yMain + swell2 + chop;
      pos.setXYZ(i, x, finalY, z + curlZ);

      // Rich vertex color blending
      const hNorm = Math.max(0, Math.min(1, yMain / Math.max(1, H)));
      let r = cDeep[0] * (1 - hNorm) + cMid[0] * hNorm;
      let g = cDeep[1] * (1 - hNorm) + cMid[1] * hNorm;
      let b = cDeep[2] * (1 - hNorm) + cMid[2] * hNorm;

      // Sunlit translucent green crest band near the top lip
      if (hNorm > 0.58) {
        const lt = Math.min(1, (hNorm - 0.58) / 0.42);
        r = r * (1 - lt) + cLip[0] * lt;
        g = g * (1 - lt) + cLip[1] * lt;
        b = b * (1 - lt) + cLip[2] * lt;
      }

      // Churning whitewater crest left-of-center where the wave breaks
      const breakingX = x < 3.5 ? Math.min(1, Math.max(0, (3.5 - x) / 9)) : 0;
      const foamNoise = 0.5 + 0.5 * Math.sin(x * 1.9 + z * 1.4 - t * 3.8);
      const lipFoam = hNorm > 0.80 && dist > -1.4 && dist < 2.2 ? (hNorm - 0.80) * 5.0 * (0.45 + 0.55 * breakingX) : 0;
      const foamAmt = Math.min(1, Math.max(0, lipFoam * (0.6 + foamNoise * 0.5)));

      r = r * (1 - foamAmt) + cFoam[0] * foamAmt;
      g = g * (1 - foamAmt) + cFoam[1] * foamAmt;
      b = b * (1 - foamAmt) + cFoam[2] * foamAmt;

      col.setXYZ(i, r, g, b);
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    this.waveGeo.computeVertexNormals();
  }

  updateFoamParticles(t) {
    if (!this.foamPoints) return;
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const isOffshore = this.state.windLabel === "Offshore";
    const pos = this.foamPoints.geometry.attributes.position;

    for (let i = 0; i < this.foamBase.length; i++) {
      const fb = this.foamBase[i];
      const crestZ = -3.8 - fb.alongX * 0.14 + Math.sin(fb.alongX * 0.08 + t * 0.7) * 0.65;
      const shoulder = 0.68 + 0.32 * (1 / (1 + Math.exp((fb.alongX - 10) * 0.16)));
      const lipY = H * shoulder;

      if (fb.isSpray) {
        const cycle = (t * fb.speed * 0.55 + fb.phase) % 1;
        const driftBack = isOffshore ? cycle * (2.5 + this.state.windMph * 0.18) : cycle * 0.9;
        const arcY = Math.sin(cycle * Math.PI) * (isOffshore ? 1.8 : 0.75) + fb.jitterY * 0.4;
        pos.setXYZ(
          i,
          fb.alongX + Math.sin(t + fb.phase) * 0.25,
          lipY + arcY - 0.15,
          crestZ - driftBack + fb.jitterZ * 0.5
        );
      } else {
        const tumble = (t * fb.speed + fb.phase) % 1;
        pos.setXYZ(
          i,
          fb.alongX,
          Math.max(0.15, lipY * (1 - tumble * 0.55) + 0.15),
          crestZ + fb.jitterZ * 0.9 + tumble * 3.8
        );
      }
    }
    pos.needsUpdate = true;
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
    const loop = (now) => {
      this.rafId = requestAnimationFrame(loop);
      if (!this.ready) return;
      const t = (now - this.startTime) / 1000;

      this.updateWaveGeometry(t);
      this.updateFoamParticles(t);
      this.applyStancePose(t);

      // Gentle board pitch & bob on the trough/pocket
      if (this.boardGroup) {
        const bob = Math.sin(t * 2.1) * 0.14;
        this.boardGroup.position.set(1.15, 0.22 + bob, 2.5);
        this.boardGroup.rotation.set(
          0.06 + Math.sin(t * 1.4) * 0.035,
          -0.08,
          Math.cos(t * 1.7) * 0.03
        );
      }

      if (this.state.viewMode === "pov") {
        // Mount camera right at the 5'7" surfer's eye height above the board!
        const eyeY = this.state.stance === "crouched" ? 4.42 : 5.22;
        const bx = this.boardGroup.position.x;
        const by = this.boardGroup.position.y;
        const bz = this.boardGroup.position.z;

        this.camera.position.set(bx - 0.15, by + eyeY, bz + 0.15);
        const lookDist = 14;
        // Look straight along the peeling green wave face + board nose (+X / slightly -Z)
        const baseYaw = -0.34 + this.povDragYaw;
        const pitch = -0.05 + this.povDragPitch;
        const tx = this.camera.position.x + Math.cos(baseYaw) * lookDist;
        const ty = this.camera.position.y + Math.sin(pitch) * lookDist;
        const tz = this.camera.position.z + Math.sin(baseYaw) * lookDist;
        this.camera.lookAt(tx, ty, tz);
      } else {
        if (this.cameraLerpGoal) {
          this.camera.position.lerp(this.cameraLerpGoal.pos, 0.08);
          this.controls.target.lerp(this.cameraLerpGoal.target, 0.08);
          if (this.camera.position.distanceTo(this.cameraLerpGoal.pos) < 0.08) {
            this.cameraLerpGoal = null;
          }
        }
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
