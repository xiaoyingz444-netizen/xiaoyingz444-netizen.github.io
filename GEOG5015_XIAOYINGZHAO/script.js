mapboxgl.accessToken = "pk.eyJ1IjoiY2Fzc2lleHlzZGQiLCJhIjoiY21rY2p5ZnEwMDFyeDNlczl0NDJ4anA0MiJ9.dON6aIHJ5oqIiLZT8W6gxA";

const RESTAURANTS_URL =
  "https://raw.githubusercontent.com/xiaoyingz444-netizen/glasgow_map/main/restaurants.geojson";

const STATIONS_URL =
  "https://raw.githubusercontent.com/xiaoyingz444-netizen/glasgow_map/main/subway.geojson";

const STYLE_URL = "mapbox://styles/cassiexysdd/cmlqto9h2001101s95ej30282";

const RESTAURANT_LAYER_ID = "restaurants-73n52x";
const SUBWAY_LAYER_ID = "subway-3ge8g0";

const ALLOWED_TYPES_DEFAULT = [
  "Restaurant/Cafe/Canteen",
  "Takeaway/sandwich shop"
];

const SRC_NEAR_STN = "nearestStation";
const SRC_NEAR_LINE = "nearestLine";
const LYR_NEAR_STN = "nearest-station-core";
const LYR_NEAR_GLOW = "nearest-station-glow";
const LYR_NEAR_LINE = "nearest-line-layer";

const SRC_HOVER = "hoverHighlight";
const LYR_HOVER = "hover-highlight-layer";

const map = new mapboxgl.Map({
  container: "map",
  style: STYLE_URL,
  center: [-4.2518, 55.8642],
  zoom: 12
});
map.addControl(new mapboxgl.NavigationControl());

function haversineMeters(lon1, lat1, lon2, lat2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchGeoJSON(url, label) {
  const res = await fetch(url);
  console.log(label, "status:", res.status, res.statusText);
  const text = await res.text();
  if (!res.ok) throw new Error(`${label} fetch failed: ${res.status} ${res.statusText}`);
  return JSON.parse(text);
}

function isPointLike(f) {
  const t = f?.geometry?.type;
  return t === "Point" || t === "Poi";
}

function extractFHRSInfo(feature) {
  const p = feature.properties || {};
  const name = p.BusinessName || "Restaurant";
  const parts = [p.AddressLine1, p.AddressLine2, p.AddressLine3, p.PostCode].filter(
    (x) => x && String(x).trim() !== ""
  );
  const address = parts.length ? parts.join(", ") : "Address not available";
  const businessType = p.BusinessType || "N/A";
  const rating = p.RatingValue || "N/A";
  const ratingDate = p.RatingDate || "N/A";
  return { name, address, businessType, rating, ratingDate };
}

function ratingBadgeHTML(ratingValue, ratingDate) {
  const v = String(ratingValue || "N/A");
  let bg = "#6c757d";
  if (v.toLowerCase().includes("pass")) bg = "#2ecc71";
  else if (v.toLowerCase().includes("improvement")) bg = "#f39c12";
  else if (v.toLowerCase().includes("awaiting")) bg = "#95a5a6";
  else if (v.toLowerCase().includes("fail")) bg = "#e74c3c";

  const date = ratingDate && ratingDate !== "N/A" ? ` (${ratingDate})` : "";
  return `<span style="display:inline-block;padding:2px 10px;border-radius:999px;background:${bg};color:#fff;font-weight:900;font-size:12px;">${v}${date}</span>`;
}

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function scoreMatch(q, name) {
  if (!name) return -1;
  if (name === q) return 1000;
  if (name.includes(q)) return 500 + q.length;

  const qWords = q.split(" ");
  const nWords = new Set(name.split(" "));
  let hits = 0;
  for (const w of qWords) if (nWords.has(w)) hits++;
  return hits * 10;
}

const hoverPopup = new mapboxgl.Popup({
  closeButton: false,
  closeOnClick: false,
  offset: 12
});
const clickPopup = new mapboxgl.Popup({ offset: 12 });
const stationPopup = new mapboxgl.Popup({ offset: 10 });

let restaurantsData = null; // filtered
let stationsData = null;
let stationsReady = false;

let currentAllowedTypes = ALLOWED_TYPES_DEFAULT.slice();

const chipType = () => document.getElementById("chipType");
const chipCount = () => document.getElementById("chipCount");

function updateChips() {
  const t = currentAllowedTypes.length === 2 ? "All" : currentAllowedTypes[0];
  if (chipType()) chipType().textContent = `Type: ${t}`;
  const n = restaurantsData?.features?.length || 0;
  if (chipCount()) chipCount().textContent = `Showing: ${n}`;
}

function applyRestaurantFilter(selectedValue) {
  if (!selectedValue || selectedValue === "ALL") {
    currentAllowedTypes = ALLOWED_TYPES_DEFAULT.slice();
  } else {
    currentAllowedTypes = [selectedValue];
  }

  if (map.getLayer(RESTAURANT_LAYER_ID)) {
    map.setFilter(RESTAURANT_LAYER_ID, [
      "in",
      ["get", "BusinessType"],
      ["literal", currentAllowedTypes]
    ]);
  }

  if (restaurantsData && restaurantsData.featuresAll) {
    restaurantsData.features = restaurantsData.featuresAll.filter((f) => {
      const t = f?.properties?.BusinessType;
      return isPointLike(f) && currentAllowedTypes.includes(t);
    });
  }

  updateChips();
}

function fitToFilteredRestaurants() {
  if (!restaurantsData?.features?.length) return;
  const coords = restaurantsData.features
    .map((f) => f.geometry.coordinates)
    .filter(Boolean);
  if (!coords.length) return;

  const b = coords.reduce(
    (bb, c) => bb.extend(c),
    new mapboxgl.LngLatBounds(coords[0], coords[0])
  );
  map.fitBounds(b, { padding: { top: 90, bottom: 90, left: 420, right: 90 }, maxZoom: 13 });
}

function clearNearest() {
  if (map.getSource(SRC_NEAR_STN)) map.getSource(SRC_NEAR_STN).setData({ type: "FeatureCollection", features: [] });
  if (map.getSource(SRC_NEAR_LINE)) map.getSource(SRC_NEAR_LINE).setData({ type: "FeatureCollection", features: [] });
}

function setHoverHighlight(lngLatOrNull) {
  if (!map.getSource(SRC_HOVER)) return;
  if (!lngLatOrNull) {
    map.getSource(SRC_HOVER).setData({ type: "FeatureCollection", features: [] });
    return;
  }
  map.getSource(SRC_HOVER).setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [lngLatOrNull.lng, lngLatOrNull.lat] },
        properties: {}
      }
    ]
  });
}

