/**
 * Fullscreen interactive HTML5 Canvas visualizer showing what the current wave
 * actually looks like when standing on your surfboard at 5'7" (67 in / 1.70 m).
 *
 * Supports two modes:
 *   1. "pov"  — First-person on-the-board perspective looking down the line
 *               toward the approaching/pitching wave face & horizon.
 *   2. "side" — Accurate side cross-section scale diagram with a 5'7" surfer
 *               silhouette standing beside a live foot/meter ruler.
 */
export class WavePovRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.rafId = null;
    this.startTime = performance.now();

    this.state = {
      spotName: "Melbourne Shores",
      region: "Florida",
      waveHeightFt: 3.5,
      periodS: 12,
      windMph: 8,
      windLabel: "Offshore",
      waterTempF: 74,
      weatherCode: 1,
      viewMode: "pov",      // "pov" | "side"
      stance: "standing",   // "standing" (5'3" eyes) | "crouched" (4'6" eyes)
      isMetric: false
    };

    this.onResize = () => this.resize();
    window.addEventListener("resize", this.onResize);
  }

  updateState(partial) {
    Object.assign(this.state, partial);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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

  getPalette() {
    const { waterTempF, weatherCode } = this.state;
    const overcast = weatherCode >= 3 && weatherCode <= 49;
    const stormy = weatherCode >= 50;

    if (stormy) {
      return {
        skyTop: "#243b4a",
        skyBot: "#5c7684",
        sunColor: "rgba(255,255,255,0.22)",
        oceanFar: "#1e4454",
        waveDeep: "#143742",
        waveMid: "#235f6d",
        waveLip: "#5aa5a9",
        foam: "#eaf4f5"
      };
    }

    if (overcast) {
      return {
        skyTop: "#6d8c9a",
        skyBot: "#b7ccd4",
        sunColor: "rgba(255,255,255,0.45)",
        oceanFar: "#275f70",
        waveDeep: "#1a4d5c",
        waveMid: "#2d7b89",
        waveLip: "#72cbb8",
        foam: "#f3f9fa"
      };
    }

    // Warm tropical water (Florida / Hawaii) vs cooler Pacific / Atlantic
    if (waterTempF >= 72) {
      return {
        skyTop: "#247999",
        skyBot: "#9be0ec",
        sunColor: "rgba(255,248,214,0.92)",
        oceanFar: "#1c6f85",
        waveDeep: "#0e4d5f",
        waveMid: "#1e8b98",
        waveLip: "#76e694",
        foam: "#f7fffb"
      };
    }

    return {
      skyTop: "#1f5f7d",
      skyBot: "#8ec6d6",
      sunColor: "rgba(255,245,212,0.88)",
      oceanFar: "#1a566b",
      waveDeep: "#0e3b4a",
      waveMid: "#266e80",
      waveLip: "#68c9a8",
      foam: "#f1fbfb"
    };
  }

  fmtHt(ft) {
    if (this.state.isMetric) return `${(ft * 0.3048).toFixed(1)} m`;
    return `${ft.toFixed(1)} ft`;
  }

  draw(t) {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    if (!w || !h) return;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    if (this.state.viewMode === "side") {
      this.drawSideProfile(ctx, w, h, t);
    } else {
      this.drawFirstPersonPOV(ctx, w, h, t);
    }
  }

  /**
   * FIRST-PERSON VIEW: Standing on your surfboard at 5'7" looking at the wave.
   */
  drawFirstPersonPOV(ctx, w, h, t) {
    const pal = this.getPalette();
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const eyeFt = this.state.stance === "crouched" ? 4.45 : 5.25; // 5'7" total -> ~5'3" eyes standing, ~4'5" crouched
    const headTopFt = this.state.stance === "crouched" ? 4.85 : 5.58;
    const period = Math.max(5, Math.min(20, this.state.periodS));
    const windLabel = this.state.windLabel;
    const isGlassy = windLabel === "Glassy";
    const isOffshore = windLabel === "Offshore";
    const isOnshore = windLabel.includes("Onshore") || windLabel.includes("Chop");

    // Subtle surfer balance sway
    const swayX = Math.sin(t * 1.15) * 8;
    const bobY = Math.sin(t * 2.1) * 4.5 + Math.cos(t * 1.3) * 2;
    const tiltRad = Math.sin(t * 0.9) * 0.012;

    // Camera vertical mapping: horizon sits at eyeFt height
    // At big wave heights, we smoothly zoom back slightly so even 14ft waves fit with sky above
    const pxPerFt = Math.max(24, Math.min(h * 0.088, (h * 0.56) / Math.max(6.2, H * 0.85)));
    const horizonY = h * 0.52 + bobY;

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(tiltRad);
    ctx.translate(-w / 2, -h / 2);

    // 1. SKY
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY + 80);
    skyGrad.addColorStop(0, pal.skyTop);
    skyGrad.addColorStop(1, pal.skyBot);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-40, -40, w + 80, horizonY + 140);

    // Sun & soft halo
    const sunX = w * 0.72 + swayX * 0.25;
    const sunY = Math.min(horizonY - 40, h * 0.22);
    const halo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, h * 0.34);
    halo.addColorStop(0, pal.sunColor);
    halo.addColorStop(0.18, "rgba(255,248,214,0.35)");
    halo.addColorStop(1, "rgba(255,248,214,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, horizonY + 60);

    // Distant soft clouds
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    for (let i = 0; i < 4; i++) {
      const cx = ((i * w * 0.31 + t * (4 + i * 1.4)) % (w + 260)) - 130;
      const cy = h * (0.12 + (i % 2) * 0.08);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 85 + i * 18, 16 + (i % 2) * 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. DISTANT OPEN OCEAN BEHIND THE WAVE
    const farOceanGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    farOceanGrad.addColorStop(0, pal.oceanFar);
    farOceanGrad.addColorStop(1, pal.waveDeep);
    ctx.fillStyle = farOceanGrad;
    ctx.fillRect(-40, horizonY, w + 80, h - horizonY + 60);

    // 3. APPROACHING / PITCHING WAVE FACE (Scaled strictly relative to eyeFt!)
    const crestOffsetPx = (H - eyeFt) * pxPerFt;
    const rawCrestY = horizonY - crestOffsetPx;
    const crestY = Math.max(h * 0.055, Math.min(h * 0.80, rawCrestY));
    const troughY = Math.min(h * 0.94, horizonY + eyeFt * pxPerFt * 0.56);

    // Steepness based on swell period & wave height
    const steepness = Math.max(0.25, Math.min(1, (period - 5) / 11 + H * 0.025));
    const barrelFactor = H >= 5.5 ? Math.min(1, (H - 4.5) / 6.5) * steepness : 0;

    // Back wave silhouette + shoulder peeling diagonally down the line
    ctx.beginPath();
    ctx.moveTo(-60, h + 60);
    ctx.lineTo(-60, crestY + h * 0.14);
    for (let x = -60; x <= w + 60; x += 20) {
      const nx = x / w;
      // Right-hander peeling view: high pitching peak on left/center sloping down toward shoulder on right
      const shoulderDrop = Math.pow(Math.max(0, (nx - 0.12) / 0.92), 1.45) * (crestOffsetPx + eyeFt * pxPerFt * 0.55) * 0.62;
      const organicRipple = Math.sin(nx * 9 + t * 2.1) * (isOnshore ? 7 : 3) + Math.cos(nx * 18 - t * 3.1) * (isOnshore ? 4 : 1.2);
      const y = crestY + shoulderDrop + organicRipple;
      ctx.lineTo(x, Math.min(horizonY + 38, y));
    }
    ctx.lineTo(w + 60, h + 60);
    ctx.closePath();

    const wallGrad = ctx.createLinearGradient(0, crestY, 0, troughY);
    wallGrad.addColorStop(0, pal.waveLip);
    wallGrad.addColorStop(0.28, pal.waveMid);
    wallGrad.addColorStop(0.75, pal.waveDeep);
    wallGrad.addColorStop(1, "#082933");
    ctx.fillStyle = wallGrad;
    ctx.fill();

    // Translucent sunlit lip glow right under the crest
    const lipGlow = ctx.createLinearGradient(0, crestY, 0, crestY + Math.max(40, (troughY - crestY) * 0.34));
    lipGlow.addColorStop(0, "rgba(118, 230, 148, 0.58)");
    lipGlow.addColorStop(0.5, "rgba(59, 142, 160, 0.18)");
    lipGlow.addColorStop(1, "rgba(14, 77, 95, 0)");
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-60, crestY + h * 0.14);
    for (let x = -60; x <= w + 60; x += 20) {
      const nx = x / w;
      const shoulderDrop = Math.pow(Math.max(0, (nx - 0.12) / 0.92), 1.45) * (crestOffsetPx + eyeFt * pxPerFt * 0.55) * 0.62;
      const organicRipple = Math.sin(nx * 9 + t * 2.1) * (isOnshore ? 7 : 3);
      ctx.lineTo(x, Math.min(horizonY + 38, crestY + shoulderDrop + organicRipple));
    }
    ctx.lineTo(w + 60, crestY + (troughY - crestY) * 0.55);
    ctx.lineTo(-60, crestY + (troughY - crestY) * 0.55);
    ctx.closePath();
    ctx.fillStyle = lipGlow;
    ctx.fill();
    ctx.restore();

    // Glossy face lines rushing past (speed streaks along wave face)
    const numStreaks = isGlassy ? 12 : isOnshore ? 22 : 16;
    ctx.save();
    for (let i = 0; i < numStreaks; i++) {
      const frac = i / numStreaks;
      const sy = crestY + 18 + frac * (h - crestY - 10);
      const drift = ((t * (120 + i * 16)) % (w + 180)) - 90;
      ctx.strokeStyle = isGlassy
        ? `rgba(255,255,255,${0.12 + (1 - frac) * 0.14})`
        : isOnshore
          ? `rgba(235,248,250,${0.18 + (1 - frac) * 0.16})`
          : `rgba(255,255,255,${0.09 + (1 - frac) * 0.12})`;
      ctx.lineWidth = isOnshore ? 2.4 : 1.4;
      ctx.beginPath();
      ctx.moveTo(drift, sy);
      ctx.quadraticCurveTo(drift + 55, sy + Math.sin(t * 2 + i) * 5, drift + 125 + frac * 65, sy - 6);
      ctx.stroke();
    }
    ctx.restore();

    // Hollow overhead curling arch when wave is overhead+ and long-period
    if (barrelFactor > 0.08) {
      ctx.save();
      const lipReachX = w * (0.28 + barrelFactor * 0.24);
      const archGrad = ctx.createLinearGradient(0, 0, lipReachX, h * 0.35);
      archGrad.addColorStop(0, pal.waveDeep);
      archGrad.addColorStop(0.65, pal.waveMid);
      archGrad.addColorStop(1, pal.waveLip);
      ctx.fillStyle = archGrad;
      ctx.globalAlpha = Math.min(0.92, barrelFactor * 0.95);
      ctx.beginPath();
      ctx.moveTo(-40, crestY + h * 0.15);
      ctx.quadraticCurveTo(w * 0.04, -30 + crestY * 0.4, lipReachX, crestY + 26 + barrelFactor * 22);
      ctx.quadraticCurveTo(w * 0.16, crestY + 55, -40, crestY + h * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 4. WHITEWATER CREST, PITCHING LIP & OFFSHORE SPRAY
    ctx.save();
    for (let x = -40; x <= w * 0.68; x += 12) {
      const nx = Math.max(0, x / w);
      const shoulderDrop = Math.pow(Math.max(0, (nx - 0.12) / 0.92), 1.45) * (crestOffsetPx + eyeFt * pxPerFt * 0.55) * 0.62;
      const ly = Math.min(horizonY + 34, crestY + shoulderDrop + Math.sin(nx * 14 + t * 2.5) * 3);
      const intensity = Math.max(0, 1 - nx / 0.68);

      // Foamy lip edge
      const rad = (isOnshore ? 11 : 7) * intensity + 3;
      ctx.fillStyle = `rgba(247, 255, 251, ${0.42 + intensity * 0.48})`;
      ctx.beginPath();
      ctx.arc(x, ly + 2, rad + Math.sin(t * 7 + x * 0.08) * 2, 0, Math.PI * 2);
      ctx.fill();

      // Crisp offshore spray plumes feathering back into the wind
      if (isOffshore && intensity > 0.2 && x % 24 === 0) {
        const sprayLen = (18 + Math.min(34, this.state.windMph * 2.1)) * intensity;
        const grad = ctx.createLinearGradient(x, ly, x - sprayLen * 0.65, ly - sprayLen);
        grad.addColorStop(0, "rgba(255,255,255,0.68)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 4 * intensity;
        ctx.beginPath();
        ctx.moveTo(x, ly);
        ctx.lineTo(x - sprayLen * 0.55 + Math.sin(t * 5 + x) * 4, ly - sprayLen);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Boiling whitewash trailing behind/left
    ctx.save();
    for (let i = 0; i < 20; i++) {
      const fx = (i / 20) * w * 0.42 - 15 + Math.sin(t * 4 + i * 2) * 8;
      const fy = crestY + (i % 5) * 18 + (troughY - crestY) * 0.52;
      const r = 16 + (i % 4) * 10;
      ctx.fillStyle = `rgba(245, 255, 252, ${0.22 + (1 - i / 20) * 0.35})`;
      ctx.beginPath();
      ctx.ellipse(fx, Math.min(h - 20, fy), r * 1.9, r * 0.58, 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 5. SUBTLE 5'7" EYE-LEVEL & WAVE LIP REFERENCE GUIDES
    ctx.save();
    // Horizon = Eye level line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.62)";
    ctx.lineWidth = 1.25;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(28, horizonY);
    ctx.lineTo(w - 28, horizonY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Label: Eye Level
    ctx.font = "700 12px 'Futura', 'Avenir Next', sans-serif";
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(11,42,48,0.68)";
    const eyeLbl = this.state.stance === "crouched"
      ? `YOUR EYE LINE · ${this.fmtHt(eyeFt)} (crouched)`
      : `YOUR EYE LINE · ${this.fmtHt(eyeFt)} (5'7" standing)`;
    const eyeLblW = ctx.measureText(eyeLbl).width + 18;
    ctx.fillRect(w - 28 - eyeLblW, horizonY - 26, eyeLblW, 20);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(eyeLbl, w - 37, horizonY - 12);

    // Marker line at the Wave Lip / Face peak
    const peakCrestY = Math.max(h * 0.055, Math.min(h * 0.80, rawCrestY));
    ctx.strokeStyle = "#76E694";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(28, peakCrestY);
    ctx.lineTo(148, peakCrestY);
    ctx.stroke();

    const relLabel = H > headTopFt + 1.5
      ? "OVERHEAD+"
      : H >= headTopFt - 0.5
        ? "HEAD HIGH"
        : H >= 3.8
          ? "CHEST–SHOULDER"
          : H >= 2.6
            ? "WAIST–CHEST"
            : "KNEE–THIGH";

    ctx.textAlign = "left";
    const crestTag = `WAVE FACE ${this.fmtHt(H)} · ${relLabel}`;
    const crestTagW = ctx.measureText(crestTag).width + 18;
    const tagY = peakCrestY < 56 ? peakCrestY + 8 : peakCrestY - 28;
    ctx.fillStyle = "#0B2A30";
    ctx.fillRect(28, tagY, crestTagW, 22);
    ctx.fillStyle = "#76E694";
    ctx.fillText(crestTag, 37, tagY + 15);
    ctx.restore();

    // 6. FOREGROUND SURFBOARD NOSE (YOU ARE STANDING RIGHT HERE!)
    this.drawSurfboardForeground(ctx, w, h, swayX, bobY, t);

    ctx.restore();
  }

  drawSurfboardForeground(ctx, w, h, swayX, bobY, t) {
    const cx = w * 0.5 + swayX * 0.85;
    const baseY = h + 28 + bobY * 0.65;
    const noseX = cx + w * 0.055 + Math.sin(t * 1.4) * 6;
    const noseY = h * 0.72 + bobY * 0.45;
    const boardHalfW = Math.min(185, w * 0.165);

    ctx.save();
    // Water wake spray splitting cleanly around the rails
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath();
    ctx.ellipse(noseX - boardHalfW * 0.58, h * 0.89 + bobY, 58, 13, -0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(noseX + boardHalfW * 0.54, h * 0.88 + bobY, 52, 11, 0.28, 0, Math.PI * 2);
    ctx.fill();

    // Subtle cast shadow into the water
    ctx.fillStyle = "rgba(5, 24, 32, 0.42)";
    ctx.beginPath();
    ctx.moveTo(cx - boardHalfW - 14, baseY);
    ctx.quadraticCurveTo(noseX - boardHalfW * 0.42, h * 0.78 + bobY * 0.4, noseX + 6, noseY + 8);
    ctx.quadraticCurveTo(noseX + boardHalfW * 0.52, h * 0.78 + bobY * 0.4, cx + boardHalfW + 18, baseY);
    ctx.closePath();
    ctx.fill();

    // Surfboard deck body
    const deckGrad = ctx.createLinearGradient(cx - boardHalfW, noseY, cx + boardHalfW, baseY);
    deckGrad.addColorStop(0, "#fdfefe");
    deckGrad.addColorStop(0.5, "#eef7f8");
    deckGrad.addColorStop(1, "#c8dce0");

    ctx.beginPath();
    ctx.moveTo(cx - boardHalfW, baseY);
    ctx.quadraticCurveTo(noseX - boardHalfW * 0.44, h * 0.78 + bobY * 0.4, noseX, noseY);
    ctx.quadraticCurveTo(noseX + boardHalfW * 0.44, h * 0.78 + bobY * 0.4, cx + boardHalfW, baseY);
    ctx.closePath();
    ctx.fillStyle = deckGrad;
    ctx.fill();

    // Mint green nose paint stripe (matches app brand palette!)
    ctx.save();
    ctx.clip();
    ctx.fillStyle = "#76E694";
    ctx.beginPath();
    ctx.moveTo(cx - boardHalfW * 0.7, noseY + 72);
    ctx.quadraticCurveTo(noseX, noseY + 54, cx + boardHalfW * 0.7, noseY + 72);
    ctx.lineTo(cx + boardHalfW * 0.9, noseY - 12);
    ctx.lineTo(cx - boardHalfW * 0.9, noseY - 12);
    ctx.closePath();
    ctx.fill();

    // Classic center wooden stringer
    ctx.strokeStyle = "rgba(59, 142, 160, 0.72)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(noseX, noseY);
    ctx.lineTo(cx, baseY);
    ctx.stroke();

    // Wax bumps texture hint
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    for (let i = 0; i < 24; i++) {
      const fx = cx + Math.sin(i * 19.3) * boardHalfW * 0.52;
      const fy = h * 0.85 + Math.cos(i * 11.7) * 32 + bobY * 0.4;
      ctx.beginPath();
      ctx.arc(fx, fy, 1.8 + (i % 2), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Clean rail outline
    ctx.strokeStyle = "rgba(11, 42, 48, 0.32)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - boardHalfW, baseY);
    ctx.quadraticCurveTo(noseX - boardHalfW * 0.44, h * 0.78 + bobY * 0.4, noseX, noseY);
    ctx.quadraticCurveTo(noseX + boardHalfW * 0.44, h * 0.78 + bobY * 0.4, cx + boardHalfW, baseY);
    ctx.stroke();

    // Subtle feet position markers (front foot silhouette near bottom)
    ctx.fillStyle = "rgba(11, 42, 48, 0.14)";
    ctx.beginPath();
    ctx.ellipse(cx - 24, h * 0.955 + bobY * 0.5, 19, 44, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * SIDE PROFILE VIEW: Accurate 5'7" surfer standing next to the wave face & ruler.
   */
  drawSideProfile(ctx, w, h, t) {
    const pal = this.getPalette();
    const H = Math.max(1, Math.min(16, this.state.waveHeightFt));
    const surferFt = 5.583; // 5'7" exact
    const eyeFt = this.state.stance === "crouched" ? 4.45 : 5.25;
    const drawSurferFt = this.state.stance === "crouched" ? 4.8 : surferFt;

    // Sky background
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.78);
    skyGrad.addColorStop(0, pal.skyTop);
    skyGrad.addColorStop(1, pal.skyBot);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Scale everything comfortably with room above wave lip
    const maxScaleFt = Math.max(8, H + 2.5);
    const groundY = h * 0.84;
    const topMargin = h * 0.14;
    const pxPerFt = (groundY - topMargin) / maxScaleFt;

    // Water trough floor
    ctx.fillStyle = "#0e4d5f";
    ctx.fillRect(0, groundY, w, h - groundY);

    // Accurate Height Ruler on left side
    const rulerX = Math.max(66, w * 0.09);
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1;
    ctx.font = "600 11px 'Futura', 'Avenir Next', sans-serif";
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(255,255,255,0.88)";

    const step = maxScaleFt > 14 ? 2 : 1;
    for (let ft = 0; ft <= Math.ceil(maxScaleFt); ft += step) {
      const y = groundY - ft * pxPerFt;
      if (y < topMargin - 16) continue;
      ctx.beginPath();
      ctx.moveTo(rulerX, y);
      ctx.lineTo(w - 40, y);
      ctx.stroke();
      const lbl = this.state.isMetric ? `${(ft * 0.3048).toFixed(1)}m` : `${ft} ft`;
      ctx.fillText(lbl, rulerX - 10, y + 4);
    }
    ctx.restore();

    // Rolling Cross-Section Wave Face
    const wavePeakX = w * 0.62;
    const waveLipY = groundY - H * pxPerFt;
    const lipCurl = Math.min(85, H * 6.5 * ((this.state.periodS - 4) / 10));
    const sway = Math.sin(t * 2.1) * 4;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(w * 0.18, groundY);
    ctx.quadraticCurveTo(w * 0.44, groundY, wavePeakX - lipCurl * 0.45, waveLipY + 8 + sway);
    ctx.quadraticCurveTo(wavePeakX - lipCurl, waveLipY + 26 + sway, wavePeakX - lipCurl * 0.35, waveLipY + 52 + sway);
    ctx.quadraticCurveTo(wavePeakX - lipCurl * 0.1, waveLipY + 12 + sway, wavePeakX + w * 0.06, waveLipY + sway);
    ctx.lineTo(w + 20, groundY - H * pxPerFt * 0.48 + sway);
    ctx.lineTo(w + 20, h);
    ctx.lineTo(0, h);
    ctx.closePath();

    const wGrad = ctx.createLinearGradient(0, waveLipY, 0, h);
    wGrad.addColorStop(0, pal.waveLip);
    wGrad.addColorStop(0.28, pal.waveMid);
    wGrad.addColorStop(0.8, pal.waveDeep);
    wGrad.addColorStop(1, "#082933");
    ctx.fillStyle = wGrad;
    ctx.fill();

    // Whitewater crest accent
    ctx.fillStyle = "#f7fffb";
    ctx.beginPath();
    ctx.arc(wavePeakX - lipCurl * 0.55, waveLipY + 22 + sway, Math.min(20, 7 + H * 0.8), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 5'7" Surfer Silhouette Standing on Surfboard right in the trough/face transition
    const sx = w * 0.36;
    const boardY = groundY - 4 + Math.sin(t * 2.1) * 2;
    const totalPx = drawSurferFt * pxPerFt;
    const headR = totalPx * 0.075;

    ctx.save();
    // Surfboard
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(sx, boardY, Math.max(38, pxPerFt * 1.9), 5.5, -0.04, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#76E694";
    ctx.fillRect(sx - Math.max(20, pxPerFt * 0.9), boardY - 3, Math.max(40, pxPerFt * 1.8), 2.5);

    // Surfer silhouette
    ctx.strokeStyle = "#0B2A30";
    ctx.fillStyle = "#0B2A30";
    ctx.lineWidth = Math.max(5, totalPx * 0.068);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const hipY = boardY - totalPx * 0.44;
    const shoulderY = boardY - totalPx * 0.78;
    const headY = boardY - totalPx + headR;

    // Legs
    ctx.beginPath();
    ctx.moveTo(sx - 12, boardY - 2);
    ctx.lineTo(sx - (this.state.stance === "crouched" ? 18 : 6), (boardY + hipY) / 2);
    ctx.lineTo(sx, hipY);
    ctx.lineTo(sx + (this.state.stance === "crouched" ? 18 : 8), (boardY + hipY) / 2);
    ctx.lineTo(sx + 14, boardY - 2);
    ctx.stroke();

    // Torso
    ctx.beginPath();
    ctx.moveTo(sx, hipY);
    ctx.lineTo(sx + 2, shoulderY);
    ctx.stroke();

    // Arms balanced
    ctx.lineWidth = Math.max(3.5, totalPx * 0.045);
    ctx.beginPath();
    ctx.moveTo(sx - 24, shoulderY + 14);
    ctx.lineTo(sx + 2, shoulderY + 2);
    ctx.lineTo(sx + 28, shoulderY - 8);
    ctx.stroke();

    // Head
    ctx.beginPath();
    ctx.arc(sx + 3, headY, headR, 0, Math.PI * 2);
    ctx.fill();

    // 5'7" Reference callout line
    const headTopY = boardY - totalPx;
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx - 42, headTopY);
    ctx.lineTo(wavePeakX + 20, headTopY);
    ctx.stroke();

    // Eye line
    const eyeY = boardY - eyeFt * pxPerFt;
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath();
    ctx.moveTo(sx - 42, eyeY);
    ctx.lineTo(sx + 65, eyeY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Crisp labels
    ctx.font = "700 12px 'Futura', 'Avenir Next', sans-serif";
    ctx.textAlign = "left";
    const sLbl = this.state.stance === "crouched"
      ? `CROUCHED RIDING · ${this.fmtHt(drawSurferFt)} (5'7" surfer)`
      : `YOU · 5'7" (1.70 m)`;
    ctx.fillStyle = "#0B2A30";
    ctx.fillRect(sx - 42, headTopY - 26, ctx.measureText(sLbl).width + 16, 20);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(sLbl, sx - 34, headTopY - 12);

    // Wave Height Callout at lip
    const wLbl = `WAVE FACE · ${this.fmtHt(H)}`;
    ctx.fillStyle = "#0B2A30";
    ctx.fillRect(wavePeakX - 10, waveLipY - 32 + sway, ctx.measureText(wLbl).width + 16, 22);
    ctx.fillStyle = "#76E694";
    ctx.fillText(wLbl, wavePeakX - 2, waveLipY - 17 + sway);
    ctx.restore();
  }
}
