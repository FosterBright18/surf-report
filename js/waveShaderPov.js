/**
 * Pure WebGL1 GLSL procedural first-person surf wave & moonlit sky renderer.
 * Zero static photos, zero external dependencies, instant startup, silky 60fps.
 *
 * Uses a raymarched curling-wave Signed Distance Field (SDF) scaled smoothly
 * in real feet (1 world unit = 1 ft) from gentle 1 ft rollers up to towering
 * 16 ft overhead hollow barrels, shaded with subsurface mint/teal scattering
 * (#76E694 / #3B8EA0), multi-octave fBM seafoam, Fresnel sky reflection,
 * twinkling stars, swirling moonlit mist, and a golden crescent moon.
 */
export class WaveShaderPov {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.program = null;
    this.uniforms = {};
    this.available = false;

    this.init();
  }

  init() {
    const gl =
      this.canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance" }) ||
      this.canvas.getContext("experimental-webgl");

    if (!gl) {
      this.available = false;
      return;
    }

    const vertSrc = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;

    const fragSrc = `
      precision highp float;

      uniform vec2 uRes;
      uniform float uTime;
      uniform float uWaveHeight;   // 1.0 to 16.0 ft
      uniform float uEyeHeight;    // 5.25 standing, 4.45 crouched
      uniform float uPeriod;       // Swell period (s)
      uniform float uChop;         // 0.0 glassy -> 1.0 choppy
      uniform float uOffshore;     // 0.0 -> 1.0 offshore wind mist
      uniform float uOvercast;     // 0.0 clear -> 1.0 stormy

      varying vec2 vUv;

      // --- Fast deterministic noise & fBM ---
      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = rot * p * 2.03 + vec2(17.1, 31.7);
          a *= 0.5;
        }
        return v;
      }

      // Analytical smooth distance to a single circular lip arc (zero bumpy seams!)
      // Arc centered at origin, symmetric around +Y axis, half-aperture sc = vec2(sin(a), cos(a))
      float sdArc(vec2 p, vec2 sc, float ra, float rb) {
        p.x = abs(p.x);
        return ((sc.y * p.x > sc.x * p.y) ? length(p - sc * ra) : abs(length(p) - ra)) - rb;
      }

      mat2 rot2(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
      }

      // Smooth minimum for blending trough, ridge, and single-sided curling lip seamlessly
      float smin(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
        return mix(b, a, h) - k * h * (1.0 - h);
      }

      // --- Dreamy Blended Moonlit Starry Night Sky ---
      vec3 renderSky(vec3 rd, float t) {
        vec3 colDeep = mix(vec3(0.039, 0.106, 0.231), vec3(0.055, 0.115, 0.210), uOvercast);
        vec3 colMid  = mix(vec3(0.082, 0.227, 0.431), vec3(0.115, 0.240, 0.360), uOvercast);
        vec3 colHor  = mix(vec3(0.285, 0.635, 0.695), vec3(0.215, 0.405, 0.475), uOvercast);

        float up = clamp(rd.y, 0.0, 1.0);
        vec3 sky = mix(colHor, colMid, smoothstep(0.0, 0.34, up));
        sky = mix(sky, colDeep, smoothstep(0.24, 0.92, up));

        // Subtle swirling Starry-Night mist clouds using domain-warped fBM
        vec2 suv = rd.xy / max(0.16, rd.z + 0.38);
        vec2 warp = vec2(
          fbm(suv * 1.15 + vec2(t * 0.025, 0.0)),
          fbm(suv * 1.15 + vec2(4.2, -t * 0.02))
        );
        float clouds = fbm(suv * 1.55 + warp * 1.25 + vec2(t * 0.015, 0.0));
        float cloudMask = smoothstep(0.32, 0.78, clouds) * smoothstep(0.0, 0.22, up) * (1.0 - smoothstep(0.68, 0.98, up));
        vec3 cloudCol = mix(vec3(0.231, 0.557, 0.627), vec3(0.463, 0.902, 0.580), warp.x * 0.32);
        sky = mix(sky, cloudCol, cloudMask * mix(0.42, 0.26, uOvercast));

        // Soft twinkling stars (two clean layers)
        if (up > 0.03) {
          vec2 stGrid = suv * 48.0;
          vec2 stId = floor(stGrid);
          vec2 stF = fract(stGrid) - 0.5;
          float rnd = hash(stId);
          if (rnd > 0.952) {
            float d = length(stF - (vec2(hash(stId + 3.1), hash(stId + 7.7)) - 0.5) * 0.48);
            float tw = 0.65 + 0.35 * sin(t * (1.4 + rnd * 2.5) + rnd * 50.0);
            float s = exp(-d * d * 42.0) * tw * smoothstep(0.03, 0.25, up) * (1.0 - uOvercast * 0.78);
            vec3 starHue = mix(vec3(0.84, 0.95, 1.0), vec3(1.0, 0.92, 0.68), hash(stId + 11.3));
            sky += starHue * s * 0.95;
          }
        }

        // Warm golden crescent moon (top right of horizon)
        vec3 moonDir = normalize(vec3(0.56, 0.34, 0.75));
        float mDot = dot(rd, moonDir);
        float mDist = length(rd - moonDir);

        // Soft layered atmospheric bloom
        sky += vec3(0.98, 0.82, 0.42) * exp(-mDist * 4.5) * 0.28 * (1.0 - uOvercast * 0.6);
        sky += vec3(1.0, 0.91, 0.62) * exp(-mDist * 14.0) * 0.36 * (1.0 - uOvercast * 0.5);

        // Crisp crescent mask (edge0 < edge1 strictly for WebGL1 compatibility)
        vec3 biteDir = normalize(vec3(0.535, 0.358, 0.766));
        float disc = 1.0 - smoothstep(0.050, 0.056, length(rd - moonDir));
        float bite = smoothstep(0.044, 0.050, length(rd - biteDir));
        float crescent = disc * bite * (1.0 - uOvercast * 0.65);
        sky = mix(sky, vec3(1.0, 0.93, 0.60), crescent);

        return sky;
      }

      // --- Single-Sided Swept 2D Asymmetric Wave Profile (1 unit = 1 ft!) ---
      // Open ocean strictly on +X (right side). Zero cylinder, zero cavity cutout,
      // zero second wall on the right. Returns vec2(signedDistance, lipZoneHint).
      vec2 mapWave(vec3 p, float t) {
        float H = uWaveHeight;
        float speedZ = t * (2.4 + H * 0.28);

        // Gentle organic swell & wind chop ripples across the ocean surface
        float ripple = (
          sin(p.z * 0.34 - speedZ * 0.42 + p.x * 0.20) * 0.24 +
          cos(p.z * 0.72 - speedZ * 0.65 - p.x * 0.38) * 0.14
        ) * (0.32 + uChop * 0.90);

        float baseSwell = sin(p.z * 0.15 - t * 1.1) * (0.10 + H * 0.015);
        float dFloor = p.y - (baseSwell + ripple * 0.36);

        // Smoothly peel / taper wave height down into the open horizon further along +Z
        float peelAlongZ = 1.0 - smoothstep(-2.0, 34.0, p.z);
        float localH = H * (0.26 + 0.74 * peelAlongZ);

        // Crest peels obliquely from left foreground across toward the right horizon
        float periodFac = clamp((uPeriod - 5.5) / 10.5, 0.0, 1.0);
        float xCrest = mix(-5.4, -3.2, smoothstep(2.0, 13.0, H))
                     + p.z * 0.28
                     + sin(p.z * 0.11 - t * 0.38) * 0.30;

        // 1. Asymmetric skewed trochoidal/Gerstner rolling ridge (strictly single-sided!)
        float u = p.x - xCrest;
        // Steep concave front face on +X side; wide smooth back slope on -X side
        float faceSteepness = mix(0.28, 1.0, smoothstep(1.5, 10.0, H) * (0.62 + 0.38 * periodFac));
        float wFront = mix(6.2, 2.8, faceSteepness) + localH * 0.18;
        float wBack = 16.0 + localH * 1.8;
        float wSide = u >= 0.0 ? wFront : wBack;

        // Subtle forward skew shifts the crest peak naturally forward
        float skewX = u - sin(clamp(u / max(1.0, wFront), -1.2, 1.2) * 1.25) * (0.42 * faceSteepness);
        float ridgeNorm = exp(-pow(skewX / max(0.8, wSide), 2.0));
        float ridgeShape = mix(ridgeNorm, pow(ridgeNorm, 1.24), faceSteepness * 0.5);
        float ridgeY = localH * ridgeShape + ripple * 0.30;

        // True conservative heightfield distance on the rolling ridge (no second wall!)
        float dRidge = (p.y - ridgeY) * 0.82;

        // 2. Seamless single-sided curling lip arc using analytical sdArc (ZERO capsule bumps!)
        float curlAmt = smoothstep(3.3, 11.5, H) * (0.45 + 0.55 * periodFac) * peelAlongZ;
        float dLip = 1e4;
        float lipArcProx = 0.0;

        if (curlAmt > 0.01) {
          float arcRadius = localH * (0.34 + 0.24 * curlAmt);
          float halfSpan = mix(0.08, 0.92, curlAmt); // Smooth continuous half-angle
          vec2 sc = vec2(sin(halfSpan), cos(halfSpan));
          // Pivot places the arc start right at the wave crest and bends strictly rightward (+X)
          vec2 pivot = vec2(xCrest + arcRadius * 0.18, localH - arcRadius * 0.92);
          // Rotate arc center from straight up (+Y) forward toward +X
          vec2 lp = rot2(halfSpan * 0.88) * (p.xy - pivot);
          float lipThick = max(0.32, localH * mix(0.14, 0.085, curlAmt));
          dLip = sdArc(lp, sc, arcRadius, lipThick);
          lipArcProx = (1.0 - smoothstep(0.0, 2.0, dLip)) * curlAmt;
        }

        // Combine flat ocean floor, skewed asymmetric ridge, and seamless curling lip arc
        float dWave = smin(dRidge, dLip, 0.88 + curlAmt * 0.42);
        float d = smin(dFloor, dWave, 1.0);

        // Subtle organic surface chop displacement
        float chopDetail = fbm(vec2(p.x * 0.40, p.z * 0.32 - speedZ * 0.48)) - 0.5;
        d += chopDetail * (0.10 + uChop * 0.34);

        // Lip / crest hint drives mint backlit glow + lacy fBM whitewater foam
        float crestProx = (1.0 - smoothstep(0.0, max(0.9, localH * 0.42), abs(p.y - localH * 0.94)))
                        * (1.0 - smoothstep(0.0, max(1.6, wFront * 0.85), abs(u)))
                        * peelAlongZ;
        float lipHint = clamp(max(crestProx, lipArcProx * 1.15), 0.0, 1.0);

        return vec2(d, lipHint);
      }

      vec3 calcNormal(vec3 p, float t) {
        vec2 e = vec2(0.06, 0.0);
        float d = mapWave(p, t).x;
        return normalize(vec3(
          d - mapWave(p - e.xyy, t).x,
          d - mapWave(p - e.yxy, t).x,
          d - mapWave(p - e.yyx, t).x
        ));
      }

      void main() {
        vec2 p = (gl_FragCoord.xy - 0.5 * uRes.xy) / uRes.y;
        float t = uTime;

        // Gentle surfer breathing & balance sway at EXACT eye height (5'7" standing / crouched)
        float bob = sin(t * 1.85) * 0.14 + cos(t * 1.1) * 0.06;
        float sway = sin(t * 0.95) * 0.16;
        float roll = sin(t * 0.85) * 0.014;

        // Camera positioned in the open pocket to the RIGHT (+X) looking obliquely down the line (+Z)
        float camX = 3.2 + sway + smoothstep(6.0, 14.0, uWaveHeight) * 1.4;
        vec3 ro = vec3(camX, uEyeHeight + bob, -1.5);

        // Correct right-handed basis: cross(up, forward) points to the RIGHT (+X)!
        // That places the wave wall on the LEFT and open ocean + crescent moon on the RIGHT.
        float lookYaw = mix(-0.18, -0.06, smoothstep(2.0, 12.0, uWaveHeight));
        vec3 forward = normalize(vec3(lookYaw, -0.03, 1.0));
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), forward));
        vec3 up = cross(forward, right);

        // Apply subtle board roll
        float cr = cos(roll), sr = sin(roll);
        vec2 pr = vec2(p.x * cr - p.y * sr, p.x * sr + p.y * cr);
        vec3 rd = normalize(forward + pr.x * right * 1.18 + pr.y * up * 1.18);

        // Sky backdrop
        vec3 skyCol = renderSky(rd, t);
        vec3 col = skyCol;

        // Raymarch the procedural curling ocean & pocket
        float dist = 0.0;
        float lipHint = 0.0;
        bool hit = false;
        const float MAX_D = 58.0;

        for (int i = 0; i < 68; i++) {
          vec3 pos = ro + rd * dist;
          vec2 res = mapWave(pos, t);
          if (res.x < 0.028) {
            lipHint = res.y;
            hit = true;
            break;
          }
          dist += max(0.08, res.x * 0.62);
          if (dist > MAX_D) break;
        }

        if (hit) {
          vec3 pos = ro + rd * dist;
          vec3 n = calcNormal(pos, t);
          vec3 moonDir = normalize(vec3(0.56, 0.34, 0.75));
          vec3 viewDir = -rd;

          float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.6);
          float hNorm = clamp(pos.y / max(1.0, uWaveHeight), 0.0, 1.2);

          // Subsurface scattering ("Green Room" backlit glow — rich emerald, never blown-out white!)
          float backLight = pow(clamp(dot(rd, moonDir) * 0.5 + 0.5, 0.0, 1.0), 2.4);
          float sss = (0.28 + 0.72 * hNorm) * (0.35 + 0.65 * backLight) * (0.38 + 0.62 * lipHint);

          // Rich brand palette: Deep ocean navy -> App teal #3B8EA0 -> Luminous mint #76E694
          vec3 cDeep = vec3(0.028, 0.118, 0.195);
          vec3 cTeal = vec3(0.180, 0.480, 0.560); // Rich #3B8EA0 under moonlight
          vec3 cMint = vec3(0.420, 0.860, 0.550); // Rich translucent #76E694

          vec3 waterBody = mix(cDeep, cTeal, smoothstep(0.08, 0.68, hNorm + n.y * 0.14));
          waterBody = mix(waterBody, cMint, clamp(sss * 0.58 + lipHint * 0.34, 0.0, 0.76));

          // Subtle directional shading for crisp sculptural depth inside the curling pocket
          float diff = 0.55 + 0.45 * max(dot(n, normalize(vec3(0.45, 0.75, 0.50))), 0.0);
          waterBody *= diff;

          // Reflect the living moonlit sky across grazing water angles
          vec3 reflDir = reflect(rd, n);
          vec3 skyRefl = renderSky(reflDir, t);
          col = mix(waterBody, skyRefl, fresnel * 0.50 + 0.05);

          // Controlled moonlit specular glints (no giant white glare blobs!)
          vec3 halfV = normalize(moonDir + viewDir);
          float spec = pow(max(dot(n, halfV), 0.0), 72.0);
          float specSoft = pow(max(dot(n, halfV), 0.0), 18.0);
          col += vec3(1.0, 0.90, 0.62) * (spec * 0.62 + specSoft * 0.08) * (1.0 - uOvercast * 0.6);

          // Organic multi-octave fBM whitewater foam strictly on breaking lip & left boil
          vec2 fUv = vec2(pos.x * 0.62, pos.z * 0.48 - t * 1.45);
          float fNoise = fbm(fUv * 1.75 + vec2(fbm(fUv * 0.95), 0.0) * 1.45);
          float breakSide = 1.0 - smoothstep(-3.4, 0.2, pos.x - mix(-4.2, -1.6, smoothstep(3.0, 12.0, uWaveHeight)));
          float foamLip = lipHint * smoothstep(0.36, 0.76, fNoise + 0.14);
          float foamBoil = smoothstep(0.60, 0.88, fNoise + breakSide * 0.24 - hNorm * 0.14) * smoothstep(0.0, 0.9, uWaveHeight / 4.2) * (1.0 - smoothstep(2.0, 26.0, pos.z));
          float foamMask = clamp(foamLip * 0.92 + foamBoil * 0.52, 0.0, 0.84);

          vec3 foamCol = mix(vec3(0.68, 0.87, 0.90), vec3(0.92, 0.97, 0.97), smoothstep(0.2, 0.9, hNorm + lipHint * 0.4));
          col = mix(col, foamCol, foamMask);

          // Subtle dreamy atmospheric mist blending distant water into horizon sky
          float fogAmt = 1.0 - exp(-dist * dist * 0.0011);
          col = mix(col, skyCol, clamp(fogAmt, 0.0, 0.86));
        }

        // Subtle misty spray glow when offshore wind is blowing off the wave
        float mistBand = exp(-abs(rd.y - clamp((uWaveHeight - uEyeHeight) * 0.08, -0.05, 0.35)) * 8.0) * (1.0 - smoothstep(-0.55, 0.45, rd.x));
        col += vec3(0.74, 0.93, 0.92) * mistBand * (0.04 + uOffshore * 0.09) * smoothstep(2.0, 8.0, uWaveHeight);

        // Gentle cinematic edge vignette
        float vig = 1.0 - dot((vUv - 0.5) * vec2(0.85, 0.75), (vUv - 0.5) * vec2(0.85, 0.75)) * 0.42;
        col *= clamp(vig, 0.65, 1.0);

        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error("WaveShaderPov shader compile error:", gl.getShaderInfoLog(sh));
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, vertSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error("WaveShaderPov link error:", gl.getProgramInfoLog(prog));
      return;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.useProgram(prog);
    this.gl = gl;
    this.program = prog;
    this.uniforms = {
      uRes: gl.getUniformLocation(prog, "uRes"),
      uTime: gl.getUniformLocation(prog, "uTime"),
      uWaveHeight: gl.getUniformLocation(prog, "uWaveHeight"),
      uEyeHeight: gl.getUniformLocation(prog, "uEyeHeight"),
      uPeriod: gl.getUniformLocation(prog, "uPeriod"),
      uChop: gl.getUniformLocation(prog, "uChop"),
      uOffshore: gl.getUniformLocation(prog, "uOffshore"),
      uOvercast: gl.getUniformLocation(prog, "uOvercast")
    };
    this.available = true;
  }

  resize(width, height) {
    if (!this.available) return;
    // Cap shader DPR slightly for buttery 60fps on high-DPI laptops
    const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
    const pw = Math.max(1, Math.round(width * dpr));
    const ph = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.gl.viewport(0, 0, pw, ph);
  }

  render(t, state) {
    if (!this.available) return false;
    const gl = this.gl;
    const u = this.uniforms;

    const H = Math.max(1, Math.min(16, state.waveHeightFt));
    const eyeH = state.stance === "crouched" ? 4.45 : 5.25;
    const isOffshore = state.windLabel === "Offshore" ? 1.0 : 0.0;
    const chop =
      state.windLabel === "Glassy" ? 0.08
      : state.windLabel === "Offshore" ? 0.16
      : state.windLabel.includes("Light") ? 0.35
      : 0.78;
    const overcast = state.weatherCode >= 50 ? 0.85 : state.weatherCode >= 3 ? 0.45 : 0.0;

    gl.useProgram(this.program);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uWaveHeight, H);
    gl.uniform1f(u.uEyeHeight, eyeH);
    gl.uniform1f(u.uPeriod, Math.max(5, Math.min(20, state.periodS)));
    gl.uniform1f(u.uChop, chop);
    gl.uniform1f(u.uOffshore, isOffshore);
    gl.uniform1f(u.uOvercast, overcast);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }
}
