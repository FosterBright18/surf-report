/**
 * Fullscreen 2D Canvas wave visualizer painted in the animated impasto style
 * of Vincent van Gogh's "Starry Night".
 *
 * Every element — swirling sky eddies, glowing crescent moon, spiraling stars,
 * curling ocean face, whitewater spray, surfboard, and anatomically drawn
 * 5'7" surfer — is composed of thick directional oil-paint brushstrokes scaled
 * accurately to live wave height, swell period, wind, and weather conditions.
 *
 * Two views:
 *   - "side" : Side cross-section with a clean foot/meter ruler showing exact
 *              5'7" surfer scale right beside the curling Starry Night wave.
 *   - "pov"  : First-person view from the surfer's eye height looking across
 *              the painted board nose down the line into the rising wave wall.
 */
export class WavePovRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.rafId = null;
    this.startTime = performance.now();

    // Pre-seeded deterministic stroke layers so animation stays silky 60fps
    this.skyStrokes = [];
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
      stance: "standing",    // "standing" (5'7") | "crouched" (~4'10")
      showRuler: true,
      isMetric: false
    };

    this.onResize = () => this.resize();
    window.addEventListener("resize", this.onResize);
  }

  // Deterministic pseudo-random generator for stable hand-painted strokes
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
      this.seedPainting(w, h);
    }
  }

  seedPainting(w, h) {
    const rng = this.mulberry32(188906); // June 1889 — Starry Night!
    this.skyStrokes = [];
    this.stars = [];

    // Iconic Starry Night spiral wind centers
    const eddies = [
      { cx: w * 0.28, cy: h * 0.28, r: Math.min(w, h) * 0.22, dir: 1 },
      { cx: w * 0.56, cy: h * 0.22, r: Math.min(w, h) * 0.17, dir: -1 },
      { cx: w * 0.72, cy: h * 0.36, r: Math.min(w, h) * 0.13, dir: 1 }
    ];

    const skyPalette = [
      "#0d2046",
      "#132c5c",
      "#1b3f75",
      "#23548e",
      "#2c6e96",
      "#3b8ea0", // Exact app blue
      "#52a9b5",
      "#1f3e6e"
    ];

    // Dense directional oil brushstrokes across the sky canvas
    const count = Math.min(1150, Math.round((w * h) / 1050));
    for (let i = 0; i < count; i++) {
      const x = rng() * w;
      const y = rng() * h * 0.86;

      // Swirling flow field influenced by Van Gogh eddies
      let angle = Math.sin(y * 0.012) * 0.28 + Math.cos(x * 0.006) * 0.22;
      let nearEddy = 0;
      for (const e of eddies) {
        const dx = x - e.cx;
        const dy = y - e.cy;
        const d = Math.hypot(dx, dy);
        if (d < e.r * 1.45) {
          const pull = Math.pow(1 - d / (e.r * 1.45), 1.4);
          const tang = Math.atan2(dy, dx) + e.dir * (Math.PI / 2 - 0.12);
          angle = angle * (1 - pull) + tang * pull;
          nearEddy = Math.max(nearEddy, pull);
        }
      }

      const len = 14 + rng() * 26 + nearEddy * 10;
      const thick = 3.2 + rng() * 4.8;
      let color = skyPalette[Math.floor(rng() * skyPalette.length)];
      if (nearEddy > 0.55 && rng() > 0.42) {
        color = rng() > 0.35 ? "#6cc4cb" : "#e8d88e";
      }

      this.skyStrokes.push({
        x,
        y,
        angle,
        len,
        thick,
        color,
        alpha: 0.62 + rng() * 0.32,
        phase: rng() * Math.PI * 2,
        drift: nearEddy * 0.5 + 0.15
      });
    }

    // Luminous Starry Night stars + concentric brush halos
    const starSpots = [
      [0.14, 0.16, 1.15],
      [0.24, 0.11, 0.85],
      [0.37, 0.14, 1.05],
      [0.47, 0.33, 0.9],
      [0.62, 0.12, 1.25],
      [0.74, 0.19, 0.8],
      [0.09, 0.34, 0.95],
      [0.42, 0.23, 0.72],
      [0.69, 0.29, 0.75]
    ];
    for (const [fx, fy, sc] of starSpots) {
      this.stars.push({
        x: w * fx,
        y: h * fy,
        scale: sc,
        phase: rng() * Math.PI * 2
      });
    }
  }

  // Thick oil-paint impasto brushstroke helper
  drawStroke(ctx, x, y, angle, len, thick, color, alpha = 0.85) {
    const hw = len * 0.5;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";

    // Subtle dark under-ridge
    ctx.strokeStyle = "rgba(6, 16, 34, 0.25)";
    ctx.lineWidth = thick + 1.4;
    ctx.beginPath();
    ctx.moveTo(x - cos * hw, y - sin * hw + 1);
    ctx.lineTo(x + cos * hw, y + sin * hw + 1);
    ctx.stroke();

    // Main pigment stroke
    ctx.strokeStyle = color;
    ctx.lineWidth = thick;
    ctx.beginPath();
    ctx.moveTo(x - cos * hw, y - sin * hw);
    ctx.lineTo(x + cos * hw, y + sin * hw);
    ctx.stroke();
    ctx.restore();
  }

  drawStarrySky(ctx, w, h, t) {
    const overcast = this.state.weatherCode >= 3 && this.state.weatherCode <= 49;
    const stormy = this.state.weatherCode >= 50;

    // Rich Van Gogh ultramarine-to-teal underpainting
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.88);
    if (stormy) {
      skyGrad.addColorStop(0, "#0a162c");
      skyGrad.addColorStop(0.55, "#162d4c");
      skyGrad.addColorStop(1, "#2a5568");
    } else if (overcast) {
      skyGrad.addColorStop(0, "#10274a");
      skyGrad.addColorStop(0.6, "#224c75");
      skyGrad.addColorStop(1, "#3b8ea0");
    } else {
      skyGrad.addColorStop(0, "#0b1c40");
      skyGrad.addColorStop(0.45, "#173c73");
      skyGrad.addColorStop(0.82, "#2a6e8c");
      skyGrad.addColorStop(1, "#4aa4b0");
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Paint swirling directional sky strokes (gently pulsing/breathing)
    for (let i = 0; i < this.skyStrokes.length; i++) {
      const s = this.skyStrokes[i];
      const wobble = Math.sin(t * 0.65 + s.phase) * 0.09 * s.drift;
      this.drawStroke(ctx, s.x, s.y, s.angle + wobble, s.len, s.thick, s.color, s.alpha);
    }

    // Glowing Starry Night stars with concentric rotating dashed halos
    const starAlpha = stormy ? 0.35 : overcast ? 0.65 : 1.0;
    for (const st of this.stars) {
      const pulse = 1 + Math.sin(t * 1.4 + st.phase) * 0.08;
      const rCore = 4.2 * st.scale * pulse;

      // Soft warm glow behind halo
      const g = ctx.createRadialGradient(st.x, st.y, 1, st.x, st.y, 34 * st.scale);
      g.addColorStop(0, `rgba(255, 244, 180, ${0.55 * starAlpha})`);
      g.addColorStop(0.45, `rgba(247, 212, 94, ${0.22 * starAlpha})`);
      g.addColorStop(1, "rgba(247, 212, 94, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(st.x, st.y, 34 * st.scale, 0, Math.PI * 2);
      ctx.fill();

      // Concentric impasto brush rings
      for (let ring = 1; ring <= 2; ring++) {
        const rr = (10 + ring * 9) * st.scale;
        const dashes = ring === 1 ? 8 : 12;
        for (let d = 0; d < dashes; d++) {
          const a = (d / dashes) * Math.PI * 2 + t * 0.15 * (ring === 1 ? 1 : -1) + st.phase;
          const sx = st.x + Math.cos(a) * rr;
          const sy = st.y + Math.sin(a) * rr;
          const c = ring === 1 ? "#f7dc6f" : "#c7e4e8";
          this.drawStroke(ctx, sx, sy, a + Math.PI / 2, 7.5 * st.scale, 2.8, c, 0.78 * starAlpha);
        }
      }

      // Bright star center
      ctx.fillStyle = "#fff8d6";
      ctx.globalAlpha = starAlpha;
      ctx.beginPath();
      ctx.arc(st.x, st.y, rCore, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Iconic glowing Golden Crescent Moon (top right)
    const mx = w * 0.855;
    const my = h * 0.19;
    const moonR = Math.min(w, h) * 0.056;

    const mHalo = ctx.createRadialGradient(mx, my, moonR * 0.5, mx, my, moonR * 3.8);
    mHalo.addColorStop(0, "rgba(255, 224, 110, 0.65)");
    mHalo.addColorStop(0.45, "rgba(240, 178, 56, 0.25)");
    mHalo.addColorStop(1, "rgba(240, 178, 56, 0)");
    ctx.fillStyle = mHalo;
    ctx.beginPath();
    ctx.arc(mx, my, moonR * 3.8, 0, Math.PI * 2);
    ctx.fill();

    // Concentric ochre/lemon paint dashes radiating around the moon
    for (let ring = 1; ring <= 3; ring++) {
      const rr = moonR * (1.28 + ring * 0.44);
      const dashes = 10 + ring * 5;
      for (let d = 0; d < dashes; d++) {
        const a = (d / dashes) * Math.PI * 2 + t * 0.06 * (ring % 2 === 0 ? -1 : 1);
        const px = mx + Math.cos(a) * rr;
        const py = my + Math.sin(a) * rr;
        const col = ring === 1 ? "#fae078" : ring === 2 ? "#e8a838" : "#8acfd6";
        this.drawStroke(ctx, px, py, a + Math.PI / 2, 12 + ring * 3, 4.2, col, 0.82 - ring * 0.12);
      }
    }

    // Golden crescent disc
    ctx.save();
    ctx.fillStyle = "#f9d65c";
    ctx.beginPath();
    ctx.arc(mx, my, moonR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#122f5e";
    ctx.beginPath();
    ctx.arc(mx - moonR * 0.34, my - moonR * 0.14, moonR * 0.78, 0, Math.PI * 2);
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
    if (!this.skyStrokes.length) this.seedPainting(w, h);

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    if (this.state.viewMode === "pov") {
      this.drawPovPainting(ctx, w, h, t);
    } else {
      this.drawSideScalePainting(ctx, w, h, t);
    }
  }

  /**
   * SIDE SCALE VIEW: Iconic curling Starry Night wave + hand-drawn 5'7" surfer
   * standing on their board in exact 1:1 height proportion next to the ruler.
   */
  drawSideScalePainting(ctx, w, h, t) {
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const period = Math.max(5, Math.min(20, this.state.periodS));
    const isOffshore = this.state.windLabel === "Offshore";
    const isOnshore = this.state.windLabel.includes("Onshore") || this.state.windLabel.includes("Chop");

    // 1. Living Starry Night Sky
    this.drawStarrySky(ctx, w, h, t);

    // 2. Distant rolling coastal headland silhouette in deep painted indigo
    const groundY = h * 0.855;
    const topMargin = h * 0.14;
    const maxScaleFt = Math.max(8, H + 2.5);
    const pxPerFt = (groundY - topMargin) / maxScaleFt;

    ctx.save();
    ctx.fillStyle = "#0a1a33";
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    for (let x = 0; x <= w; x += 40) {
      const hill = Math.sin(x * 0.0045 + 0.8) * 34 + Math.cos(x * 0.011) * 14 + 42;
      ctx.lineTo(x, groundY - hill - 24);
    }
    ctx.lineTo(w, groundY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 3. The Hero Curling Starry Night Wave Cross-Section (exact height = H ft!)
    const lipY = groundY - H * pxPerFt;
    const steep = Math.max(0.28, Math.min(1.0, (period - 5) / 11 + H * 0.025));
    const curlReach = Math.min(w * 0.22, (28 + H * 13) * steep);
    const lipX = w * 0.61 - curlReach * 0.35;
    const crestX = w * 0.64;
    const sway = Math.sin(t * 1.9) * 3.5;

    // Deep underpainting of the wave body
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-20, h + 20);
    ctx.lineTo(-20, groundY + 4);
    ctx.lineTo(w * 0.22, groundY + 2);
    // Concave glassy transition rising up to the pitching lip
    ctx.bezierCurveTo(
      w * 0.44, groundY,
      w * 0.56, lipY + (groundY - lipY) * 0.42 + sway,
      lipX, lipY + sway
    );
    // Pitching lip curling gracefully toward the left
    ctx.quadraticCurveTo(
      lipX - curlReach * 0.48, lipY + 6 + sway,
      lipX - curlReach * 0.52, lipY + Math.min(68, H * pxPerFt * 0.38) + sway
    );
    // Inner hollow curl curve back to crest
    ctx.quadraticCurveTo(
      lipX - curlReach * 0.08, lipY + Math.min(34, H * pxPerFt * 0.2) + sway,
      crestX, lipY + sway * 0.7
    );
    // Back slope of the wave rolling out toward the right horizon
    ctx.bezierCurveTo(
      w * 0.78, lipY + (groundY - lipY) * 0.22 + sway,
      w * 0.90, groundY - H * pxPerFt * 0.28,
      w + 30, groundY - H * pxPerFt * 0.14
    );
    ctx.lineTo(w + 30, h + 20);
    ctx.closePath();

    const waveGrad = ctx.createLinearGradient(0, lipY, 0, h);
    waveGrad.addColorStop(0, "#76E694"); // Luminous mint backlit lip
    waveGrad.addColorStop(0.18, "#3B8EA0"); // App teal mid-face
    waveGrad.addColorStop(0.58, "#18536e");
    waveGrad.addColorStop(1, "#0b2436");
    ctx.fillStyle = waveGrad;
    ctx.fill();
    ctx.clip();

    // Thick flowing Van Gogh brushstrokes painted right along the rising wave contour!
    const waveStrokeRng = this.mulberry32(7731);
    const waveColors = ["#0d314a", "#174f6c", "#2a758c", "#3B8EA0", "#59c4ad", "#76E694", "#dff7f5"];
    for (let i = 0; i < 480; i++) {
      const fx = waveStrokeRng();
      const fy = waveStrokeRng();
      const sx = fx * (w + 60) - 30;
      const sy = lipY + fy * (h - lipY + 20);

      // Flow angle sweeps UP the face near the pocket and flattens in the trough
      const pocketDist = Math.abs(sx - w * 0.56) / (w * 0.26);
      const lift = Math.max(0, 1 - pocketDist) * (1 - fy * 0.7);
      const angle =
        sx < crestX
          ? -0.05 - lift * 0.98 + Math.sin(t * 2.1 + sx * 0.02 + sy * 0.03) * 0.06
          : 0.25 + (1 - fy) * 0.28 + Math.sin(t * 1.8 + sx * 0.02) * 0.05;

      const cIdx = Math.min(
        waveColors.length - 1,
        Math.max(0, Math.floor((1 - fy) * 5.6 + (waveStrokeRng() - 0.35) * 1.9))
      );
      const driftX = (t * (isOnshore ? 26 : 16) + i * 7) % 18;
      this.drawStroke(
        ctx,
        sx - driftX * 0.3,
        sy + sway * 0.5,
        angle,
        18 + waveStrokeRng() * 26,
        3.6 + waveStrokeRng() * 4.5,
        waveColors[cIdx],
        0.78
      );
    }

    // Moonlit golden reflection strokes dancing on the foreground trough
    const reflectX = w * 0.78;
    for (let i = 0; i < 24; i++) {
      const ry = groundY + 12 + i * 4.8;
      if (ry > h - 6) break;
      const rx = reflectX + Math.sin(t * 2.4 + i * 1.7) * (24 + i * 2.2);
      this.drawStroke(ctx, rx, ry, Math.sin(t + i) * 0.05, 18 + (i % 4) * 12, 3.2, i % 3 === 0 ? "#fae078" : "#76E694", 0.5);
    }
    ctx.restore();

    // 4. Painterly swirling foam & curling lip claws (Starry Night × Great Wave vibe!)
    const curlTipX = lipX - curlReach * 0.45;
    const curlTipY = lipY + Math.min(46, H * pxPerFt * 0.28) + sway;
    const foamCount = Math.min(34, Math.round(14 + H * 1.5));
    for (let i = 0; i < foamCount; i++) {
      const frac = i / foamCount;
      const fx = crestX - frac * (crestX - curlTipX) + Math.sin(t * 3 + i) * 4;
      const fy = lipY + Math.pow(frac, 1.55) * (curlTipY - lipY) + Math.cos(t * 2.7 + i * 1.3) * 4 + sway;
      const col = i % 3 === 0 ? "#76E694" : i % 4 === 0 ? "#f7ebaa" : "#f4fbfc";
      const ang = -0.3 - frac * 1.6 + Math.sin(t * 2.2 + i) * 0.2;
      this.drawStroke(ctx, fx, fy, ang, 14 + (i % 5) * 4, 4.5 + (i % 3) * 2.2, col, 0.88);
    }

    // Offshore feathered wind spray wisps curling back off the lip
    if (isOffshore || H >= 5) {
      const sprayCount = isOffshore ? 16 : 8;
      for (let i = 0; i < sprayCount; i++) {
        const cycle = (t * 0.65 + i / sprayCount) % 1;
        const sx = lipX + cycle * (isOffshore ? 85 : 40) - (isOffshore ? 0 : 12);
        const sy = lipY - Math.sin(cycle * Math.PI) * (isOffshore ? 36 : 16) + sway;
        this.drawStroke(ctx, sx, sy, -0.35 - cycle * 0.3, 14 + cycle * 12, 3.0, "#eef9fb", (1 - cycle) * 0.65);
      }
    }

    // Foreground water surface ripple strokes along the trough
    for (let i = 0; i < 42; i++) {
      const rx = (i / 42) * (w + 40) - 20;
      const ry = groundY + 4 + (i % 4) * 5 + Math.sin(t * 2 + i) * 2;
      const c = i % 5 === 0 ? "#76E694" : i % 3 === 0 ? "#f0fafa" : "#3B8EA0";
      this.drawStroke(ctx, rx, ry, Math.sin(t * 1.6 + i) * 0.06, 26 + (i % 3) * 14, 3.4, c, 0.68);
    }

    // 5. Hand-Painted, Anatomically Proportioned 5'7" Surfer & Shortboard
    const surferX = w * 0.34;
    const boardY = groundY - 3 + Math.sin(t * 2.0) * 2.5;
    this.drawPaintedSurferAndBoard(ctx, surferX, boardY, pxPerFt, this.state.stance === "crouched", t);

    // 6. Clean, minimalist hand-painted Scale Ruler (NO pill boxes!)
    if (this.state.showRuler) {
      this.drawCleanRuler(ctx, w, h, groundY, topMargin, pxPerFt, maxScaleFt, H, lipY + sway, surferX, boardY);
    }
  }

  /**
   * Draws an expressive, anatomically proportioned, hand-painted 5'7" surfer
   * standing on a curved 6'0" shortboard with glowing Starry Night rim highlights.
   */
  drawPaintedSurferAndBoard(ctx, cx, boardY, pxPerFt, crouched, t) {
    const surferFt = crouched ? 4.78 : 5.583; // Exact 5'7" standing!
    const totalH = surferFt * pxPerFt;
    const s = totalH / 220; // Normalized design unit (~220px at base scale)
    const breathe = Math.sin(t * 2.1) * 1.8 * s;

    ctx.save();
    ctx.translate(cx, boardY);
    ctx.rotate(-0.04 + Math.sin(t * 1.6) * 0.015);

    // Water wake & moonlit reflection strokes beneath the board
    this.drawStroke(ctx, -18 * s, 8 * s, 0.03, 120 * s, 7 * s, "rgba(118,230,148,0.45)", 0.65);
    this.drawStroke(ctx, -45 * s, 11 * s, 0.14, 58 * s, 5 * s, "#f2fafb", 0.72);

    // --- Sculpted 6'0" Shortboard ---
    const bLen = Math.max(96, 6.0 * pxPerFt * 0.96);
    const bh = Math.max(6, 7.5 * s);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-bLen * 0.52, -bh * 0.25);
    ctx.quadraticCurveTo(0, bh * 0.9, bLen * 0.52, -bh * 1.55); // Upturned nose rocker
    ctx.quadraticCurveTo(bLen * 0.12, -bh * 0.2, -bLen * 0.52, -bh * 0.25);
    ctx.closePath();
    ctx.fillStyle = "#f4fbfc";
    ctx.fill();

    // Mint deck accent stripe
    ctx.strokeStyle = "#76E694";
    ctx.lineWidth = Math.max(2.5, 4.5 * s);
    ctx.beginPath();
    ctx.moveTo(bLen * 0.1, -bh * 0.25);
    ctx.quadraticCurveTo(bLen * 0.34, -bh * 0.5, bLen * 0.49, -bh * 1.38);
    ctx.stroke();

    // Tail traction pad + outline
    ctx.fillStyle = "#0b2a30";
    ctx.fillRect(-bLen * 0.45, -bh * 0.38, bLen * 0.18, bh * 0.38);
    ctx.strokeStyle = "#0b2a30";
    ctx.lineWidth = Math.max(1.5, 2.2 * s);
    ctx.beginPath();
    ctx.moveTo(-bLen * 0.52, -bh * 0.25);
    ctx.quadraticCurveTo(0, bh * 0.9, bLen * 0.52, -bh * 1.55);
    ctx.stroke();

    // Thruster fin peeking under tail
    ctx.fillStyle = "#0b2a30";
    ctx.beginPath();
    ctx.moveTo(-bLen * 0.36, bh * 0.32);
    ctx.lineTo(-bLen * 0.42, bh * 1.9);
    ctx.lineTo(-bLen * 0.26, bh * 0.38);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // --- Anatomically Proportioned Painted Surfer ---
    ctx.save();
    ctx.translate(0, -bh * 0.2);

    const suitFill = "#0d2238";
    const suitMid = "#225c73";
    const rimGold = "#f7dc6f";
    const rimMint = "#76E694";

    // Helper for tapered organic limb shape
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
      // Dynamic bottom-turn / barrel crouch
      // Back leg
      limb(-20 * s, -4 * s, -32 * s, -48 * s, 6.2 * s, 9.5 * s, suitFill);
      limb(-32 * s, -48 * s, -12 * s, -94 * s, 9.8 * s, 12.8 * s, suitFill);
      // Front leg
      limb(22 * s, -4 * s, 32 * s, -52 * s, 6.2 * s, 9.5 * s, suitFill);
      limb(32 * s, -52 * s, 6 * s, -96 * s, 9.8 * s, 12.8 * s, suitMid);
      // Torso leaning forward into the wave
      ctx.beginPath();
      ctx.moveTo(-14 * s, -88 * s);
      ctx.quadraticCurveTo(-18 * s, -138 * s, -2 * s, -168 * s + breathe);
      ctx.lineTo(24 * s, -162 * s + breathe);
      ctx.quadraticCurveTo(22 * s, -126 * s, 16 * s, -90 * s);
      ctx.closePath();
      ctx.fillStyle = suitFill;
      ctx.fill();

      // Teal wetsuit chest panel
      ctx.fillStyle = "#3B8EA0";
      ctx.beginPath();
      ctx.moveTo(-4 * s, -160 * s + breathe);
      ctx.lineTo(21 * s, -158 * s + breathe);
      ctx.lineTo(14 * s, -118 * s);
      ctx.lineTo(-2 * s, -122 * s);
      ctx.closePath();
      ctx.fill();

      // Back arm trailing for balance
      limb(-6 * s, -156 * s + breathe, -44 * s, -136 * s + breathe, 8.2 * s, 6.2 * s, suitFill);
      limb(-44 * s, -136 * s + breathe, -68 * s, -122 * s + breathe, 5.8 * s, 4.4 * s, suitFill);
      // Front arm pointing smoothly toward the curling wave face
      limb(18 * s, -154 * s + breathe, 52 * s, -142 * s + breathe, 8.2 * s, 6.2 * s, suitMid);
      limb(52 * s, -142 * s + breathe, 82 * s, -150 * s + breathe, 5.8 * s, 4.2 * s, "#d9a982");

      // Head & flowing hair silhouette
      ctx.fillStyle = "#d9a982";
      ctx.beginPath();
      ctx.ellipse(18 * s, -192 * s + breathe, 13.5 * s, 16 * s, 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#141d2e";
      ctx.beginPath();
      ctx.ellipse(13 * s, -198 * s + breathe, 15.5 * s, 12.5 * s, 0.08, Math.PI * 0.92, Math.PI * 2.08);
      ctx.fill();

      // Golden Starry Night moonlight rim stroke along surfer's back & shoulder
      this.drawStroke(ctx, -10 * s, -132 * s + breathe, -1.28, 52 * s, 3.0 * s, rimGold, 0.8);
      this.drawStroke(ctx, 22 * s, -206 * s + breathe, 0.25, 22 * s, 2.5 * s, rimMint, 0.85);
    } else {
      // Natural athletic standing trim stance (EXACT 5'7"!)
      // Back leg (relaxed slight bend)
      limb(-18 * s, -3 * s, -22 * s, -54 * s, 6.0 * s, 9.2 * s, suitFill);
      limb(-22 * s, -54 * s, -9 * s, -112 * s, 9.5 * s, 12.5 * s, suitFill);
      // Front leg
      limb(18 * s, -3 * s, 21 * s, -54 * s, 6.0 * s, 9.2 * s, suitFill);
      limb(21 * s, -54 * s, 9 * s, -112 * s, 9.5 * s, 12.5 * s, suitMid);

      // Feet grounded naturally on the wax
      ctx.fillStyle = "#d9a982";
      ctx.beginPath();
      ctx.ellipse(-14 * s, -2.5 * s, 10 * s, 3.8 * s, 0, 0, Math.PI * 2);
      ctx.ellipse(22 * s, -2.5 * s, 10.5 * s, 3.8 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // Athletic tapered torso
      ctx.beginPath();
      ctx.moveTo(-16 * s, -106 * s);
      ctx.quadraticCurveTo(-20 * s, -148 * s, -22 * s, -176 * s + breathe);
      ctx.lineTo(22 * s, -176 * s + breathe);
      ctx.quadraticCurveTo(20 * s, -148 * s, 16 * s, -106 * s);
      ctx.closePath();
      ctx.fillStyle = suitFill;
      ctx.fill();

      // Wetsuit teal panel & mint collar line (matches app brand!)
      ctx.fillStyle = "#3B8EA0";
      ctx.beginPath();
      ctx.moveTo(-18 * s, -174 * s + breathe);
      ctx.lineTo(18 * s, -174 * s + breathe);
      ctx.lineTo(12 * s, -138 * s);
      ctx.lineTo(-10 * s, -138 * s);
      ctx.closePath();
      ctx.fill();
      this.drawStroke(ctx, 0, -176 * s + breathe, 0, 32 * s, 3.5 * s, rimMint, 0.9);

      // Balanced surf arms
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

      // Neck & sculpted head (top reaches exact y = -220 * s => exact 5'7"!)
      ctx.fillStyle = "#d9a982";
      ctx.fillRect(-5.5 * s, -189 * s + breathe, 11 * s, 15 * s);
      ctx.beginPath();
      ctx.ellipse(3 * s, -203 * s + breathe, 13 * s, 16.5 * s, 0.08, 0, Math.PI * 2);
      ctx.fill();

      // Painterly windswept hair cap
      ctx.fillStyle = "#161f30";
      ctx.beginPath();
      ctx.ellipse(-1 * s, -209 * s + breathe, 15.5 * s, 12.5 * s, -0.08, Math.PI * 0.85, Math.PI * 2.15);
      ctx.fill();

      // Golden crescent-moon rim highlights along shoulder, head, and thigh
      this.drawStroke(ctx, 21 * s, -155 * s + breathe, -1.45, 34 * s, 2.8 * s, rimGold, 0.78);
      this.drawStroke(ctx, 8 * s, -216 * s + breathe, 0.35, 18 * s, 2.5 * s, rimGold, 0.85);
      this.drawStroke(ctx, 18 * s, -84 * s, -1.48, 38 * s, 2.4 * s, rimMint, 0.55);
    }

    ctx.restore();
    ctx.restore();
  }

  /**
   * Minimal, elegant ruler drawn directly on the canvas — NO stacked pill boxes!
   */
  drawCleanRuler(ctx, w, h, groundY, topMargin, pxPerFt, maxScaleFt, H, lipY, surferX, boardY) {
    const rx = Math.max(58, w * 0.075);
    const headFt = this.state.stance === "crouched" ? 4.78 : 5.583;
    const headY = boardY - headFt * pxPerFt;

    ctx.save();
    // Soft vertical ruler line
    ctx.strokeStyle = "rgba(255, 246, 204, 0.55)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(rx, groundY);
    ctx.lineTo(rx, topMargin - 10);
    ctx.stroke();

    // Crisp ticks and bare readable numerals
    ctx.font = "700 12px 'Futura', 'Avenir Next', sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const step = maxScaleFt > 14 ? 2 : 1;
    for (let ft = 0; ft <= Math.ceil(maxScaleFt); ft += step) {
      const y = groundY - ft * pxPerFt;
      if (y < topMargin - 14) continue;
      ctx.strokeStyle = "rgba(255, 246, 204, 0.45)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(rx - 6, y);
      ctx.lineTo(rx + 6, y);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 248, 220, 0.9)";
      const lbl = this.state.isMetric ? `${(ft * 0.3048).toFixed(1)}m` : `${ft} ft`;
      ctx.fillText(lbl, rx - 12, y);
    }

    // Subtle dashed horizontal line at surfer's exact 5'7" head height
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = "rgba(249, 214, 92, 0.72)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rx, headY);
    ctx.lineTo(Math.min(w - 40, surferX + 190), headY);
    ctx.stroke();

    // Luminous mint line at exact live Wave Lip height
    ctx.strokeStyle = "rgba(118, 230, 148, 0.85)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(rx, lipY);
    ctx.lineTo(w * 0.64, lipY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Clean bare typography labels with subtle halo
    ctx.textAlign = "left";
    ctx.shadowColor = "rgba(6, 16, 34, 0.85)";
    ctx.shadowBlur = 8;

    ctx.fillStyle = "#f9d65c";
    ctx.fillText(
      this.state.stance === "crouched" ? "CROUCHED · ~4'9\"" : "YOU · 5'7\" HEAD",
      rx + 12,
      headY - 12
    );

    ctx.fillStyle = "#76E694";
    ctx.font = "800 13px 'Futura', 'Avenir Next', sans-serif";
    ctx.fillText(
      `WAVE LIP · ${this.fmtHt(H)}`,
      w * 0.64 + 14,
      lipY - 4
    );

    ctx.restore();
  }

  /**
   * FIRST-PERSON POV VIEW: Looking across the painted surfboard nose straight
   * into the swirling Starry Night wave wall scaled to your 5'7" eye level.
   */
  drawPovPainting(ctx, w, h, t) {
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const eyeFt = this.state.stance === "crouched" ? 4.45 : 5.25;
    const bob = Math.sin(t * 2.1) * 4.5;
    const sway = Math.sin(t * 1.15) * 7;

    // 1. Starry Night sky
    this.drawStarrySky(ctx, w, h, t);

    // 2. Vertical eye-level horizon scaling
    const pxPerFt = Math.max(24, Math.min(h * 0.088, (h * 0.56) / Math.max(6.2, H * 0.85)));
    const horizonY = h * 0.52 + bob;
    const rawCrestY = horizonY - (H - eyeFt) * pxPerFt;
    const crestY = Math.max(h * 0.08, Math.min(h * 0.78, rawCrestY));

    // Distant ocean band
    ctx.fillStyle = "#10324d";
    ctx.fillRect(0, horizonY, w, h - horizonY);

    // Sweeping peeling painted wave wall
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-40, h + 40);
    ctx.lineTo(-40, crestY + h * 0.08);
    for (let x = -40; x <= w + 40; x += 24) {
      const nx = x / w;
      const shoulder = Math.pow(Math.max(0, (nx - 0.1) / 0.92), 1.4) * (h * 0.42 + (eyeFt - H) * pxPerFt * -0.2);
      const y = Math.min(horizonY + 34, crestY + shoulder + Math.sin(nx * 10 + t * 2.0) * 3.5);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 40, h + 40);
    ctx.closePath();

    const wg = ctx.createLinearGradient(0, crestY, 0, h);
    wg.addColorStop(0, "#76E694");
    wg.addColorStop(0.22, "#3B8EA0");
    wg.addColorStop(0.68, "#144963");
    wg.addColorStop(1, "#092130");
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.clip();

    // Directional impasto brushstrokes sweeping diagonally down the line
    const rng = this.mulberry32(9904);
    const cols = ["#0e354d", "#1e6178", "#3B8EA0", "#63cfa9", "#76E694", "#f1fafb"];
    for (let i = 0; i < 420; i++) {
      const sx = rng() * w;
      const sy = crestY + rng() * (h - crestY + 30);
      const drift = (t * 68 + i * 23) % (w + 160) - 80;
      const px = (sx + drift) % (w + 80) - 40;
      const frac = Math.max(0, Math.min(1, (sy - crestY) / Math.max(1, h - crestY)));
      const ci = Math.min(cols.length - 1, Math.max(0, Math.floor((1 - frac) * 4.5 + rng() * 1.4)));
      this.drawStroke(ctx, px, sy, 0.22 - frac * 0.14, 24 + rng() * 34, 4.2 + rng() * 4.5, cols[ci], 0.78);
    }
    ctx.restore();

    // Swirling whitewater lip line along crest
    for (let x = -20; x <= w * 0.65; x += 18) {
      const nx = Math.max(0, x / w);
      const shoulder = Math.pow(Math.max(0, (nx - 0.1) / 0.92), 1.4) * (h * 0.42 + (eyeFt - H) * pxPerFt * -0.2);
      const ly = Math.min(horizonY + 32, crestY + shoulder + Math.sin(nx * 10 + t * 2.0) * 3.5);
      const col = x % 36 === 0 ? "#76E694" : "#f6fcfd";
      this.drawStroke(ctx, x, ly, -0.35 + Math.sin(t * 2 + x) * 0.2, 22, 5.2, col, 0.85);
    }

    // Minimalist eye-level horizon & lip guide lines
    ctx.save();
    ctx.shadowColor = "rgba(6, 16, 34, 0.85)";
    ctx.shadowBlur = 8;
    ctx.font = "700 12px 'Futura', 'Avenir Next', sans-serif";

    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = "rgba(249, 214, 92, 0.7)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(28, horizonY);
    ctx.lineTo(w - 28, horizonY);
    ctx.stroke();

    ctx.textAlign = "right";
    ctx.fillStyle = "#f9d65c";
    ctx.fillText(`YOUR EYE LINE · ${this.fmtHt(eyeFt)}`, w - 34, horizonY - 12);

    ctx.strokeStyle = "#76E694";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(28, crestY);
    ctx.lineTo(190, crestY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = "left";
    ctx.fillStyle = "#76E694";
    ctx.fillText(`WAVE LIP · ${this.fmtHt(H)}`, 32, Math.max(88, crestY - 12));
    ctx.restore();

    // Hand-painted foreground surfboard nose
    const bx = w * 0.5 + sway;
    const noseX = bx + w * 0.05;
    const noseY = h * 0.72 + bob * 0.45;
    const hw = Math.min(180, w * 0.16);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(bx - hw, h + 30);
    ctx.quadraticCurveTo(noseX - hw * 0.45, h * 0.79, noseX, noseY);
    ctx.quadraticCurveTo(noseX + hw * 0.45, h * 0.79, bx + hw, h + 30);
    ctx.closePath();
    ctx.fillStyle = "#f2fafb";
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = "#76E694";
    ctx.fillRect(bx - hw, noseY - 10, hw * 2, 78);
    this.drawStroke(ctx, noseX, h * 0.88, Math.atan2(h + 30 - noseY, bx - noseX), h * 0.34, 4, "#3B8EA0", 0.85);
    ctx.restore();
    ctx.strokeStyle = "#0b2a30";
    ctx.lineWidth = 3;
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
