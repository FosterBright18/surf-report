import { SPOTS } from "./spotsData.js";
import { MarineApiClient } from "./marineApiClient.js?v=tidefix1";
import { SurfAnalyticsEngine } from "./surfAnalyticsEngine.js?v=tidefix1";
import { ChartRenderer } from "./chartRenderer.js?v=library1";
import { SurfCamsData } from "./surfCamsData.js";
import { WavePovRenderer } from "./wavePovRenderer.js?v=surfer2";

// Cover art and header tint for each region
const REGION_COLORS = {
  "Florida": ["#1e8a7a", "#0b3b52"],
  "LA & SoCal": ["#b4552d", "#5b1f4a"],
  "NorCal": ["#3f6f9e", "#16263f"],
  "Hawaii": ["#b03a5b", "#3d1a5e"],
  "East Coast": ["#4a5fc1", "#1a1f4f"],
  "Gulf & PNW": ["#4f7f4a", "#173528"]
};
const PLAY_STEP_MS = 900;

/**
 * Orchestrates spot selection, unit toggling, instant 0ms chart rendering,
 * live buoy synchronization, surf cam links/embeds, and the fullscreen
 * 5'7" Surfer POV wave visualizer.
 */
export class AppController {
  constructor() {
    this.spots = SPOTS;
    this.currentSpot = SPOTS.find(s => s.id === "fl_melbourneshores") || SPOTS[0];
    this.bundle = null;
    this.isMetric = false;
    this.selectedRegion = "ALL";
    this.searchQuery = "";
    this.favorites = this.loadFavorites();

    this.selectedDayIndex = 0;
    this.activeSlotTimestamp = null;

    this.lastAnalysis = null;
    this.lastSlot = null;
    this.povOverrides = {};
    this.playTimer = null;
    this.povRenderer = new WavePovRenderer(document.getElementById("wavePovContainer"));

    this.bindEvents();
    this.renderSpotList();
    this.loadSpot(this.currentSpot, false);

    window.addEventListener("resize", () => {
      if (this.bundle) this.renderCharts();
    });
  }

  loadFavorites() {
    try {
      const raw = localStorage.getItem("swell_v4_favs");
      return raw ? JSON.parse(raw) : ["fl_melbourneshores", "fl_sebastian", "ca_venice", "ca_malibu", "ca_elporto", "hi_pipeline"];
    } catch (e) {
      return ["fl_melbourneshores"];
    }
  }

  toggleFavorite(spotId, e) {
    if (e) e.stopPropagation();
    const idx = this.favorites.indexOf(spotId);
    if (idx >= 0) this.favorites.splice(idx, 1);
    else this.favorites.push(spotId);
    try {
      localStorage.setItem("swell_v4_favs", JSON.stringify(this.favorites));
    } catch (err) {}
    this.renderSpotList();
    this.updateHeroFavButton();
  }

  updateHeroFavButton() {
    document.getElementById("heroFavBtn").classList.toggle("active", this.favorites.includes(this.currentSpot.id));
  }