function pulseNearestStation() {
  if (!map.getLayer(LYR_NEAR_GLOW)) return;

  let alive = true;
  const t0 = performance.now();

  const animate = (t) => {
    const k = Math.min((t - t0) / 900, 1);
    const radius = 28 - 10 * k;           
    const opacity = 0.55 - 0.18 * k;     
    map.setPaintProperty(LYR_NEAR_GLOW, "circle-radius", radius);
    map.setPaintProperty(LYR_NEAR_GLOW, "circle-opacity", opacity);

    if (k < 1 && alive) requestAnimationFrame(animate);
  };

  requestAnimationFrame(animate);
  setTimeout(() => (alive = false), 1000);
}

map.on("load", async () => {

  restaurantsData = await fetchGeoJSON(RESTAURANTS_URL, "restaurants");
  restaurantsData.featuresAll = (restaurantsData.features || []).slice();


  try {
    stationsData = await fetchGeoJSON(STATIONS_URL, "stations");
    stationsReady = true;
  } catch (e) {
    stationsReady = false;
    stationsData = null;
    console.warn("Stations not loaded:", e);
  }

  applyRestaurantFilter("ALL");
  fitToFilteredRestaurants();


  map.addSource(SRC_NEAR_STN, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] }
  });
  map.addSource(SRC_NEAR_LINE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] }
  });
  map.addSource(SRC_HOVER, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] }
  });


  map.addLayer({
    id: LYR_HOVER,
    type: "circle",
    source: SRC_HOVER,
    paint: {
      "circle-radius": 14,
      "circle-color": "rgba(255,105,180,0.28)",
      "circle-opacity": 1,
      "circle-stroke-width": 3,
      "circle-stroke-color": "rgba(255,105,180,0.85)"
    }
  });

 
  map.addLayer({
    id: LYR_NEAR_LINE,
    type: "line",
    source: SRC_NEAR_LINE,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#00e5ff",
      "line-width": 4,
      "line-opacity": 0.85,
      "line-dasharray": [1.2, 1.2]
    }
  });

  
  map.addLayer({
    id: LYR_NEAR_GLOW,
    type: "circle",
    source: SRC_NEAR_STN,
    paint: {
      "circle-radius": 18,
      "circle-color": "#00e5ff",
      "circle-opacity": 0.35,
      "circle-blur": 0.85
    }
  });

  map.addLayer({
    id: LYR_NEAR_STN,
    type: "circle",
    source: SRC_NEAR_STN,
    paint: {
      "circle-radius": 9,
      "circle-color": "#00e5ff",
      "circle-opacity": 0.95,
      "circle-stroke-width": 3,
      "circle-stroke-color": "#ffffff"
    }
  });


  map.on("mousemove", (e) => {
    const features = map.queryRenderedFeatures(e.point, {
      layers: [RESTAURANT_LAYER_ID]
    });

    if (!features.length) {
      hoverPopup.remove();
      setHoverHighlight(null);
      map.getCanvas().style.cursor = "";
      return;
    }

    map.getCanvas().style.cursor = "pointer";
    const f = features[0];
    const { name, address, businessType, rating, ratingDate } = extractFHRSInfo(f);

    setHoverHighlight(e.lngLat);

    hoverPopup
      .setLngLat(e.lngLat)
      .setHTML(`
        <div>
          <div style="font-weight:900;font-size:16px;margin-bottom:6px;">${name}</div>
          <div style="margin:4px 0;"><b>Address:</b> ${address}</div>
          <div style="margin:4px 0;"><b>Type:</b> ${businessType}</div>
          <div style="margin:4px 0;"><b>Rating:</b> ${ratingBadgeHTML(rating, ratingDate)}</div>
        </div>
      `)
      .addTo(map);
  });

  map.on("mouseleave", RESTAURANT_LAYER_ID, () => {
    hoverPopup.remove();
    setHoverHighlight(null);
    map.getCanvas().style.cursor = "";
  });


  map.on("click", (e) => {
    const features = map.queryRenderedFeatures(e.point, { layers: [RESTAURANT_LAYER_ID] });
    if (!features.length) return;

    hoverPopup.remove();
    stationPopup.remove();

    const f = features[0];
    console.log("CLICKED restaurant properties:", f.properties);

    const [rLon, rLat] = f.geometry.coordinates;
    const { name, address, businessType, rating, ratingDate } = extractFHRSInfo(f);

    // stations not available
    if (!stationsReady) {
      clickPopup
        .setLngLat([rLon, rLat])
        .setHTML(`
          <div style="font-weight:900;font-size:16px;margin-bottom:6px;">${name}</div>
          <div style="margin:4px 0;"><b>Address:</b> ${address}</div>
          <div style="margin:4px 0;"><b>Type:</b> ${businessType}</div>
          <div style="margin:4px 0;"><b>Rating:</b> ${ratingBadgeHTML(rating, ratingDate)}</div>
          <div style="margin-top:8px;color:#666;">Stations data not loaded.</div>
        `)
        .addTo(map);
      return;
    }

    let nearest = null;
    let minD = Infinity;

    for (const s of stationsData.features || []) {
      if (!isPointLike(s)) continue;
      const [sLon, sLat] = s.geometry.coordinates;
      const d = haversineMeters(rLon, rLat, sLon, sLat);
      if (d < minD) {
        minD = d;
        nearest = s;
      }
    }
    if (!nearest) return;

    const stationName =
      nearest?.properties?.StationName ||
      nearest?.properties?.name ||
      nearest?.properties?.station_name ||
      "Station";

    const distM = Math.round(minD);
    const [sLon, sLat] = nearest.geometry.coordinates;

    clickPopup
      .setLngLat([rLon, rLat])
      .setHTML(`
        <div style="font-weight:900;font-size:16px;margin-bottom:6px;">${name}</div>
        <div style="margin:4px 0;"><b>Address:</b> ${address}</div>
        <div style="margin:4px 0;"><b>Type:</b> ${businessType}</div>
        <div style="margin:4px 0;"><b>Rating:</b> ${ratingBadgeHTML(rating, ratingDate)}</div>
        <hr style="border:none;border-top:1px solid rgba(0,0,0,0.1);margin:10px 0;">
        <div style="margin:4px 0;"><b>Nearest station:</b> ${stationName}</div>
        <div style="margin:4px 0;"><b>Distance:</b> ${distM} m</div>
      `)
      .addTo(map);

   
    const toggleLineEl = document.getElementById("toggleLine");
    const showLine = toggleLineEl ? !!toggleLineEl.checked : true;

    if (showLine) {
      map.getSource(SRC_NEAR_STN).setData({
        type: "FeatureCollection",
        features: [
          { type: "Feature", geometry: { type: "Point", coordinates: [sLon, sLat] } }
        ]
      });

      map.getSource(SRC_NEAR_LINE).setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: [
                [rLon, rLat],
                [sLon, sLat]
              ]
            }
          }
        ]
      });

   
      const bb = new mapboxgl.LngLatBounds();
      bb.extend([rLon, rLat]);
      bb.extend([sLon, sLat]);
      map.fitBounds(bb, {
        padding: { top: 90, bottom: 90, left: 420, right: 90 },
        maxZoom: 15
      });

 
      pulseNearestStation();
    }
  });

 
  map.on("click", (e) => {
    const features = map.queryRenderedFeatures(e.point, { layers: [SUBWAY_LAYER_ID] });
    if (!features.length) return;

    hoverPopup.remove();

    const f = features[0];
    const [sLon, sLat] = f.geometry.coordinates;
    const stationName =
      f.properties?.StationName ||
      f.properties?.name ||
      f.properties?.station_name ||
      "Subway station";

    stationPopup.setLngLat([sLon, sLat]).setHTML(`<b>${stationName}</b>`).addTo(map);
  });

 
  const toggleStationsEl = document.getElementById("toggleStations");
  const toggleLineEl = document.getElementById("toggleLine");

  function applyVisibility() {
   
    if (toggleStationsEl && map.getLayer(SUBWAY_LAYER_ID)) {
      map.setLayoutProperty(
        SUBWAY_LAYER_ID,
        "visibility",
        toggleStationsEl.checked ? "visible" : "none"
      );
    }


    if (toggleLineEl && map.getLayer(LYR_NEAR_LINE) && map.getLayer(LYR_NEAR_STN)) {
      const v = toggleLineEl.checked ? "visible" : "none";
      map.setLayoutProperty(LYR_NEAR_LINE, "visibility", v);
      map.setLayoutProperty(LYR_NEAR_STN, "visibility", v);
      map.setLayoutProperty(LYR_NEAR_GLOW, "visibility", v);

      if (!toggleLineEl.checked) clearNearest();
    }
  }

  applyVisibility();
  if (toggleStationsEl) toggleStationsEl.addEventListener("change", applyVisibility);
  if (toggleLineEl) toggleLineEl.addEventListener("change", applyVisibility);


  document.querySelectorAll('input[name="bizType"]').forEach((r) => {
    r.addEventListener("change", () => {
      hoverPopup.remove();
      clickPopup.remove();
      stationPopup.remove();
      setHoverHighlight(null);
      clearNearest();

      applyRestaurantFilter(r.value);
      fitToFilteredRestaurants();
    });
  });


  const searchBox = document.getElementById("searchBox");
  const searchBtn = document.getElementById("searchBtn");
  const searchMsg = document.getElementById("searchMsg");

  function showTempMsg(text) {
    if (!searchMsg) return;
    searchMsg.textContent = text;
    setTimeout(() => {
      if (searchMsg.textContent === text) searchMsg.textContent = "";
    }, 2200);
  }

  function findBestMatch(query) {
    const q = norm(query);
    if (!q) return null;

    let best = null;
    let bestScore = -1;

    for (const f of restaurantsData.features || []) {
      const bn = norm(f.properties?.BusinessName);
      const sc = scoreMatch(q, bn);
      if (sc > bestScore) {
        bestScore = sc;
        best = f;
      }
    }
    if (bestScore < 10) return null;
    return best;
  }

  function doSearch() {
    const q = searchBox ? searchBox.value : "";
    if (!String(q).trim()) {
      showTempMsg("Please type a restaurant name.");
      return;
    }

    const match = findBestMatch(q);
    if (!match) {
      showTempMsg("No match found in current filter.");
      return;
    }

    const [lon, lat] = match.geometry.coordinates;
    const { name } = extractFHRSInfo(match);

    showTempMsg(`Found: ${name}. Zooming in…`);
    map.flyTo({ center: [lon, lat], zoom: 15 });
  }

  if (searchBtn) searchBtn.addEventListener("click", doSearch);
  if (searchBox) {
    searchBox.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });
  }
});