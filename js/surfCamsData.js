/**
 * Verified public surf cam directories and live cam portal links for key spots,
 * plus smart regional fallback links for all 114 beaches and custom YouTube/HLS
 * embed persistence in localStorage.
 */

const SPOT_CAMS = {
  // Florida
  fl_melbourneshores: [
    { label: "SurfGuru · Melbourne Beach", url: "https://surfguru.com/melbourne-beach-surf-report", note: "Free regional report & cam portal" },
    { label: "The Surfers View · Melbourne", url: "https://thesurfersview.com/", note: "Florida Space Coast beach cams" },
    { label: "Sebastian Inlet Official Cam", url: "https://www.sebastianinletcam.com/", note: "Nearby North Jetty HD cam" }
  ],
  fl_melbournebch: [
    { label: "SurfGuru · Melbourne Beach", url: "https://surfguru.com/melbourne-beach-surf-report", note: "Local Space Coast cam portal" },
    { label: "Sebastian Inlet Official Cam", url: "https://www.sebastianinletcam.com/", note: "Nearby North Jetty HD cam" }
  ],
  fl_sebastian: [
    { label: "Sebastian Inlet Official Cam", url: "https://www.sebastianinletcam.com/", note: "Official HD North Jetty & First Peak" },
    { label: "SurfGuru · Sebastian Inlet", url: "https://surfguru.com/sebastian-inlet-surf-report", note: "Live cam portal & local report" }
  ],
  fl_indialantic: [
    { label: "SurfGuru · Indialantic / Melbourne", url: "https://surfguru.com/melbourne-beach-surf-report", note: "Nearest live Space Coast feed" },
    { label: "LiveBeaches · Florida", url: "https://www.livebeaches.com/", note: "Public beach cam directory" }
  ],
  fl_satellite: [
    { label: "SurfGuru · Satellite Beach", url: "https://surfguru.com/melbourne-beach-surf-report", note: "Space Coast surf cam portal" },
    { label: "Sebastian Inlet Official Cam", url: "https://www.sebastianinletcam.com/", note: "Nearby HD inlet feed" }
  ],
  fl_cocoa: [
    { label: "SurfGuru · Cocoa Beach Pier", url: "https://surfguru.com/cocoa-beach-pier-surf-report", note: "Free Pier report & cam link" },
    { label: "LiveBeaches · Cocoa Beach", url: "https://www.livebeaches.com/", note: "Public Florida cams" }
  ],
  fl_nsb: [
    { label: "LiveBeaches · New Smyrna", url: "https://www.livebeaches.com/", note: "Public Florida inlet cam directory" },
    { label: "SurfGuru · Central Florida", url: "https://surfguru.com/", note: "Regional surf cam network" }
  ],
  fl_ponce: [
    { label: "SurfGuru · Ponce Inlet", url: "https://surfguru.com/", note: "Regional inlet cam network" },
    { label: "LiveBeaches · Florida", url: "https://www.livebeaches.com/", note: "Free coastal cam directory" }
  ],
  // LA & SoCal
  ca_venice: [
    { label: "YouTube Live · Venice Beach Cam", url: "https://www.youtube.com/results?search_query=venice+beach+live+surf+cam", note: "24/7 public live streams (e.g., Venice Vive)" },
    { label: "Surfline · Venice Breakwater", url: "https://www.surfline.com/", note: "Commercial cam portal (external)" }
  ],
  ca_santamonica: [
    { label: "YouTube Live · Santa Monica Cam", url: "https://www.youtube.com/results?search_query=santa+monica+pier+live+cam", note: "Public beach & pier live streams" },
    { label: "LiveBeaches · California", url: "https://www.livebeaches.com/", note: "Public SoCal cam directory" }
  ],
  ca_malibu: [
    { label: "HDOnTap · Malibu Surf Cam", url: "https://hdontap.com/", note: "Free public Malibu coastal streams" },
    { label: "YouTube Live · Malibu Surfrider", url: "https://www.youtube.com/results?search_query=malibu+surfrider+live+surf+cam", note: "Community live streams" }
  ],
  ca_hb: [
    { label: "HBCams · Huntington Beach Pier", url: "https://hbcams.com/", note: "Free HD pier & surf cams" },
    { label: "YouTube Live · Huntington Beach", url: "https://www.youtube.com/results?search_query=huntington+beach+pier+live+cam", note: "24/7 pier live streams" }
  ],
  ca_trestles: [
    { label: "Surfline · Lower Trestles", url: "https://www.surfline.com/", note: "Multi-angle cam (external)" },
    { label: "YouTube Live · San Clemente / Trestles", url: "https://www.youtube.com/results?search_query=san+clemente+trestles+live+surf+cam", note: "Regional live cams" }
  ],
  // Hawaii
  hi_pipeline: [
    { label: "Explore.org · Banzai Pipeline Live", url: "https://explore.org/", note: "Free 24/7 North Shore cam network" },
    { label: "YouTube Live · Pipeline Cam", url: "https://www.youtube.com/results?search_query=banzai+pipeline+explore+org+live+cam", note: "Live winter swell feed" }
  ],
  hi_backdoor: [
    { label: "Explore.org · Pipeline / Backdoor Live", url: "https://explore.org/", note: "Free 24/7 North Shore cam" },
    { label: "YouTube Live · Pipeline Cam", url: "https://www.youtube.com/results?search_query=banzai+pipeline+explore+org+live+cam", note: "Live reef view" }
  ],
  hi_waikiki: [
    { label: "YouTube Live · Waikiki Beach Cam", url: "https://www.youtube.com/results?search_query=waikiki+beach+live+surf+cam", note: "24/7 South Shore live feeds (Ozolio / Aquarium)" },
    { label: "Explore.org · Hawaii Cams", url: "https://explore.org/", note: "Free Oahu coastal cams" }
  ],
  hi_waimea: [
    { label: "Explore.org · Oahu North Shore", url: "https://explore.org/", note: "Nearby North Shore cam feeds" },
    { label: "YouTube Live · Waimea Bay", url: "https://www.youtube.com/results?search_query=waimea+bay+live+cam", note: "Public live streams" }
  ],
  // NorCal
  nc_steamer: [
    { label: "YouTube Live · Steamer Lane", url: "https://www.youtube.com/results?search_query=steamer+lane+santa+cruz+live+surf+cam", note: "Santa Cruz lighthouse live feeds" },
    { label: "Surfline · Steamer Lane", url: "https://www.surfline.com/", note: "Commercial HD cam (external)" }
  ],
  nc_pacifica: [
    { label: "YouTube Live · Pacifica Linda Mar", url: "https://www.youtube.com/results?search_query=pacifica+linda+mar+live+surf+cam", note: "Public bay live cams" },
    { label: "LiveBeaches · NorCal", url: "https://www.livebeaches.com/", note: "Coastal cam directory" }
  ]
};