  bindEvents() {
    const drawer = document.getElementById("mainDrawer");
    const backdrop = document.getElementById("drawerBackdrop");
    const toggleDrawer = (open) => {
      drawer.classList.toggle("open", open);
      backdrop.classList.toggle("open", open);
    };

    document.getElementById("btnOpenSpots").addEventListener("click", () => toggleDrawer(true));
    document.getElementById("btnCloseDrawer").addEventListener("click", () => toggleDrawer(false));
    backdrop.addEventListener("click", () => toggleDrawer(false));

    document.getElementById("playerPrev").addEventListener("click", () => this.stepHour(-1));
    document.getElementById("playerNext").addEventListener("click", () => this.stepHour(1));
    document.getElementById("playerPlay").addEventListener("click", () => this.setForecastPlaying(!this.playTimer));
    document.getElementById("playerScrub").addEventListener("input", (e) => {
      const slot = this.bundle?.hourly[this.selectedDayIndex * 24 + Number(e.target.value)];
      if (slot) this.selectTimestamp(slot.timestamp, false);
    });

    document.getElementById("heroFavBtn").addEventListener("click", (e) => {
      this.toggleFavorite(this.currentSpot.id, e);
    });

    document.getElementById("spotSearch").addEventListener("input", (e) => {
      this.searchQuery = e.target.value.toLowerCase();
      this.renderSpotList();
    });

    document.querySelectorAll(".region-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".region-pill").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        this.selectedRegion = btn.dataset.region;
        this.renderSpotList();
      });
    });

    document.getElementById("btnUnits").addEventListener("click", (e) => {
      this.isMetric = !this.isMetric;
      e.target.textContent = this.isMetric ? "M / KM/H / °C" : "FT / MPH / °F";
      this.renderAll();
    });

    document.getElementById("btnRefresh").addEventListener("click", () => {
      this.loadSpot(this.currentSpot, true);
    });

    document.getElementById("btnResetNow").addEventListener("click", () => {
      this.setToLiveNow();
      this.renderAll();
    });

    // Live Surf Cam custom embed form
    document.getElementById("camEmbedForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("camEmbedInput");
      SurfCamsData.saveCustomEmbed(this.currentSpot.id, input.value);
      this.renderSurfCams();
    });

    document.getElementById("camClearBtn").addEventListener("click", () => {
      SurfCamsData.saveCustomEmbed(this.currentSpot.id, "");
      document.getElementById("camEmbedInput").value = "";
      this.renderSurfCams();
    });

    // Fullscreen 3D Slice & Peel Wave Simulation (1st Person, Side View, Orbit)
    const overlay = document.getElementById("wavePovOverlay");
    const loadingEl = document.getElementById("povLoading");
    const loadingText = document.getElementById("povLoadingText");

    const openPov = async () => {
      this.setForecastPlaying(false);
      this.povOverrides = {};
      overlay.classList.add("open");
      overlay.setAttribute("aria-hidden", "false");
      document.body.classList.add("pov-open");
      if (!this.povRenderer.ready) {
        loadingEl.classList.add("visible");
      }
      const ok = await this.povRenderer.ensureInitialized((msg) => {
        loadingText.textContent = msg;
      });
      if (!ok) return;
      loadingEl.classList.remove("visible");
      this.povRenderer.setPlaying(true);
      document.getElementById("btnPovPlay").textContent = "Pause";
      document.getElementById("btnPovPlay").classList.remove("active");
      this.syncWavePov();
      this.povRenderer.applyViewMode(this.povRenderer.state.viewMode);
      this.povRenderer.start();
    };
    const closePov = () => {
      overlay.classList.remove("open");
      overlay.setAttribute("aria-hidden", "true");
      document.body.classList.remove("pov-open");
      this.povRenderer.stop();
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };

    document.getElementById("btnOpenWavePov").addEventListener("click", openPov);
    document.getElementById("btnCloseWavePov").addEventListener("click", closePov);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && overlay.classList.contains("open")) {
        closePov();
      }
    });

    document.getElementById("btnPovFullscreen").addEventListener("click", () => {
      if (!document.fullscreenElement) {
        overlay.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    const controlsPanel = document.getElementById("povControls");
    const controlsToggleBtn = document.getElementById("btnPovControlsToggle");
    controlsToggleBtn.classList.add("active");
    controlsToggleBtn.addEventListener("click", () => {
      const hidden = controlsPanel.classList.toggle("collapsed");
      controlsToggleBtn.classList.toggle("active", !hidden);
    });

    const modeButtons = document.querySelectorAll("[data-pov-mode]");
    modeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.povMode;
        modeButtons.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        this.povRenderer.updateState({ viewMode: mode });
      });
    });

    const stanceBtn = document.getElementById("btnToggleStance");
    stanceBtn.addEventListener("click", () => {
      const next = this.povRenderer.state.stance === "standing" ? "crouched" : "standing";
      this.povRenderer.updateState({ stance: next });
      stanceBtn.textContent = next === "standing" ? "5'7\" Stand" : "Crouch";
      stanceBtn.classList.toggle("active", next === "crouched");
    });

    const playBtn = document.getElementById("btnPovPlay");
    playBtn.addEventListener("click", () => {
      const next = !this.povRenderer.playing;
      this.povRenderer.setPlaying(next);
      playBtn.textContent = next ? "Pause" : "Play";
      playBtn.classList.toggle("active", !next);
    });

    document.getElementById("btnPovResetCam").addEventListener("click", () => {
      this.povRenderer.resetCamera();
    });

    const bindKnob = (id, key) => {
      document.getElementById(id).addEventListener("input", (e) => {
        this.povOverrides[key] = parseFloat(e.target.value);
        this.syncWavePov();
      });
    };
    bindKnob("povHeightSlider", "waveHeightFt");
    bindKnob("povPeriodSlider", "periodS");
    bindKnob("povSlopeSlider", "slope");
    bindKnob("povWindSlider", "windKt");
    bindKnob("povTideSlider", "tide");
    bindKnob("povChopSlider", "chop");

    document.getElementById("btnPovResetLive").addEventListener("click", () => {
      this.povOverrides = {};
      this.syncWavePov();
    });
  }

  // Moves the selected hour. Returns false at either end of the forecast.
  stepHour(delta) {
    if (!this.bundle) return false;
    const idx = this.bundle.hourly.findIndex(h => h.timestamp === this.activeSlotTimestamp);
    const next = this.bundle.hourly[idx + delta];
    if (idx < 0 || !next) return false;
    this.selectTimestamp(next.timestamp, false);
    return true;
  }

  setForecastPlaying(on) {
    clearInterval(this.playTimer);
    this.playTimer = on
      ? setInterval(() => { if (!this.stepHour(1)) this.setForecastPlaying(false); }, PLAY_STEP_MS)
      : null;
    document.getElementById("app").classList.toggle("is-playing", on);
    const btn = document.getElementById("playerPlay");
    btn.title = on ? "Pause" : "Play through the forecast";
    btn.setAttribute("aria-label", btn.title);
  }

  renderPlayer(timeLabel, rangeStr, analysis) {
    const day = this.bundle.hourly.slice(this.selectedDayIndex * 24, (this.selectedDayIndex + 1) * 24);
    const hour = Math.max(0, day.findIndex(h => h.timestamp === this.activeSlotTimestamp));
    const last = Math.max(1, day.length - 1);
    const fmt = (slot) => new Date(slot.timestamp).toLocaleTimeString([], { hour: "numeric" });

    document.getElementById("playerName").textContent = this.currentSpot.name;
    document.getElementById("playerWhen").textContent = timeLabel;
    document.getElementById("playerRange").textContent = rangeStr;
    document.getElementById("playerQuality").textContent = `${analysis.qualityClass} · ${"★".repeat(analysis.stars)}`;
    document.getElementById("playerStart").textContent = fmt(day[0]);
    document.getElementById("playerEnd").textContent = fmt(day[day.length - 1]);

    const scrub = document.getElementById("playerScrub");
    scrub.max = String(last);
    scrub.value = String(hour);
    scrub.setAttribute("aria-valuetext", fmt(day[hour]));
    scrub.style.setProperty("--p", `${(hour / last) * 100}%`);
  }

  syncWavePov() {
    if (!this.lastAnalysis || !this.lastSlot) return;
    const liveFt = Number(((this.lastAnalysis.minFaceFt + this.lastAnalysis.maxFaceFt) / 2).toFixed(1));
    const livePeriod = Number(this.lastSlot.swellPeriodS);

    // Derive signed offshore (<0) vs onshore (>0) wind in knots from live wind angle
    const windKtMag = this.lastAnalysis.windMph * 0.868976;
    const offDiff = SurfAnalyticsEngine.angularDiff(this.lastSlot.windDir, this.currentSpot.offshoreWindDeg);
    const liveWindKt = Math.max(-25, Math.min(25, Math.round(-Math.cos((offDiff * Math.PI) / 180) * windKtMag)));
    const liveTide = Math.max(0, Math.min(1, Number(((this.lastAnalysis.tideInfo.heightFt - 0.2) / 4.2).toFixed(2))));
    const liveSlope = WavePovRenderer.estimateSlopeFromBottom(this.currentSpot.bottomType);
    const liveChop =
      this.lastAnalysis.windLabel === "Glassy" ? 0.06
      : this.lastAnalysis.windLabel === "Offshore" ? 0.12
      : 0.24;

    const ov = this.povOverrides || {};
    const activeFt = ov.waveHeightFt !== undefined ? ov.waveHeightFt : liveFt;
    const activePeriod = ov.periodS !== undefined ? ov.periodS : livePeriod;
    const activeSlope = ov.slope !== undefined ? ov.slope : liveSlope;
    const activeWindKt = ov.windKt !== undefined ? ov.windKt : liveWindKt;
    const activeTide = ov.tide !== undefined ? ov.tide : liveTide;
    const activeChop = ov.chop !== undefined ? ov.chop : liveChop;
    const hasOverride = Object.keys(ov).length > 0;

    this.povRenderer.updateState({
      spotName: this.currentSpot.name,
      region: this.currentSpot.region,
      waveHeightFt: activeFt,
      periodS: activePeriod,
      slope: activeSlope,
      windKt: activeWindKt,
      tide: activeTide,
      chop: activeChop,
      weatherCode: this.lastSlot.weatherCode,
      isMetric: this.isMetric
    });

    const hydro = this.povRenderer.computeHydrodynamics();
    const regimeEl = document.getElementById("povRegimeBadge");
    if (regimeEl) {
      regimeEl.textContent = hydro.regime;
      regimeEl.className = `pov-regime-pill ${hydro.regimeClass}`;
    }

    const telEl = document.getElementById("povTelPhysics");
    if (telEl) {
      telEl.textContent = `ξ₀ ${hydro.xi0.toFixed(2)} · H₀/L₀ ${hydro.steepness.toFixed(3)}`;
    }

    // Sync all 6 knob positions + formatted labels
    document.getElementById("povHeightSlider").value = String(activeFt);
    document.getElementById("povPeriodSlider").value = String(activePeriod);
    document.getElementById("povSlopeSlider").value = String(activeSlope);
    document.getElementById("povWindSlider").value = String(activeWindKt);
    document.getElementById("povTideSlider").value = String(activeTide);
    document.getElementById("povChopSlider").value = String(activeChop);

    const htStr = this.isMetric
      ? `${(activeFt * 0.3048).toFixed(1)} m`
      : `${activeFt.toFixed(1)} ft`;
    document.getElementById("povSliderVal").textContent = htStr;
    document.getElementById("povPeriodVal").textContent = `${activePeriod.toFixed(1)} s`;
    document.getElementById("povSlopeVal").textContent = `${activeSlope.toFixed(3)} (1:${Math.round(1 / activeSlope)})`;
    const wDir = activeWindKt < -1 ? "Off" : activeWindKt > 1 ? "On" : "Calm";
    document.getElementById("povWindVal").textContent = `${activeWindKt > 0 ? "+" : ""}${Math.round(activeWindKt)} kt (${wDir})`;
    const tLbl = activeTide < 0.34 ? "Low" : activeTide > 0.66 ? "High" : "Mid";
    document.getElementById("povTideVal").textContent = `${tLbl} (${activeTide.toFixed(2)})`;
    document.getElementById("povChopVal").textContent = activeChop.toFixed(2);

    const relEl = document.getElementById("povRelScale");
    if (relEl) {
      relEl.textContent =
        activeFt <= 2 ? "Ankle–Knee"
        : activeFt <= 3.2 ? "Thigh–Waist"
        : activeFt <= 4.7 ? "Waist–Chest"
        : activeFt <= 6.2 ? "Head High (5'7\")"
        : activeFt <= 8.5 ? "Overhead"
        : activeFt <= 11.5 ? "Double Overhead"
        : "XXL / Triple+";
    }

    const srcEl = document.getElementById("povSourceTag");
    if (srcEl) {
      srcEl.textContent = hasOverride ? "Custom Knob Override" : "Synced to Live Analysis";
    }

    const tag = hasOverride ? `${htStr} custom` : `${this.lastAnalysis.minFaceFt}–${this.lastAnalysis.maxFaceFt} ft live`;
    document.getElementById("povSpotHeading").textContent = `${this.currentSpot.name} · ${tag}`;

    const windMeta = this.isMetric
      ? `${Math.round(Math.abs(activeWindKt) * 1.852)} km/h ${wDir}`
      : `${Math.round(Math.abs(activeWindKt) * 1.15078)} mph ${wDir}`;
    const wtStr = this.isMetric
      ? `${(((this.lastSlot.waterTempF - 32) * 5) / 9).toFixed(1)}°C Water`
      : `${Math.round(this.lastSlot.waterTempF)}°F Water`;
    document.getElementById("povLiveMeta").textContent =
      `ξ₀ ${hydro.xi0.toFixed(2)} · ${activePeriod.toFixed(1)}s Period · ${windMeta} · ${wtStr}`;
  }

  renderSpotList() {
    const list = document.getElementById("spotList");
    list.innerHTML = "";

    const filtered = this.spots.filter(s => {
      const matchesRegion =
        this.selectedRegion === "ALL" ||
        (this.selectedRegion === "FAV" && this.favorites.includes(s.id)) ||
        s.region === this.selectedRegion;
      const matchesSearch =
        s.name.toLowerCase().includes(this.searchQuery) ||
        s.region.toLowerCase().includes(this.searchQuery) ||
        s.bottomType.toLowerCase().includes(this.searchQuery);
      return matchesRegion && matchesSearch;
    });

    for (const spot of filtered) {
      const row = document.createElement("div");
      row.className = `spot-row ${spot.id === this.currentSpot.id ? "selected" : ""}`;
      const isFav = this.favorites.includes(spot.id);

      const [c1, c2] = REGION_COLORS[spot.region] || REGION_COLORS["Florida"];
      row.innerHTML = `
        <div class="cover" style="--c1: ${c1}; --c2: ${c2};"></div>
        <div class="spot-row-text">
          <div class="spot-row-title">${spot.name}</div>
          <div class="spot-row-sub">${spot.region} · ${spot.bottomType}</div>
        </div>
        <button class="fav-btn ${isFav ? "active" : ""}" aria-label="Save ${spot.name}">★</button>
      `;

      row.addEventListener("click", () => {
        this.currentSpot = spot;
        this.povOverrides = {};
        this.renderSpotList();
        this.loadSpot(spot, false);
        document.getElementById("mainDrawer").classList.remove("open");
        document.getElementById("drawerBackdrop").classList.remove("open");
      });

      row.querySelector(".fav-btn").addEventListener("click", (e) => {
        this.toggleFavorite(spot.id, e);
      });

      list.appendChild(row);
    }
  }

  async loadSpot(spot, forceRefresh) {
    document.getElementById("navSpotName").textContent = spot.name;
    document.getElementById("navSpotRegion").textContent = spot.region;
    if (!forceRefresh) document.getElementById("mainView").scrollTop = 0;
    const [c1, c2] = REGION_COLORS[spot.region] || REGION_COLORS["Florida"];
    document.documentElement.style.setProperty("--c1", c1);
    document.documentElement.style.setProperty("--c2", c2);

    const instantBundle = MarineApiClient.getInstantBundle(spot, forceRefresh);
    this.bundle = instantBundle;
    this.setToLiveNow();
    this.renderAll();

    const banner = document.getElementById("alertBanner");
    banner.style.display = "none";

    if (instantBundle.fromCache && !instantBundle.isStale && !forceRefresh) {
      document.getElementById("telemetryStatus").textContent = "Cached (20m TTL)";
      return;
    }

    document.getElementById("telemetryStatus").textContent = "Syncing Live Buoys...";
    const requestedSpotId = spot.id;
    const liveBundle = await MarineApiClient.fetchSpotBundle(spot, forceRefresh);

    if (this.currentSpot.id !== requestedSpotId) return;

    this.bundle = liveBundle;
    if (liveBundle.isFallback) {
      banner.style.display = "block";
      banner.textContent = `Buoy API offline (${liveBundle.fallbackReason}). Showing modeled forecast for ${spot.name}.`;
      document.getElementById("telemetryStatus").textContent = "Simulated Fallback";
    } else {
      banner.style.display = "none";
      document.getElementById("telemetryStatus").textContent = "Live NOAA + Open-Meteo";
    }

    this.setToLiveNow();
    this.renderAll();
  }

  setToLiveNow() {
    this.setForecastPlaying(false);
    if (!this.bundle?.hourly?.length) return;
    const nowMs = Date.now();
    let bestIdx = 0;
    let minDiff = Infinity;

    this.bundle.hourly.forEach((h, idx) => {
      const diff = Math.abs(h.timestamp - nowMs);
      if (diff < minDiff) {
        minDiff = diff;
        bestIdx = idx;
      }
    });

    this.activeSlotTimestamp = this.bundle.hourly[bestIdx].timestamp;
    this.selectedDayIndex = Math.min(6, Math.floor(bestIdx / 24));
    document.getElementById("btnResetNow").style.display = "none";
  }

  selectTimestamp(ts, isLive = false) {
    this.activeSlotTimestamp = ts;
    const idx = this.bundle.hourly.findIndex(h => h.timestamp === ts);
    if (idx >= 0) {
      this.selectedDayIndex = Math.min(6, Math.floor(idx / 24));
    }
    document.getElementById("btnResetNow").style.display = isLive ? "none" : "inline-flex";
    this.renderAll();
  }

  renderSurfCams() {
    const spot = this.currentSpot;
    const camData = SurfCamsData.getCamsForSpot(spot);

    document.getElementById("camsTitle").textContent = `Surf Cams · ${spot.name}`;
    document.getElementById("camsStatusNote").textContent = camData.hasCuratedCam
      ? "Verified public cam links available"
      : "Regional cam portals + custom embed";

    const listEl = document.getElementById("camLinksList");
    listEl.innerHTML = "";

    for (const item of camData.links) {
      const a = document.createElement("a");
      a.className = "cam-link-row";
      a.href = item.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.innerHTML = `
        <div>
          <div class="cam-link-title">${item.label}</div>
          <div class="cam-link-note">${item.note}</div>
        </div>
        <span class="cam-arrow">↗</span>
      `;
      listEl.appendChild(a);
    }

    const input = document.getElementById("camEmbedInput");
    const clearBtn = document.getElementById("camClearBtn");
    const iframe = document.getElementById("camIframe");
    const emptyState = document.getElementById("camEmptyState");

    if (camData.customEmbedUrl) {
      input.value = camData.customEmbedUrl;
      // Only set when it changes, so stepping through hours does not restart the stream
      if (iframe.getAttribute("src") !== camData.customEmbedUrl) iframe.src = camData.customEmbedUrl;
      iframe.style.display = "block";
      emptyState.style.display = "none";
      clearBtn.style.display = "inline-flex";
    } else {
      input.value = "";
      iframe.removeAttribute("src");
      iframe.style.display = "none";
      emptyState.style.display = "block";
      clearBtn.style.display = "none";
    }
  }

  renderAll() {
    if (!this.bundle) return;
    const spot = this.currentSpot;
    const slot =
      this.bundle.hourly.find(h => h.timestamp === this.activeSlotTimestamp) ||
      this.bundle.hourly[0];

    const a = SurfAnalyticsEngine.analyzeSlot(slot, spot, this.bundle.hiloPredictions);
    this.lastAnalysis = a;
    this.lastSlot = slot;

    const timeLabel = document.getElementById("btnResetNow").style.display === "none"
      ? "Live Now"
      : new Date(slot.timestamp).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

    // Header
    document.getElementById("spotTitle").textContent = spot.name;
    document.getElementById("spotSubtitle").textContent = `${spot.region} · ${spot.bottomType} · ${timeLabel}`;
    document.getElementById("infoTimeNote").textContent = `Viewing: ${timeLabel}`;
    document.getElementById("amateurSummary").textContent = a.amateurSummary;
    this.updateHeroFavButton();

    const rangeStr = this.isMetric
      ? `${(a.minFaceFt * 0.3048).toFixed(1)}–${(a.maxFaceFt * 0.3048).toFixed(1)} m`
      : `${a.minFaceFt}–${a.maxFaceFt} ft`;
    document.getElementById("heroSurfRange").textContent = rangeStr;

    const qBadge = document.getElementById("heroQualityBadge");
    qBadge.textContent = `${a.qualityClass} · ${"★".repeat(a.stars)}`;
    this.renderPlayer(timeLabel, rangeStr, a);

    // Surf conditions
    document.getElementById("tileBoardRec").textContent = a.boardRec;
    document.getElementById("tileWaveScale").textContent = a.humanScale;
    document.getElementById("tileSurfaceNote").textContent = `${a.windLabel} surface texture`;

    document.getElementById("tileWindQuality").textContent = a.windLabel;
    const windSpeedStr = this.isMetric
      ? `${Math.round(slot.windSpeedKmh)} km/h`
      : `${Math.round(a.windMph)} mph`;
    const gustSpeedStr = this.isMetric
      ? `${Math.round(slot.windGustKmh)} km/h`
      : `${Math.round(slot.windGustKmh * 0.621371)} mph`;
    document.getElementById("tileWindSimple").textContent = `${windSpeedStr} ${SurfAnalyticsEngine.degToCompass(slot.windDir)}`;
    document.getElementById("tileWindGustSimple").textContent = `Gusts to ${gustSpeedStr}`;

    document.getElementById("tileTideStage").textContent = `${a.tideInfo.stage} Tide`;
    document.getElementById("tileTideHeight").textContent = this.isMetric
      ? `${(a.tideInfo.heightFt * 0.3048).toFixed(1)} m`
      : `${a.tideInfo.heightFt.toFixed(1)} ft`;
    document.getElementById("tileTideNext").textContent = a.tideInfo.shortNext;

    document.getElementById("tileCrowdScore").textContent = `${a.crowdScore} / 10`;
    document.getElementById("tileCrowdLabel").textContent = a.crowdLabel;
    document.getElementById("tileCrowdSub").textContent = a.crowdSub;
    document.getElementById("tileCrowdBar").style.width = `${a.crowdScore * 10}%`;

    document.getElementById("tileKookScore").textContent = `${a.kookScore} / 10`;
    document.getElementById("tileKookLabel").textContent = a.kookLabel;
    document.getElementById("tileKookSub").textContent = a.kookSub;
    document.getElementById("tileKookBar").style.width = `${a.kookScore * 10}%`;

    // Beach Weather Row
    const wxInfo = SurfAnalyticsEngine.weatherCodeInfo(slot.weatherCode);
    document.getElementById("wxConditionIcon").textContent = wxInfo.icon;
    const airVal = this.isMetric
      ? `${Math.round(slot.airTempC)} °C`
      : `${Math.round((slot.airTempC * 9) / 5 + 32)} °F`;
    const feelsVal = this.isMetric
      ? `${Math.round(slot.feelsLikeC)}°C`
      : `${Math.round((slot.feelsLikeC * 9) / 5 + 32)}°F`;
    document.getElementById("wxAirTemp").textContent = airVal;
    document.getElementById("wxSkyDesc").textContent = `${wxInfo.label} · Feels ${feelsVal}`;

    const waterVal = this.isMetric
      ? `${(((slot.waterTempF - 32) * 5) / 9).toFixed(1)} °C`
      : `${Math.round(slot.waterTempF)} °F`;
    document.getElementById("wxWaterTemp").textContent = waterVal;
    document.getElementById("wxWetsuit").textContent = a.wetsuit;

    const uv = Math.round(slot.uvIndex);
    document.getElementById("wxUvVal").textContent = `UV ${uv}`;
    document.getElementById("wxUvLevel").textContent = uv >= 8 ? "Very High" : uv >= 6 ? "High" : uv >= 3 ? "Moderate" : "Low";
    document.getElementById("wxSunscreen").textContent = uv >= 5 ? "Reapply SPF 50+" : "Low UV exposure";

    document.getElementById("wxRainProb").textContent = `${slot.precipProb}% Rain`;
    document.getElementById("wxCloudCover").textContent = `${slot.cloudCover}% Cloud Cover`;

    const sr = this.bundle.sunrise ? new Date(this.bundle.sunrise).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "6:25 AM";
    const ss = this.bundle.sunset ? new Date(this.bundle.sunset).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "7:15 PM";
    document.getElementById("wxSunset").textContent = `Set ${ss}`;
    document.getElementById("wxSunrise").textContent = `Rise ${sr}`;

    // Swell Trains & Wave Physics
    document.getElementById("tideStationLabel").textContent = `NOAA #${spot.noaaStationId}`;
    document.getElementById("mapCoordsLabel").textContent = `${spot.lat.toFixed(2)}°N, ${Math.abs(spot.lon).toFixed(2)}°W`;
    document.getElementById("advAlign").textContent = a.swellAlignLabel;

    const priStr = this.isMetric
      ? `${slot.swellHeightM.toFixed(1)}m @ ${slot.swellPeriodS}s`
      : `${(slot.swellHeightM * 3.28084).toFixed(1)}ft @ ${slot.swellPeriodS}s`;
    document.getElementById("advPrimarySwell").textContent = priStr;
    document.getElementById("advPrimaryDir").textContent = `${slot.swellDir}° ${SurfAnalyticsEngine.degToCompass(slot.swellDir)} · Primary`;

    const secStr = this.isMetric
      ? `${slot.secSwellHeightM.toFixed(1)}m @ ${slot.secSwellPeriodS}s`
      : `${(slot.secSwellHeightM * 3.28084).toFixed(1)}ft @ ${slot.secSwellPeriodS}s`;
    document.getElementById("advSecSwell").textContent = secStr;
    document.getElementById("advSecDir").textContent = `${Math.round(slot.secSwellDir)}° ${SurfAnalyticsEngine.degToCompass(slot.secSwellDir)} · Secondary`;

    document.getElementById("advEnergy").textContent = `${a.energyKj} kJ`;
    document.getElementById("advSpotWindow").textContent = `Ideal: ${spot.idealSwellDeg[0]}°–${spot.idealSwellDeg[1]}° | Offshore: ${spot.offshoreWindDeg}°`;

    this.renderCharts();
    this.renderDaysAndTable();
    this.renderSurfCams();
    this.syncWavePov();
  }

  renderCharts() {
    const dayStartIdx = this.selectedDayIndex * 24;
    const hourly24 = this.bundle.hourly.slice(dayStartIdx, dayStartIdx + 24);
    const activeSlot =
      this.bundle.hourly.find(h => h.timestamp === this.activeSlotTimestamp) ||
      this.bundle.hourly[0];

    ChartRenderer.renderTideCanvas(
      document.getElementById("tideCanvas"),
      hourly24,
      this.bundle.hiloPredictions,
      this.activeSlotTimestamp,
      this.isMetric,
      (hourOffset) => {
        const slot = hourly24[hourOffset];
        if (slot) this.selectTimestamp(slot.timestamp, false);
      }
    );

    const sampled3Hr = [];
    for (let i = 0; i < this.bundle.hourly.length; i += 3) {
      const slot = this.bundle.hourly[i];
      const analysis = SurfAnalyticsEngine.analyzeSlot(slot, this.currentSpot, this.bundle.hiloPredictions);
      sampled3Hr.push({ slot, analysis });
    }

    ChartRenderer.renderSwellCanvas(
      document.getElementById("swellCanvas"),
      sampled3Hr,
      this.activeSlotTimestamp,
      this.isMetric,
      (ts) => this.selectTimestamp(ts, false)
    );

    ChartRenderer.renderSwellMapCanvas(
      document.getElementById("swellMapCanvas"),
      this.currentSpot,
      activeSlot,
      () => {
        ChartRenderer.renderSwellMapCanvas(
          document.getElementById("swellMapCanvas"),
          this.currentSpot,
          activeSlot,
          () => {}
        );
      }
    );
  }

  renderDaysAndTable() {
    const strip = document.getElementById("dayStrip");
    strip.innerHTML = "";

    for (let d = 0; d < 7; d++) {
      const daySlice = this.bundle.hourly.slice(d * 24, (d + 1) * 24);
      if (!daySlice.length) continue;

      const repSlot = daySlice[9] || daySlice[0];
      const repA = SurfAnalyticsEngine.analyzeSlot(repSlot, this.currentSpot, this.bundle.hiloPredictions);

      const dateObj = new Date(repSlot.timestamp);
      const dayName = d === 0 ? "Today" : dateObj.toLocaleDateString([], { weekday: "short", day: "numeric" });
      const sizeStr = this.isMetric
        ? `${(repA.minFaceFt * 0.3048).toFixed(1)}–${(repA.maxFaceFt * 0.3048).toFixed(1)}m`
        : `${repA.minFaceFt}–${repA.maxFaceFt}ft`;

      const card = document.createElement("button");
      card.type = "button";
      card.className = `day-card ${d === this.selectedDayIndex ? "active" : ""}`;
      card.innerHTML = `
        <div class="day-title">${dayName}</div>
        <div class="day-size">${sizeStr}</div>
        <div class="day-sub">${repA.windLabel}</div>
      `;

      card.addEventListener("click", () => {
        this.selectedDayIndex = d;
        this.selectTimestamp(repSlot.timestamp, false);
      });

      strip.appendChild(card);
    }

    const tbody = document.getElementById("hourlyTableBody");
    tbody.innerHTML = "";
    const daySlice = this.bundle.hourly.slice(this.selectedDayIndex * 24, (this.selectedDayIndex + 1) * 24);

    for (let i = 0; i < daySlice.length; i += 3) {
      const slot = daySlice[i];
      const a = SurfAnalyticsEngine.analyzeSlot(slot, this.currentSpot, this.bundle.hiloPredictions);

      const tr = document.createElement("tr");
      // Rows are 3-hour blocks, so the block holding the selected hour is the active one
      const isActive = this.activeSlotTimestamp >= slot.timestamp &&
        (i + 3 >= daySlice.length || this.activeSlotTimestamp < daySlice[i + 3].timestamp);
      if (isActive) tr.classList.add("row-active");

      const timeStr = new Date(slot.timestamp).toLocaleTimeString([], { hour: "numeric" });
      const faceStr = this.isMetric
        ? `${(a.minFaceFt * 0.3048).toFixed(1)}–${(a.maxFaceFt * 0.3048).toFixed(1)}m`
        : `${a.minFaceFt}–${a.maxFaceFt}ft`;
      const swellStr = this.isMetric
        ? `${slot.swellHeightM.toFixed(1)}m @ ${slot.swellPeriodS}s ${SurfAnalyticsEngine.degToCompass(slot.swellDir)}`
        : `${(slot.swellHeightM * 3.28084).toFixed(1)}ft @ ${slot.swellPeriodS}s ${SurfAnalyticsEngine.degToCompass(slot.swellDir)}`;
      const windStr = this.isMetric
        ? `${Math.round(slot.windSpeedKmh)}km/h ${a.windLabel}`
        : `${Math.round(a.windMph)}mph ${a.windLabel}`;

      tr.innerHTML = `
        <td class="col-num">${isActive ? '<span class="eq"><i></i><i></i><i></i></span>' : i / 3 + 1}</td>
        <td class="col-time"><b>${timeStr}</b></td>
        <td><b>${faceStr}</b></td>
        <td>${swellStr}</td>
        <td>${a.energyKj} kJ</td>
        <td>${windStr}</td>
        <td><b>${a.crowdLabel}</b> (${a.crowdScore})</td>
        <td><b>${a.kookLabel}</b> (${a.kookScore})</td>
      `;

      tr.addEventListener("click", () => {
        this.selectTimestamp(slot.timestamp, false);
      });

      tbody.appendChild(tr);
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new AppController();
});
