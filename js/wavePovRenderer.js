/**
 * Fullscreen 2D Canvas wave visualizer painted in a soft, richly blended
 * moonlit impressionist style (gentle Starry Night swirling atmosphere with
 * smooth feathered washes instead of harsh visible brushstrokes).
 *
 * Two views:
 *   - "side" : Side cross-section with a clean foot/meter ruler showing exact
 *              5'7" surfer scale right beside the curling moonlit wave.
 *   - "pov"  : First-person view from the surfer's eye height looking across
 *              the board nose down the line into the rising wave wall.
 */
export class WavePovRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.rafId = null;
    this.startTime = performance.now();

    this.mistClouds = [];
    this.swirlRibbons = [];
    this.stars = [];
    this.cachedW = 0;
    this.cachedH = 0;

    this.state = {
      spotName: "Melbourne Shores",
      region: "Florida",
      waveHeightFt: 3.5,
      periodS: 12,
      windMph: 8,
      windLabel: "Offshore",
      waterTempF: 74,
      weatherCode: 1,
      viewMode: "side",      // "side" | "pov"
      stance: "standing",    // "standing" (5'7") | "crouched" (~4'9")
      showRuler: true,
      isMetric: false
    };

    this.onResize = () => this.resize();
    window.addEventListener("resize", this.onResize);
  }

  mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  updateState(partial) {
    Object.assign(this.state, partial);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (!w || !h) return;

    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (Math.abs(w - this.cachedW) > 12 || Math.abs(h - this.cachedH) > 12) {
      this.cachedW = w;
      this.cachedH = h;
      this.seedScene(w, h);
    }
  }

  seedScene(w, h) {
    const rng = this.mulberry32(188906);
    this.mistClouds = [];
    this.swirlRibbons = [];
    this.stars = [];

    // Soft overlapping atmospheric color washes for velvety blended sky
    const washColors = [
      "59, 142, 160",  // App blue #3B8EA0
      "28, 72, 128",   // Deep cobalt
      "82, 174, 188",  // Luminous cerulean
      "118, 230, 148", // Soft hint of app mint #76E694
      "18, 48, 92"     // Night indigo
    ];
    for (let i = 0; i < 28; i++) {
      this.mistClouds.push({
        x: rng() * w,
        y: rng() * h * 0.72,
        rx: 120 + rng() * 240,
        ry: 48 + rng() * 96,
        rot: (rng() - 0.5) * 0.5,
        rgb: washColors[i % washColors.length],
        alpha: 0.08 + rng() * 0.14,
        phase: rng() * Math.PI * 2,
        speed: 0.12 + rng() * 0.18
      });
    }

    // Subtle blended sky swirl ribbons (soft hint of Starry Night motion, zero hard lines)
    const eddies = [
      { cx: w * 0.27, cy: h * 0.29, r: Math.min(w, h) * 0.19, dir: 1 },
      { cx: w * 0.56, cy: h * 0.22, r: Math.min(w, h) * 0.14, dir: -1 },
      { cx: w * 0.71, cy: h * 0.35, r: Math.min(w, h) * 0.10, dir: 1 }
    ];
    for (const e of eddies) {
      for (let k = 0; k < 4; k++) {
        this.swirlRibbons.push({
          cx: e.cx,
          cy: e.cy,
          r: e.r * (0.45 + k * 0.24),
          start: rng() * Math.PI * 2,
          span: 1.5 + rng() * 1.4,
          thick: 18 + rng() * 24,
          dir: e.dir,
          rgb: k % 2 === 0 ? "106, 198, 208" : "238, 218, 138",
          alpha: 0.075 + rng() * 0.06,
          speed: (0.04 + rng() * 0.05) * e.dir
        });
      }
    }

    // Soft glowing stars with gentle ambient bloom
    for (let i = 0; i < 42; i++) {
      this.stars.push({
        x: rng() * w,
        y: rng() * h * 0.62,
        r: 1.0 + rng() * (i < 9 ? 2.4 : 1.3),
        haloR: i < 9 ? 18 + rng() * 18 : 6 + rng() * 8,
        phase: rng() * Math.PI * 2,
        warm: i % 3 !== 0
      });
    }
  }

  /**
   * Soft feathered wash puff (ellipse with radial alpha falloff to zero).
   */
  drawSoftWash(ctx, x, y, rx, ry, rot, rgb, alpha) {
    if (rx <= 0 || ry <= 0 || alpha <= 0.002) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, `rgba(${rgb}, ${alpha})`);
    g.addColorStop(0.5, `rgba(${rgb}, ${alpha * 0.48})`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBlendedSky(ctx, w, h, t) {
    const overcast = this.state.weatherCode >= 3 && this.state.weatherCode <= 49;
    const stormy = this.state.weatherCode >= 50;

    // Silky smooth night-to-horizon gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.88);
    if (stormy) {
      skyGrad.addColorStop(0, "#091529");
      skyGrad.addColorStop(0.5, "#152b48");
      skyGrad.addColorStop(1, "#2a5568");
    } else if (overcast) {
      skyGrad.addColorStop(0, "#0f2446");
      skyGrad.addColorStop(0.55, "#214b70");
      skyGrad.addColorStop(1, "#3B8EA0");
    } else {
      skyGrad.addColorStop(0, "#0a1b3b");
      skyGrad.addColorStop(0.4, "#153a6e");
      skyGrad.addColorStop(0.76, "#2c7491");
      skyGrad.addColorStop(1, "#5bb5bc");
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Drifting soft painterly washes that blend seamlessly
    for (const m of this.mistClouds) {
      const dx = Math.sin(t * m.speed + m.phase) * 24;
      const dy = Math.cos(t * m.speed * 0.7 + m.phase) * 10;
      const alphaScale = stormy ? 0.65 : 1.0;
      this.drawSoftWash(ctx, m.x + dx, m.y + dy, m.rx, m.ry, m.rot, m.rgb, m.alpha * alphaScale);
    }

    // Subtle soft swirling mist arcs (feathered glow instead of hard lines)
    ctx.save();
    for (const r of this.swirlRibbons) {
      const steps = 16;
      const drift = t * r.speed;
      for (let i = 0; i < steps; i++) {
        const f = i / (steps - 1);
        const fade = Math.sin(f * Math.PI);
        const a = r.start + drift + f * r.span;
        const px = r.cx + Math.cos(a) * r.r * (0.94 + f * 0.14);
        const py = r.cy + Math.sin(a) * r.r * 0.72 * (0.94 + f * 0.14);
        this.drawSoftWash(ctx, px, py, r.thick * 1.9, r.thick * 0.85, a + Math.PI / 2, r.rgb, r.alpha * fade);
      }
    }
    ctx.restore();

    // Soft twinkling stars with smooth ambient halos
    const starVis = stormy ? 0.3 : overcast ? 0.6 : 1.0;
    for (const st of this.stars) {
      const twinkle = 0.78 + Math.sin(t * 1.5 + st.phase) * 0.22;
      const rgb = st.warm ? "255, 240, 178" : "212, 242, 248";
      this.drawSoftWash(ctx, st.x, st.y, st.haloR, st.haloR, 0, rgb, 0.34 * twinkle * starVis);
      ctx.fillStyle = `rgba(255, 250, 230, ${0.88 * twinkle * starVis})`;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Radiant golden crescent moon with velvety layered bloom
    const mx = w * 0.85;
    const my = h * 0.19;
    const moonR = Math.min(w, h) * 0.052;

    this.drawSoftWash(ctx, mx, my, moonR * 4.4, moonR * 4.4, 0, "245, 200, 96", 0.22);
    this.drawSoftWash(ctx, mx, my, moonR * 2.5, moonR * 2.5, 0, "255, 232, 148", 0.34);

    ctx.save();
    ctx.fillStyle = "#fae07c";
    ctx.beginPath();
    ctx.arc(mx, my, moonR, 0, Math.PI * 2);
    ctx.fill();

    // Soft blended shadow bite for crescent shape
    const shadowGrad = ctx.createRadialGradient(
      mx - moonR * 0.36, my - moonR * 0.16, moonR * 0.2,
      mx - moonR * 0.34, my - moonR * 0.14, moonR * 0.86
    );
    shadowGrad.addColorStop(0, "rgba(18, 48, 92, 0.98)");
    shadowGrad.addColorStop(0.82, "rgba(18, 48, 92, 0.95)");
    shadowGrad.addColorStop(1, "rgba(18, 48, 92, 0)");
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(mx - moonR * 0.34, my - moonR * 0.14, moonR * 0.88, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  fmtHt(ft) {
    if (this.state.isMetric) return `${(ft * 0.3048).toFixed(1)} m`;
    return `${ft.toFixed(1)} ft`;
  }

  draw(t) {
    const w = this.cachedW || this.canvas.getBoundingClientRect().width;
    const h = this.cachedH || this.canvas.getBoundingClientRect().height;
    if (!w || !h) return;
    if (!this.mistClouds.length) this.seedScene(w, h);

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    if (this.state.viewMode === "pov") {
      this.drawPovView(ctx, w, h, t);
    } else {
      this.drawSideScaleView(ctx, w, h, t);
    }
  }

  /**
   * SIDE SCALE VIEW: Smoothly blended moonlit wave + hand-drawn 5'7" surfer.
   */
  drawSideScaleView(ctx, w, h, t) {
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const period = Math.max(5, Math.min(20, this.state.periodS));
    const isOffshore = this.state.windLabel === "Offshore";
    const isOnshore = this.state.windLabel.includes("Onshore") || this.state.windLabel.includes("Chop");

    // 1. Blended Moonlit Sky
    this.drawBlendedSky(ctx, w, h, t);

    const groundY = h * 0.855;
    const topMargin = h * 0.14;
    const maxScaleFt = Math.max(8, H + 2.5);
    const pxPerFt = (groundY - topMargin) / maxScaleFt;

    // 2. Soft misty distant coastal hills
    ctx.save();
    const hillGrad = ctx.createLinearGradient(0, groundY - 120, 0, groundY);
    hillGrad.addColorStop(0, "rgba(12, 30, 56, 0.72)");
    hillGrad.addColorStop(1, "rgba(10, 24, 46, 0.95)");
    ctx.fillStyle = hillGrad;
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    for (let x = 0; x <= w; x += 36) {
      const hill = Math.sin(x * 0.0042 + 0.8) * 32 + Math.cos(x * 0.01) * 14 + 44;
      ctx.lineTo(x, groundY - hill - 18);
    }
    ctx.lineTo(w, groundY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Horizon mist veil softening the hills into the sky
    this.drawSoftWash(ctx, w * 0.5, groundY - 40, w * 0.65, 95, 0, "96, 178, 190", 0.22);

    // 3. Smooth Blended Curling Wave Cross-Section (exact height = H ft)
    const lipY = groundY - H * pxPerFt;
    const steep = Math.max(0.28, Math.min(1.0, (period - 5) / 11 + H * 0.025));
    const curlReach = Math.min(w * 0.22, (28 + H * 13) * steep);
    const lipX = w * 0.61 - curlReach * 0.35;
    const crestX = w * 0.64;
    const sway = Math.sin(t * 1.7) * 3.0;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-20, h + 20);
    ctx.lineTo(-20, groundY + 4);
    ctx.lineTo(w * 0.22, groundY + 2);
    ctx.bezierCurveTo(
      w * 0.44, groundY,
      w * 0.56, lipY + (groundY - lipY) * 0.42 + sway,
      lipX, lipY + sway
    );
    ctx.quadraticCurveTo(
      lipX - curlReach * 0.48, lipY + 6 + sway,
      lipX - curlReach * 0.52, lipY + Math.min(68, H * pxPerFt * 0.38) + sway
    );
    ctx.quadraticCurveTo(
      lipX - curlReach * 0.08, lipY + Math.min(34, H * pxPerFt * 0.2) + sway,
      crestX, lipY + sway * 0.7
    );
    ctx.bezierCurveTo(
      w * 0.78, lipY + (groundY - lipY) * 0.22 + sway,
      w * 0.90, groundY - H * pxPerFt * 0.28,
      w + 30, groundY - H * pxPerFt * 0.14
    );
    ctx.lineTo(w + 30, h + 20);
    ctx.closePath();

    const waveGrad = ctx.createLinearGradient(0, lipY, 0, h);
    waveGrad.addColorStop(0, "#76E694");
    waveGrad.addColorStop(0.16, "#46b4a6");
    waveGrad.addColorStop(0.36, "#3B8EA0");
    waveGrad.addColorStop(0.7, "#144b66");
    waveGrad.addColorStop(1, "#092133");
    ctx.fillStyle = waveGrad;
    ctx.fill();
    ctx.clip();

    // Silky backlit subsurface glow right beneath the crest
    this.drawSoftWash(ctx, lipX + 35, lipY + 34 + sway, curlReach * 1.45 + 110, Math.max(58, H * pxPerFt * 0.42), -0.18, "118, 230, 148", 0.45);
    this.drawSoftWash(ctx, w * 0.56, groundY - (groundY - lipY) * 0.45, w * 0.22, Math.max(70, (groundY - lipY) * 0.52), -0.35, "59, 142, 160", 0.32);

    // Subtle deep shadow inside the hollow curling pocket
    this.drawSoftWash(ctx, lipX - 18, lipY + Math.min(82, H * pxPerFt * 0.42) + sway, 92, 66, 0.1, "7, 28, 46", 0.48);

    // Softly blended flowing current ribbons curving up the wave face (NO hard lines!)
    for (let i = 0; i < 14; i++) {
      const f = i / 13;
      const startY = groundY + 12 + f * 38;
      const shift = Math.sin(t * 1.5 + i * 0.9) * 14;
      const grad = ctx.createLinearGradient(w * 0.1, startY, crestX + 40, lipY + f * 60);
      grad.addColorStop(0, "rgba(255, 255, 255, 0)");
      grad.addColorStop(0.48, i % 3 === 0 ? "rgba(118, 230, 148, 0.14)" : "rgba(218, 248, 250, 0.12)");
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = isOnshore ? 16 : 22;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-20 + shift, startY);
      ctx.quadraticCurveTo(w * 0.42, startY - 12, lipX + 18 + f * 24, lipY + 26 + f * (groundY - lipY) * 0.55 + sway);
      ctx.stroke();
    }

    // Soft shimmering golden moon reflection blending across the trough
    const reflectX = w * 0.80;
    for (let i = 0; i < 16; i++) {
      const ry = groundY + 6 + i * 6.5;
      if (ry > h) break;
      const rx = reflectX + Math.sin(t * 1.9 + i * 1.4) * (18 + i * 1.8);
      this.drawSoftWash(ctx, rx, ry, 34 + i * 4.5, 5.5, 0, i % 2 === 0 ? "250, 224, 124" : "118, 230, 148", 0.22 - i * 0.01);
    }
    ctx.restore();

    // 4. Soft Feathered Foam Crest & Misty Lip Spray (zero solid lines!)
    const curlTipX = lipX - curlReach * 0.45;
    const curlTipY = lipY + Math.min(46, H * pxPerFt * 0.28) + sway;
    const foamCount = Math.min(24, Math.round(10 + H * 1.2));
    for (let i = 0; i < foamCount; i++) {
      const frac = i / foamCount;
      const fx = crestX - frac * (crestX - curlTipX) + Math.sin(t * 2.4 + i) * 3;
      const fy = lipY + Math.pow(frac, 1.5) * (curlTipY - lipY) + Math.cos(t * 2.1 + i) * 3 + sway;
      const rad = 14 + (1 - Math.abs(frac - 0.5)) * 18 + H * 0.7;
      this.drawSoftWash(ctx, fx, fy, rad * 1.35, rad * 0.78, -0.35 - frac * 1.1, "240, 252, 252", 0.34);
    }

    // Soft wispy offshore spray clouds dissolving into the night sky
    if (isOffshore || H >= 5) {
      const sprayCount = isOffshore ? 12 : 6;
      for (let i = 0; i < sprayCount; i++) {
        const cycle = (t * 0.55 + i / sprayCount) % 1;
        const sx = lipX + cycle * (isOffshore ? 92 : 42) - (isOffshore ? 0 : 12);
        const sy = lipY - Math.sin(cycle * Math.PI) * (isOffshore ? 36 : 16) + sway;
        this.drawSoftWash(ctx, sx, sy, 20 + cycle * 26, 12 + cycle * 12, -0.3, "236, 250, 252", (1 - cycle) * 0.28);
      }
    }

    // Gentle glowing surface haze right along the waterline
    this.drawSoftWash(ctx, w * 0.34, groundY + 4, w * 0.48, 22, 0, "118, 230, 148", 0.14);

    // 5. Cleanly Painted 5'7" Surfer & Shortboard
    const surferX = w * 0.34;
    const boardY = groundY - 3 + Math.sin(t * 1.9) * 2.5;
    this.drawPaintedSurferAndBoard(ctx, surferX, boardY, pxPerFt, this.state.stance === "crouched", t);

    // 6. Clean minimalist Scale Ruler
    if (this.state.showRuler) {
      this.drawCleanRuler(ctx, w, h, groundY, topMargin, pxPerFt, maxScaleFt, H, lipY + sway, surferX, boardY);
    }
  }

  /**
   * Draws an anatomically proportioned, softly shaded 5'7" surfer & 6'0" board.
   */
  drawPaintedSurferAndBoard(ctx, cx, boardY, pxPerFt, crouched, t) {
    const surferFt = crouched ? 4.78 : 5.583;
    const totalH = surferFt * pxPerFt;
    const s = totalH / 220;
    const breathe = Math.sin(t * 2.0) * 1.6 * s;

    ctx.save();
    ctx.translate(cx, boardY);
    ctx.rotate(-0.04 + Math.sin(t * 1.5) * 0.012);

    // Soft water glow & wake beneath the board
    this.drawSoftWash(ctx, -10 * s, 7 * s, 78 * s, 14 * s, 0, "118, 230, 148", 0.32);
    this.drawSoftWash(ctx, -56 * s, 9 * s, 46 * s, 9 * s, 0.08, "240, 252, 252", 0.36);

    // --- Sculpted 6'0" Shortboard ---
    const bLen = Math.max(96, 6.0 * pxPerFt * 0.96);
    const bh = Math.max(6, 7.5 * s);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-bLen * 0.52, -bh * 0.25);
    ctx.quadraticCurveTo(0, bh * 0.92, bLen * 0.52, -bh * 1.55);
    ctx.quadraticCurveTo(bLen * 0.12, -bh * 0.2, -bLen * 0.52, -bh * 0.25);
    ctx.closePath();
    const bGrad = ctx.createLinearGradient(-bLen * 0.5, 0, bLen * 0.5, -bh);
    bGrad.addColorStop(0, "#d7eaee");
    bGrad.addColorStop(0.65, "#f4fbfc");
    bGrad.addColorStop(1, "#76E694");
    ctx.fillStyle = bGrad;
    ctx.fill();

    // Tail traction pad
    ctx.fillStyle = "#0c2538";
    ctx.fillRect(-bLen * 0.45, -bh * 0.36, bLen * 0.18, bh * 0.36);

    // Thruster fin peeking under tail
    ctx.fillStyle = "#0b2436";
    ctx.beginPath();
    ctx.moveTo(-bLen * 0.36, bh * 0.34);
    ctx.lineTo(-bLen * 0.42, bh * 1.9);
    ctx.lineTo(-bLen * 0.26, bh * 0.38);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // --- Softly Shaded Anatomically Proportioned Surfer ---
    ctx.save();
    ctx.translate(0, -bh * 0.2);

    const suitFill = "#0d2238";
    const suitMid = "#246177";

    const limb = (x1, y1, x2, y2, w1, w2, col) => {
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      ctx.beginPath();
      ctx.moveTo(x1 + nx * w1, y1 + ny * w1);
      ctx.lineTo(x2 + nx * w2, y2 + ny * w2);
      ctx.arc(x2, y2, w2, ang + Math.PI / 2, ang - Math.PI / 2, true);
      ctx.lineTo(x1 - nx * w1, y1 - ny * w1);
      ctx.arc(x1, y1, w1, ang - Math.PI / 2, ang + Math.PI / 2, true);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
    };

    if (crouched) {
      limb(-20 * s, -4 * s, -32 * s, -48 * s, 6.2 * s, 9.5 * s, suitFill);
      limb(-32 * s, -48 * s, -12 * s, -94 * s, 9.8 * s, 12.8 * s, suitFill);
      limb(22 * s, -4 * s, 32 * s, -52 * s, 6.2 * s, 9.5 * s, suitFill);
      limb(32 * s, -52 * s, 6 * s, -96 * s, 9.8 * s, 12.8 * s, suitMid);

      const tGrad = ctx.createLinearGradient(-16 * s, -168 * s, 24 * s, -90 * s);
      tGrad.addColorStop(0, suitFill);
      tGrad.addColorStop(0.75, "#25667c");
      tGrad.addColorStop(1, "#3B8EA0");
      ctx.beginPath();
      ctx.moveTo(-14 * s, -88 * s);
      ctx.quadraticCurveTo(-18 * s, -138 * s, -2 * s, -168 * s + breathe);
      ctx.lineTo(24 * s, -162 * s + breathe);
      ctx.quadraticCurveTo(22 * s, -126 * s, 16 * s, -90 * s);
      ctx.closePath();
      ctx.fillStyle = tGrad;
      ctx.fill();

      limb(-6 * s, -156 * s + breathe, -44 * s, -136 * s + breathe, 8.2 * s, 6.2 * s, suitFill);
      limb(-44 * s, -136 * s + breathe, -68 * s, -122 * s + breathe, 5.8 * s, 4.4 * s, suitFill);
      limb(18 * s, -154 * s + breathe, 52 * s, -142 * s + breathe, 8.2 * s, 6.2 * s, suitMid);
      limb(52 * s, -142 * s + breathe, 82 * s, -150 * s + breathe, 5.8 * s, 4.2 * s, "#d9a982");

      ctx.fillStyle = "#d9a982";
      ctx.beginPath();
      ctx.ellipse(18 * s, -192 * s + breathe, 13.5 * s, 16 * s, 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#141d2e";
      ctx.beginPath();
      ctx.ellipse(13 * s, -198 * s + breathe, 15.5 * s, 12.5 * s, 0.08, Math.PI * 0.92, Math.PI * 2.08);
      ctx.fill();

      // Soft ambient moonlight glow on upper edge (no hard solid line!)
      this.drawSoftWash(ctx, 18 * s, -172 * s + breathe, 34 * s, 42 * s, 0.2, "118, 230, 148", 0.22);
    } else {
      limb(-18 * s, -3 * s, -22 * s, -54 * s, 6.0 * s, 9.2 * s, suitFill);
      limb(-22 * s, -54 * s, -9 * s, -112 * s, 9.5 * s, 12.5 * s, suitFill);
      limb(18 * s, -3 * s, 21 * s, -54 * s, 6.0 * s, 9.2 * s, suitFill);
      limb(21 * s, -54 * s, 9 * s, -112 * s, 9.5 * s, 12.5 * s, suitMid);

      ctx.fillStyle = "#d9a982";
      ctx.beginPath();
      ctx.ellipse(-14 * s, -2.5 * s, 10 * s, 3.8 * s, 0, 0, Math.PI * 2);
      ctx.ellipse(22 * s, -2.5 * s, 10.5 * s, 3.8 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      const tGrad = ctx.createLinearGradient(-22 * s, -176 * s, 22 * s, -106 * s);
      tGrad.addColorStop(0, suitFill);
      tGrad.addColorStop(0.55, "#1f556b");
      tGrad.addColorStop(1, "#3B8EA0");
      ctx.beginPath();
      ctx.moveTo(-16 * s, -106 * s);
      ctx.quadraticCurveTo(-20 * s, -148 * s, -22 * s, -176 * s + breathe);
      ctx.lineTo(22 * s, -176 * s + breathe);
      ctx.quadraticCurveTo(20 * s, -148 * s, 16 * s, -106 * s);
      ctx.closePath();
      ctx.fillStyle = tGrad;
      ctx.fill();

      // Subtle blended mint collar sheen
      this.drawSoftWash(ctx, 2 * s, -176 * s + breathe, 22 * s, 6 * s, 0, "118, 230, 148", 0.55);

      limb(-20 * s, -170 * s + breathe, -48 * s, -142 * s + breathe, 8.0 * s, 5.8 * s, suitFill);
      limb(-48 * s, -142 * s + breathe, -74 * s, -128 * s + breathe, 5.4 * s, 4.0 * s, suitFill);
      ctx.fillStyle = "#d9a982";
      ctx.beginPath();
      ctx.arc(-76 * s, -128 * s + breathe, 4.6 * s, 0, Math.PI * 2);
      ctx.fill();

      limb(20 * s, -170 * s + breathe, 48 * s, -146 * s + breathe, 8.0 * s, 5.8 * s, suitMid);
      limb(48 * s, -146 * s + breathe, 78 * s, -140 * s + breathe, 5.4 * s, 4.0 * s, suitMid);
      ctx.fillStyle = "#d9a982";
      ctx.beginPath();
      ctx.arc(80 * s, -140 * s + breathe, 4.6 * s, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#d9a982";
      ctx.fillRect(-5.5 * s, -189 * s + breathe, 11 * s, 15 * s);
      ctx.beginPath();
      ctx.ellipse(3 * s, -203 * s + breathe, 13 * s, 16.5 * s, 0.08, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#161f30";
      ctx.beginPath();
      ctx.ellipse(-1 * s, -209 * s + breathe, 15.5 * s, 12.5 * s, -0.08, Math.PI * 0.85, Math.PI * 2.15);
      ctx.fill();

      // Soft ambient golden moonlight rim halo toward the wave side
      this.drawSoftWash(ctx, 18 * s, -182 * s + breathe, 28 * s, 46 * s, 0.1, "249, 214, 92", 0.16);
    }

    ctx.restore();
    ctx.restore();
  }

  drawCleanRuler(ctx, w, h, groundY, topMargin, pxPerFt, maxScaleFt, H, lipY, surferX, boardY) {
    const rx = Math.max(58, w * 0.075);
    const headFt = this.state.stance === "crouched" ? 4.78 : 5.583;
    const headY = boardY - headFt * pxPerFt;

    ctx.save();
    ctx.strokeStyle = "rgba(255, 246, 204, 0.45)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(rx, groundY);
    ctx.lineTo(rx, topMargin - 10);
    ctx.stroke();

    ctx.font = "700 12px 'Futura', 'Avenir Next', sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const step = maxScaleFt > 14 ? 2 : 1;
    for (let ft = 0; ft <= Math.ceil(maxScaleFt); ft += step) {
      const y = groundY - ft * pxPerFt;
      if (y < topMargin - 14) continue;
      ctx.strokeStyle = "rgba(255, 246, 204, 0.36)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(rx - 5, y);
      ctx.lineTo(rx + 5, y);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 248, 224, 0.88)";
      const lbl = this.state.isMetric ? `${(ft * 0.3048).toFixed(1)}m` : `${ft} ft`;
      ctx.fillText(lbl, rx - 12, y);
    }

    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = "rgba(249, 214, 92, 0.65)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(rx, headY);
    ctx.lineTo(Math.min(w - 40, surferX + 190), headY);
    ctx.stroke();

    ctx.strokeStyle = "rgba(118, 230, 148, 0.8)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(rx, lipY);
    ctx.lineTo(w * 0.64, lipY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = "left";
    ctx.shadowColor = "rgba(6, 16, 34, 0.82)";
    ctx.shadowBlur = 10;

    ctx.fillStyle = "#f9d65c";
    ctx.fillText(
      this.state.stance === "crouched" ? "CROUCHED · ~4'9\"" : "YOU · 5'7\" HEAD",
      rx + 12,
      headY - 12
    );

    ctx.fillStyle = "#76E694";
    ctx.font = "800 13px 'Futura', 'Avenir Next', sans-serif";
    ctx.fillText(`WAVE LIP · ${this.fmtHt(H)}`, w * 0.64 + 14, lipY - 4);
    ctx.restore();
  }

  /**
   * FIRST-PERSON POCKET VIEW: Tucked inside the pocket of a breaking wave
   * looking down the line toward the open shoulder & horizon.
   * Accurately scales the curling wave wall against your 5'7" eye level.
   */
  drawPovView(ctx, w, h, t) {
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const eyeFt = this.state.stance === "crouched" ? 4.45 : 5.25;
    const period = Math.max(5, Math.min(20, this.state.periodS));
    const isOffshore = this.state.windLabel === "Offshore";
    const bob = Math.sin(t * 2.0) * 3.5;
    const sway = Math.sin(t * 1.1) * 6.0;

    // 1. Untouched blended moonlit Starry Night sky
    this.drawBlendedSky(ctx, w, h, t);

    // 2. Vertical perspective scale (horizon = your eye level!)
    // Zoom smoothly on big waves so even 14–16 ft barrels fit dramatically with sky visible.
    const pxPerFt = Math.max(26, Math.min(h * 0.088, (h * 0.44) / Math.max(5.0, H * 0.85)));
    const horizonY = h * 0.54 + bob;
    const troughY = horizonY + eyeFt * pxPerFt * 0.52;
    const wallTopY = Math.max(h * 0.075, horizonY - (H - eyeFt) * pxPerFt);

    // Steepness & arching barrel reach driven by height + swell period
    const steep = Math.max(0.3, Math.min(1.0, (period - 5) / 11 + H * 0.03));
    const archReach = H <= 2.5 ? w * 0.08 : Math.min(w * 0.54, w * (0.14 + Math.max(0, H - 2.5) * 0.042 * (0.7 + steep * 0.5)));

    // 3. Open ocean horizon beyond the peeling shoulder (right side)
    const farGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    farGrad.addColorStop(0, "#1c5875");
    farGrad.addColorStop(0.5, "#113d57");
    farGrad.addColorStop(1, "#092130");
    ctx.fillStyle = farGrad;
    ctx.fillRect(0, horizonY, w, h - horizonY);

    // Soft moon reflection dancing on the open shoulder ocean
    for (let i = 0; i < 14; i++) {
      const ry = horizonY + 8 + i * 11;
      if (ry > h) break;
      const rx = w * 0.84 + Math.sin(t * 1.8 + i * 1.4) * (16 + i * 2);
      this.drawSoftWash(ctx, rx, ry, 28 + i * 5.5, 4.5, 0, "250, 224, 124", 0.22 - i * 0.01);
    }

    // Distant rolling shoulder vanishing point on the right
    const vpX = w * 0.90;
    const vpY = horizonY + 4;

    // 4. Main concave breaking wave face rising up the LEFT side and peeling right
    // Crest curve helper: x=0 (left next to you) -> x=vpX (open shoulder at horizon)
    const crestYAt = (x) => {
      const u = Math.max(0, Math.min(1, x / vpX));
      const drop = Math.pow(u, 0.72);
      return wallTopY + (vpY - wallTopY) * drop + Math.sin(u * 9 + t * 1.8) * 2.5;
    };

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-20, h + 20);
    ctx.lineTo(-20, wallTopY - 8);
    // Peeling wave crest descending diagonally from left peak to open shoulder
    for (let x = 0; x <= w + 20; x += 18) {
      const y = x <= vpX ? crestYAt(x) : vpY + Math.sin(x * 0.015 + t) * 2;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 20, h + 20);
    ctx.closePath();

    const wg = ctx.createLinearGradient(0, wallTopY, w * 0.65, h);
    wg.addColorStop(0, "#76E694"); // Luminous backlit lip window
    wg.addColorStop(0.22, "#45b2a6");
    wg.addColorStop(0.46, "#3B8EA0");
    wg.addColorStop(0.76, "#134763");
    wg.addColorStop(1, "#081f2e");
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.clip();

    // Deep hollow concave shadow curving inside the pocket on the left
    this.drawSoftWash(ctx, w * 0.14, (wallTopY + troughY) * 0.56, w * 0.28, Math.max(90, (troughY - wallTopY) * 0.55), 0.18, "7, 26, 44", 0.56);

    // Bright translucent mint backlit window near the upper curling lip
    this.drawSoftWash(ctx, w * 0.26, wallTopY + Math.max(48, (troughY - wallTopY) * 0.24), w * 0.34, Math.max(55, (troughY - wallTopY) * 0.26), 0.26, "118, 230, 148", 0.52);

    // Perspective water ribs converging smoothly toward the vanishing point (creates true 3D pocket speed!)
    for (let i = 0; i < 12; i++) {
      const f = i / 11;
      const startX = -20;
      const startY = wallTopY + 14 + f * (h - wallTopY);
      const midX = w * (0.28 + f * 0.14);
      const midY = wallTopY + 26 + f * (h - wallTopY) * 0.84 + Math.sin(t * 2.2 + i) * 6;
      const grad = ctx.createLinearGradient(startX, startY, vpX, vpY + f * 120);
      grad.addColorStop(0, "rgba(255,255,255,0)");
      grad.addColorStop(0.35, i % 2 === 0 ? "rgba(118,230,148,0.18)" : "rgba(220,250,252,0.15)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 10 + f * 14;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(midX, midY, vpX + 40, vpY + f * 180);
      ctx.stroke();
    }

    // Soft speed washes rushing past the foreground bottom edge
    for (let i = 0; i < 9; i++) {
      const fy = horizonY + 45 + i * ((h - horizonY - 25) / 9);
      const drift = ((t * (120 + i * 16)) % (w + 260)) - 130;
      this.drawSoftWash(ctx, w - drift, fy, 110 + i * 18, 10 + i * 1.6, -0.14, i % 2 === 0 ? "225, 250, 252" : "118, 230, 148", 0.14);
    }
    ctx.restore();

    // 5. Arching curling lip / overhead barrel hood throwing forward from the left!
    const lipThickness = Math.max(22, Math.min(110, 18 + H * 6.2));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-20, wallTopY - 12);
    ctx.bezierCurveTo(
      archReach * 0.42, wallTopY - lipThickness * 0.42,
      archReach * 0.88, wallTopY + lipThickness * 0.08,
      archReach, wallTopY + lipThickness * (H >= 5.5 ? 1.15 : 0.65) + Math.sin(t * 2.3) * 4
    );
    ctx.bezierCurveTo(
      archReach * 0.72, wallTopY + lipThickness * (H >= 5.5 ? 0.62 : 0.48),
      archReach * 0.34, wallTopY + lipThickness * 0.32,
      -20, wallTopY + lipThickness * 0.92
    );
    ctx.closePath();

    const lipGrad = ctx.createLinearGradient(0, wallTopY - 20, archReach, wallTopY + lipThickness);
    lipGrad.addColorStop(0, "#195c73");
    lipGrad.addColorStop(0.55, "#3B8EA0");
    lipGrad.addColorStop(0.88, "#76E694");
    lipGrad.addColorStop(1, "rgba(240, 253, 252, 0.92)");
    ctx.fillStyle = lipGrad;
    ctx.globalAlpha = H >= 2.2 ? 0.92 : 0.55;
    ctx.fill();
    ctx.restore();

    // 6. Crashing whitewater foam ball exploding in the left pocket & feathered lip line
    const foamBreakEnd = Math.min(w * 0.72, Math.max(archReach * 1.18, w * 0.42));
    for (let x = -10; x <= foamBreakEnd; x += 26) {
      const f = Math.max(0, Math.min(1, x / foamBreakEnd));
      const cy = x <= archReach ? wallTopY + lipThickness * (0.55 + f * 0.32) : crestYAt(x);
      const r = (1 - f * 0.58) * (20 + H * 2.6);
      const jitter = Math.sin(t * 3.2 + x * 0.05) * 4;
      this.drawSoftWash(ctx, x, cy + jitter, r * 1.35, r * 0.85, -0.2 + f * 0.35, "244, 253, 253", 0.42 * (1 - f * 0.35));
    }

    // Churning whitewater boil in lower-left corner behind the surfer
    for (let i = 0; i < 8; i++) {
      const fx = i * (w * 0.045) - 10 + Math.sin(t * 2.8 + i) * 8;
      const fy = h * 0.56 + (i % 4) * 52 + (H > 6 ? -20 : 20);
      this.drawSoftWash(ctx, fx, fy, 46 + (i % 3) * 24, 26 + (i % 2) * 14, 0.2, "240, 252, 252", 0.38);
    }

    // Offshore wispy mist spray peeling off the top crest
    if (isOffshore || H >= 4.5) {
      const count = isOffshore ? 12 : 6;
      for (let i = 0; i < count; i++) {
        const cycle = (t * 0.58 + i / count) % 1;
        const sx = archReach * (0.25 + (i % 4) * 0.2) - cycle * (isOffshore ? 48 : 20);
        const sy = wallTopY - Math.sin(cycle * Math.PI) * (isOffshore ? 34 : 18);
        this.drawSoftWash(ctx, sx, sy, 22 + cycle * 24, 12 + cycle * 12, -0.35, "238, 250, 252", (1 - cycle) * 0.28);
      }
    }

    // 7. Clean, unclipped scale reference lines showing EXACT wave height vs 5'7" eye line
    if (this.state.showRuler) {
      ctx.save();
      ctx.shadowColor = "rgba(6, 16, 34, 0.88)";
      ctx.shadowBlur = 10;
      ctx.font = "700 12px 'Futura', 'Avenir Next', sans-serif";

      // Golden dashed eye-level horizon line
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = "rgba(249, 214, 92, 0.72)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(w * 0.54, horizonY);
      ctx.lineTo(w - 32, horizonY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.textAlign = "right";
      ctx.fillStyle = "#f9d65c";
      const eyeLabel = this.state.stance === "crouched"
        ? `CROUCHED EYE LINE · ${this.fmtHt(eyeFt)}`
        : `5'7" EYE LINE · ${this.fmtHt(eyeFt)}`;
      ctx.fillText(eyeLabel, w - 34, horizonY - 12);

      // Luminous mint vertical height marker right next to the crest lip
      const markerX = Math.max(46, Math.min(w * 0.52, archReach + 32));
      const labelY = Math.max(96, wallTopY - 14);
      ctx.strokeStyle = "rgba(118, 230, 148, 0.85)";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(markerX, wallTopY);
      ctx.lineTo(markerX, Math.min(h - 90, troughY));
      ctx.stroke();
      ctx.setLineDash([]);

      // Small top tick cap at crest level
      ctx.beginPath();
      ctx.moveTo(markerX - 10, wallTopY);
      ctx.lineTo(markerX + 10, wallTopY);
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.fillStyle = "#76E694";
      ctx.font = "800 13px 'Futura', 'Avenir Next', sans-serif";
      ctx.fillText(`WAVE LIP · ${this.fmtHt(H)}`, markerX + 14, labelY + 12);
      ctx.restore();
    }

    // 8. Foreground surfboard nose angled diagonally down-the-line into the open pocket
    const bx = w * 0.48 + sway;
    const noseX = bx + w * 0.14;
    const noseY = h * 0.72 + bob * 0.5;
    const hw = Math.min(185, w * 0.165);

    ctx.save();
    // Soft spray kicking out from the inside left rail carving the face
    this.drawSoftWash(ctx, bx + hw * 0.12, h * 0.85, hw * 0.9, 28, -0.35, "242, 253, 253", 0.38);
    this.drawSoftWash(ctx, noseX - 10, h * 0.82, hw * 0.55, 18, -0.2, "118, 230, 148", 0.25);

    const bGrad = ctx.createLinearGradient(bx - hw, h, noseX, noseY);
    bGrad.addColorStop(0, "#c8e0e6");
    bGrad.addColorStop(0.55, "#f5fbfc");
    bGrad.addColorStop(1, "#e8f8f3");

    ctx.beginPath();
    ctx.moveTo(bx - hw * 0.92, h + 30);
    ctx.quadraticCurveTo(bx - hw * 0.18, h * 0.77, noseX, noseY);
    ctx.quadraticCurveTo(bx + hw * 0.78, h * 0.82, bx + hw * 0.65, h + 30);
    ctx.closePath();
    ctx.fillStyle = bGrad;
    ctx.fill();

    ctx.save();
    ctx.clip();
    const noseGrad = ctx.createLinearGradient(noseX - 60, noseY, noseX + 10, noseY + 95);
    noseGrad.addColorStop(0, "#76E694");
    noseGrad.addColorStop(0.75, "rgba(118, 230, 148, 0.75)");
    noseGrad.addColorStop(1, "rgba(118, 230, 148, 0)");
    ctx.fillStyle = noseGrad;
    ctx.fillRect(bx - hw, noseY - 12, hw * 3, 110);

    ctx.strokeStyle = "rgba(59, 142, 160, 0.55)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(noseX, noseY);
    ctx.lineTo(bx - hw * 0.16, h + 30);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = "rgba(11, 42, 48, 0.42)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  start() {
    this.resize();
    if (this.rafId) return;
    const loop = (now) => {
      this.draw((now - this.startTime) / 1000);
      this.rafId = requestAnimationFrame(loop);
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
  }
}