const REGION_FEATURED = {
  Florida: { label: "Sebastian Inlet HD Cam", url: "https://www.sebastianinletcam.com/", note: "Free Space Coast HD cam" },
  "LA & SoCal": { label: "HBCams · Huntington Pier", url: "https://hbcams.com/", note: "Free SoCal pier HD cam" },
  NorCal: { label: "LiveBeaches · California", url: "https://www.livebeaches.com/", note: "Free coastal cam directory" },
  Hawaii: { label: "Explore.org · Hawaii Live", url: "https://explore.org/", note: "Free 24/7 Oahu cams" },
  "East Coast": { label: "The Surfers View · East Coast", url: "https://thesurfersview.com/", note: "Regional Atlantic cam network" },
  "Gulf & PNW": { label: "LiveBeaches · Coastal Cams", url: "https://www.livebeaches.com/", note: "Free US coastal cam directory" }
};

export class SurfCamsData {
  static STORAGE_KEY = "swell_custom_cams_v1";

  static getCamsForSpot(spot) {
    const cleanName = spot.name.replace(/\([^)]*\)/g, "").trim();
    const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanName + " live surf cam")}`;
    const surflineSearchUrl = `https://www.surfline.com/search/${encodeURIComponent(cleanName)}`;

    const curated = SPOT_CAMS[spot.id];
    const links = curated
      ? [...curated]
      : [
          REGION_FEATURED[spot.region] || { label: "LiveBeaches Directory", url: "https://www.livebeaches.com/", note: "Public beach cam directory" },
          { label: `YouTube Live · ${cleanName}`, url: ytSearchUrl, note: "Search active public live streams" }
        ];

    if (!links.some(l => l.url.includes("surfline.com"))) {
      links.push({ label: `Surfline · ${cleanName}`, url: surflineSearchUrl, note: "Official cam portal (external tab)" });
    }

    return {
      links,
      ytSearchUrl,
      hasCuratedCam: Boolean(curated),
      customEmbedUrl: SurfCamsData.getCustomEmbed(spot.id)
    };
  }

  static loadCustomMap() {
    try {
      return JSON.parse(localStorage.getItem(SurfCamsData.STORAGE_KEY) || "{}");
    } catch {
      return {};
    }
  }

  static getCustomEmbed(spotId) {
    const map = SurfCamsData.loadCustomMap();
    return map[spotId] || "";
  }

  static normalizeEmbedUrl(rawUrl) {
    const trimmed = (rawUrl || "").trim();
    if (!trimmed) return "";

    // Convert standard YouTube watch / youtu.be / live links to embeddable iframe URLs
    try {
      const u = new URL(trimmed);
      if (u.hostname.includes("youtube.com")) {
        if (u.pathname.startsWith("/embed/")) return trimmed;
        if (u.pathname.startsWith("/live/")) {
          const id = u.pathname.split("/live/")[1].split("/")[0];
          return `https://www.youtube.com/embed/${id}?autoplay=0&rel=0`;
        }
        const v = u.searchParams.get("v");
        if (v) return `https://www.youtube.com/embed/${v}?autoplay=0&rel=0`;
      }
      if (u.hostname === "youtu.be") {
        const id = u.pathname.replace("/", "").split("/")[0];
        if (id) return `https://www.youtube.com/embed/${id}?autoplay=0&rel=0`;
      }
      if (u.protocol === "https:" || u.protocol === "http:") {
        return trimmed;
      }
    } catch {
      return "";
    }
    return "";
  }

  static saveCustomEmbed(spotId, rawUrl) {
    const map = SurfCamsData.loadCustomMap();
    const normalized = SurfCamsData.normalizeEmbedUrl(rawUrl);
    if (normalized) map[spotId] = normalized;
    else delete map[spotId];
    try {
      localStorage.setItem(SurfCamsData.STORAGE_KEY, JSON.stringify(map));
    } catch {}
    return normalized;
  }
}
