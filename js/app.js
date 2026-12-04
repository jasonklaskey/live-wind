import {
  cardinal,
  directionPhrase,
  strength,
  STRENGTHS,
  formatSpeed,
  unitLabel,
  formatUpdated,
  formatDay,
  ymdAdd,
  calmestTeeHour,
  rainWindows,
  formatRainWindow,
  NO_RAIN,
  formatDistance,
  agoLabel,
  countdownLabel,
  nearestCourse,
  filterCourses,
  groupByProvince,
  weatherScene,
  caddieAdvise,
  DEFAULT_BAG,
  wrap180,
} from "./wind.js";

const FAV_KEY = "livewind.favourites";
const UNIT_KEY = "livewind.units";
const CACHE_KEY = "livewind.cache";
const HINT_KEY = "livewind.installDismissed";
const WAKE_KEY = "livewind.keepAwake";
const GEO_KEY = "livewind.geoNames";
const BAG_KEY = "livewind.bag";
const CADDIE_DIST_KEY = "livewind.caddieDistance";
const CADDIE_SHOT_KEY = "livewind.caddieShot";
const MAX_FAVOURITES = 8;
const REFRESH_MS = 4 * 60 * 1000;

const METEO_FORECAST = "https://api.open-meteo.com/v1/forecast";
const NOMINATIM_REVERSE = "https://nominatim.openstreetmap.org/reverse";

const app = document.getElementById("app");
const sheet = document.getElementById("sheet");
const searchInput = document.getElementById("search-input");
const searchOpen = document.getElementById("search-open");
const hoursEl = document.getElementById("hours");
const needle = document.getElementById("needle");

const state = {
  mode: "geo",
  geo: null,
  place: null,
  favourites: [],
  units: "kmh",
  reading: null,
  fetchedAt: 0,
  status: "locating",
  error: "",
  stale: false,
  offline: !navigator.onLine,
  refreshing: false,
  day: "today",
  selectedHour: null,
  centerHour: false,
  homeCountry: null,
  courses: [],
  nearest: null,
  caddieDistance: 100,
  caddieShot: 0,
  caddieHeading: false,
  bag: DEFAULT_BAG.map((club) => ({ ...club })),
};

let reqId = 0;
let shownDeg = 0;
let toastTimer = 0;

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function validElevation(value) {
  if (value == null || Number.isNaN(Number(value))) return null;
  const n = Number(value);
  if (n < -100 || n > 6000) return null;
  return n;
}

function near(a, b, deg) {
  if (!a || !b) return false;
  return Math.abs(a.latitude - b.latitude) < deg && Math.abs(a.longitude - b.longitude) < deg;
}

function serialize(place) {
  return {
    id: place.id,
    name: place.name,
    locality: place.locality || null,
    admin1: place.admin1 || null,
    country: place.country || null,
    countryCode: place.countryCode || null,
    latitude: place.latitude,
    longitude: place.longitude,
    elevation: place.elevation ?? null,
    timezone: place.timezone || null,
    kind: place.kind || "place",
    source: place.source || null,
  };
}

function activePlace() {
  return state.mode === "geo" ? state.geo : state.place;
}

function likelyCountry() {
  if (state.homeCountry) return state.homeCountry;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === "Africa/Johannesburg") return "ZA";
  return null;
}

function setText(id, text) {
  const node = document.getElementById(id);
  if (node.textContent !== text) node.textContent = text;
}

function toast(message) {
  const node = document.getElementById("toast");
  node.textContent = message;
  node.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("is-on"), 2400);
}

function svgEl(name, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function polar(deg, radius) {
  const rad = (deg * Math.PI) / 180;
  return [160 + radius * Math.sin(rad), 160 - radius * Math.cos(rad)];
}

function wedgePath() {
  const spread = 11;
  const inner = 132;
  const outer = 147;
  const point = (deg, radius) => polar(deg, radius);
  const [x1, y1] = point(-spread / 2, outer);
  const [x2, y2] = point(spread / 2, outer);
  const [ix1, iy1] = point(-spread / 2, inner);
  const [ix2, iy2] = point(spread / 2, inner);
  return `M ${ix1} ${iy1} L ${x1} ${y1} A ${outer} ${outer} 0 0 0 ${x2} ${y2} L ${ix2} ${iy2} A ${inner} ${inner} 0 0 1 ${ix1} ${iy1} Z`;
}

function drawRose() {
  const rose = document.getElementById("rose");
  rose.append(
    svgEl("circle", { cx: "160", cy: "160", r: "150", class: "ring" }),
    svgEl("circle", { cx: "160", cy: "160", r: "74", class: "ring inner" }),
  );
  for (let deg = 0; deg < 360; deg += 15) {
    const major = deg % 45 === 0;
    const [x1, y1] = polar(deg, major ? 126 : 136);
    const [x2, y2] = polar(deg, 148);
    rose.append(svgEl("line", { x1, y1, x2, y2, class: major ? "tick major" : "tick" }));
  }
  const labels = [
    ["N", 0, false], ["NE", 45, true], ["E", 90, false], ["SE", 135, true],
    ["S", 180, false], ["SW", 225, true], ["W", 270, false], ["NW", 315, true],
  ];
  for (const [text, deg, minor] of labels) {
    const [x, y] = polar(deg, minor ? 94 : 90);
    const label = svgEl("text", {
      x, y,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      class: minor ? "card-label minor" : "card-label",
    });
    label.textContent = text;
    rose.append(label);
  }
  needle.append(svgEl("path", { id: "wedge", d: wedgePath() }));
  needle.append(svgEl("polygon", { id: "arrow", points: "160,-14 204,84 160,62 116,84" }));
}

function setNeedle(deg) {
  if (deg == null || Number.isNaN(Number(deg))) return;
  const target = ((Number(deg) % 360) + 360) % 360;
  const current = ((shownDeg % 360) + 360) % 360;
  const delta = ((target - current + 540) % 360) - 180;
  if (Math.abs(delta) < 0.5 && needle.dataset.ready === "1") return;
  shownDeg += delta;
  needle.dataset.ready = "1";
  needle.style.transform = `rotate(${shownDeg}deg)`;
}

function fallbackPlace(lat, lon) {
  const nearest = nearestCourse(state.courses, lat, lon);
  const nearby = nearest && nearest.km < 30 ? nearest.course : null;
  return {
    id: `geo:${lat.toFixed(3)},${lon.toFixed(3)}`,
    name: nearby?.town || "Your location",
    locality: null,
    admin1: nearby?.province || null,
    country: nearby ? "South Africa" : null,
    countryCode: nearby ? "ZA" : null,
    latitude: lat,
    longitude: lon,
    elevation: null,
    timezone: null,
    kind: "geo",
    source: "fallback",
  };
}

function geoKey(lat, lon) {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}

function lookupGeoName(lat, lon) {
  const map = readJSON(GEO_KEY, {});
  return map[geoKey(lat, lon)] || null;
}

function rememberGeoName(place) {
  const map = readJSON(GEO_KEY, {});
  const key = geoKey(place.latitude, place.longitude);
  const next = { [key]: serialize(place) };
  for (const [existing, value] of Object.entries(map)) {
    if (existing !== key) next[existing] = value;
  }
  const keys = Object.keys(next);
  while (keys.length > 20) delete next[keys.pop()];
  localStorage.setItem(GEO_KEY, JSON.stringify(next));
}

async function fetchTimeout(url, { signal, headers, ms = 12000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await fetch(url, { signal: ctrl.signal, headers });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

async function fetchWind(lat, lon, signal) {
  const url = new URL(METEO_FORECAST);
  url.searchParams.set("latitude", Number(lat).toFixed(4));
  url.searchParams.set("longitude", Number(lon).toFixed(4));
  url.searchParams.set("current", "wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,is_day");
  url.searchParams.set("hourly", "wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,precipitation");
  url.searchParams.set("wind_speed_unit", "kmh");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "2");
  const res = await fetchTimeout(url, { signal });
  if (!res.ok) throw new Error("forecast failed");
  const data = await res.json();
  if (!data.current || data.current.wind_speed_10m == null || !data.hourly) {
    throw new Error("forecast incomplete");
  }
  const hours = data.hourly.time.map((time, index) => ({
    time,
    date: time.slice(0, 10),
    hour: Number(time.slice(11, 13)),
    speed: data.hourly.wind_speed_10m[index],
    direction: data.hourly.wind_direction_10m[index],
    gust: data.hourly.wind_gusts_10m[index],
    pop: data.hourly.precipitation_probability?.[index] ?? null,
    rain: data.hourly.precipitation?.[index] ?? null,
  }));
  return {
    timezone: data.timezone,
    timezoneAbbreviation: data.timezone_abbreviation,
    elevation: validElevation(data.elevation),
    current: {
      time: data.current.time,
      speed: data.current.wind_speed_10m,
      direction: data.current.wind_direction_10m,
      gust: data.current.wind_gusts_10m,
      weatherCode: data.current.weather_code ?? null,
      isDay: data.current.is_day ?? null,
    },
    hours,
    latitude: lat,
    longitude: lon,
  };
}

async function reverseGeocode(lat, lon) {
  const url = new URL(NOMINATIM_REVERSE);
  url.searchParams.set("lat", String(lat));
  url.searchParams.set("lon", String(lon));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("zoom", "12");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "en");
  const res = await fetchTimeout(url, { headers: { "Accept-Language": "en" } });
  if (!res.ok) throw new Error("reverse failed");
  const data = await res.json();
  const address = data.address || {};
  const name = pickLocality(address) || cleanPlace(data.name) || "Your location";
  return {
    id: `geo:${lat.toFixed(3)},${lon.toFixed(3)}`,
    name,
    locality: null,
    admin1: address.state || address.region || null,
    country: address.country || null,
    countryCode: (address.country_code || "").toUpperCase() || null,
    latitude: lat,
    longitude: lon,
    elevation: null,
    timezone: null,
    kind: "geo",
    source: "device",
  };
}

function locate(fresh) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 12000,
      maximumAge: fresh ? 0 : 3 * 60 * 1000,
    });
  });
}

function geoMessage(err) {
  const code = err && err.code;
  if (code === 1) return "Location is blocked. Allow it in Safari, or search for a course.";
  if (code === 2) return "Couldn’t get a fix. Search for a course, or try again.";
  if (code === 3) return "Location timed out. Try again, or search for a course.";
  return "Location isn’t available. Search for a course instead.";
}

function saveCache() {
  const place = activePlace();
  if (!place || !state.reading) return;
  const payload = {
    v: 1,
    mode: state.mode,
    place: serialize(place),
    reading: state.reading,
    fetchedAt: state.fetchedAt,
  };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* Storage can be full or blocked. The screen still works. */
  }
}

function tryShowCache() {
  const cache = readJSON(CACHE_KEY, null);
  if (!cache || cache.v !== 1 || !cache.reading || !cache.place) return false;
  state.reading = cache.reading;
  state.fetchedAt = cache.fetchedAt || Date.now();
  state.mode = cache.mode === "place" ? "place" : "geo";
  if (state.mode === "place") state.place = cache.place;
  else {
    state.geo = cache.place;
    state.nearest = nearestCourse(state.courses, cache.place.latitude, cache.place.longitude);
  }
  state.stale = true;
  state.status = "ready";
  state.centerHour = true;
  return true;
}

function asCourse(record) {
  return {
    id: record.id,
    name: record.name,
    town: record.town || null,
    province: record.province || null,
    lat: record.lat,
    lon: record.lon,
    latitude: record.lat,
    longitude: record.lon,
    kind: "golf_course",
  };
}

function hydrateFavourites() {
  const raw = readJSON(FAV_KEY, []);
  const byId = new Map(state.courses.map((course) => [course.id, course]));
  const ids = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const id = typeof item === "string" ? item : item?.id;
    if (id && byId.has(id) && !ids.includes(id)) ids.push(id);
  }
  state.favourites = ids.slice(0, MAX_FAVOURITES).map((id) => byId.get(id));
}

function rememberFavourites() {
  localStorage.setItem(FAV_KEY, JSON.stringify(state.favourites.map((course) => course.id)));
}

function isFav(course) {
  return Boolean(course && state.favourites.some((fav) => fav.id === course.id));
}

function favouriteTarget() {
  if (state.mode === "place" && state.place?.kind === "golf_course") return state.place;
  return state.nearest?.course || null;
}

function toggleFavourite(course) {
  if (!course || course.kind !== "golf_course") return;
  const index = state.favourites.findIndex((fav) => fav.id === course.id);
  if (index >= 0) {
    state.favourites.splice(index, 1);
    toast(`Removed ${course.name}`);
  } else if (state.favourites.length >= MAX_FAVOURITES) {
    toast("You can save 8 courses. Remove one first.");
    return;
  } else {
    state.favourites.unshift(course);
    toast(`Saved ${course.name}`);
  }
  rememberFavourites();
  renderChips();
  renderPlace();
  if (!sheet.hidden) renderCourseList(searchInput.value);
}

async function loadWind(place, token) {
  state.refreshing = true;
  render();
  try {
    const reading = await fetchWind(place.latitude, place.longitude);
    if (token !== reqId) return;
    if (place.elevation == null) place.elevation = reading.elevation;
    if (!place.timezone) place.timezone = reading.timezone;
    state.reading = reading;
    state.fetchedAt = Date.now();
    state.stale = false;
    state.offline = !navigator.onLine;
    state.status = "ready";
    state.error = "";
    state.selectedHour = null;
    state.centerHour = true;
    state.day = "today";
    saveCache();
  } catch (err) {
    if (token !== reqId) return;
    const cached = readJSON(CACHE_KEY, null);
    const same = cached && cached.v === 1 && cached.place && near(cached.place, place, 0.03);
    if (same) {
      state.reading = cached.reading;
      state.fetchedAt = cached.fetchedAt;
      state.stale = true;
      state.status = "ready";
      state.error = "Couldn’t refresh. Showing the last reading.";
    } else {
      state.reading = null;
      state.status = "error";
      state.error = err.name === "AbortError"
        ? "The wind request timed out. Pull to try again."
        : "Open-Meteo didn’t respond. Pull to try again.";
    }
  } finally {
    if (token === reqId) {
      state.refreshing = false;
      render();
    }
  }
}

async function loadMyLocation({ fresh }) {
  const token = ++reqId;
  state.mode = "geo";
  state.refreshing = true;
  state.error = "";
  if (!state.geo) state.status = "locating";
  render();

  if (!window.isSecureContext || !navigator.geolocation) {
    if (token !== reqId) return;
    state.refreshing = false;
    state.error = !window.isSecureContext
      ? "Live Wind needs HTTPS before it can use your location."
      : "This browser can’t share location. Search for a course instead.";
    if (!state.geo || !state.reading) {
      if (tryShowCache()) state.error = `${state.error} Showing your last reading.`;
      else state.status = "need-place";
    }
    render();
    return;
  }

  let coords;
  try {
    coords = (await locate(fresh)).coords;
  } catch (err) {
    if (token !== reqId) return;
    state.refreshing = false;
    const message = geoMessage(err);
    if (state.geo && state.reading) {
      state.stale = true;
      state.error = message;
    } else if (tryShowCache()) {
      state.error = `${message} Showing your last reading.`;
    } else {
      state.status = "need-place";
      state.error = message;
    }
    render();
    return;
  }

  if (token !== reqId) return;
  const lat = coords.latitude;
  const lon = coords.longitude;
  state.nearest = nearestCourse(state.courses, lat, lon);
  try {
    const named = lookupGeoName(lat, lon);
    const [place, reading] = await Promise.all([
      named
        ? Promise.resolve({ ...named, latitude: lat, longitude: lon, kind: "geo" })
        : reverseGeocode(lat, lon).catch(() => fallbackPlace(lat, lon)),
      fetchWind(lat, lon),
    ]);
    if (token !== reqId) return;
    if (!named && place.source !== "fallback") rememberGeoName(place);
    if (place.elevation == null) place.elevation = reading.elevation;
    if (!place.timezone) place.timezone = reading.timezone;
    state.geo = place;
    if (place.countryCode) state.homeCountry = place.countryCode;
    state.reading = reading;
    state.fetchedAt = Date.now();
    state.stale = false;
    state.offline = !navigator.onLine;
    state.error = "";
    state.status = "ready";
    state.selectedHour = null;
    state.centerHour = true;
    state.day = "today";
    saveCache();
  } catch (err) {
    if (token !== reqId) return;
    const message = err.name === "AbortError"
      ? "The wind request timed out. Pull to try again."
      : "Open-Meteo didn’t respond. Pull to try again.";
    if (state.geo && state.reading && near(state.geo, { latitude: lat, longitude: lon }, 0.03)) {
      state.stale = true;
      state.error = message;
    } else if (tryShowCache()) {
      state.error = `${message} Showing your last reading.`;
    } else {
      state.reading = null;
      state.status = "error";
      state.error = message;
    }
  } finally {
    if (token === reqId) {
      state.refreshing = false;
      render();
    }
  }
}

function selectPlace(place) {
  const token = ++reqId;
  state.mode = "place";
  state.place = place;
  if (place.countryCode) state.homeCountry = place.countryCode;
  state.reading = null;
  state.error = "";
  state.status = "locating";
  state.day = "today";
  state.selectedHour = null;
  closeSheet();
  render();
  loadWind(place, token);
}

function refresh() {
  if (state.refreshing || document.hidden) return;
  if (state.mode === "place" && state.place) {
    const token = ++reqId;
    loadWind(state.place, token);
    return;
  }
  loadMyLocation({ fresh: true });
}

function placeMeta(place) {
  if (place.kind === "golf_course") {
    const bits = [place.town, place.province].filter(Boolean);
    const elevation = validElevation(place.elevation);
    if (elevation != null) bits.push(`${Math.round(elevation)} m`);
    return bits.join(" · ");
  }
  const bits = [];
  if (place.admin1 && place.admin1 !== place.name) bits.push(place.admin1);
  if (place.country && place.countryCode !== likelyCountry()) bits.push(place.country);
  const elevation = validElevation(place.elevation);
  if (elevation != null) bits.push(`${Math.round(elevation)} m`);
  return bits.join(" · ");
}

function adviceFor(current) {
  const band = strength(current.speed);
  if (!band) return "";
  const gustBand = strength(current.gust);
  const speedRank = STRENGTHS.indexOf(band);
  const gustRank = gustBand ? STRENGTHS.indexOf(gustBand) : -1;
  if (gustRank > speedRank) return `${band.advice} Gusts are ${gustBand.label.toLowerCase()}.`;
  return band.advice;
}

function renderPlace() {
  const place = activePlace();
  const name = document.getElementById("place-name");
  const meta = document.getElementById("place-meta");
  if (!place) {
    name.textContent = state.mode === "geo" && (state.status === "locating" || state.refreshing)
      ? "Finding your spot"
      : "Choose a course";
    meta.textContent = "";
  } else {
    name.textContent = place.name;
    meta.textContent = placeMeta(place);
  }
  const nearest = document.getElementById("nearest");
  if (state.mode === "geo" && state.nearest) {
    nearest.hidden = false;
    nearest.textContent = `Nearest · ${state.nearest.course.name} · ${formatDistance(state.nearest.km)}`;
  } else {
    nearest.hidden = true;
    nearest.textContent = "";
  }
  const target = favouriteTarget();
  const favBtn = document.getElementById("fav-btn");
  const on = isFav(target);
  favBtn.disabled = !target;
  favBtn.classList.toggle("is-on", on);
  favBtn.setAttribute("aria-pressed", on ? "true" : "false");
  favBtn.setAttribute("aria-label", on ? `Remove ${target.name}` : target ? `Save ${target.name}` : "Save a course");
}

function renderChips() {
  const row = document.getElementById("chips");
  row.replaceChildren();
  const mine = document.createElement("button");
  mine.type = "button";
  mine.className = `chip${state.mode === "geo" ? " is-current" : ""}`;
  mine.textContent = "My location";
  mine.setAttribute("aria-pressed", state.mode === "geo" ? "true" : "false");
  mine.addEventListener("click", () => {
    if (state.mode === "geo" && state.geo && state.reading && !state.stale && !state.refreshing) return;
    loadMyLocation({ fresh: true });
  });
  row.append(mine);
  for (const fav of state.favourites) {
    const button = document.createElement("button");
    button.type = "button";
    const current = state.mode === "place" && state.place && state.place.id === fav.id;
    button.className = `chip${current ? " is-current" : ""}`;
    button.textContent = fav.name;
    button.setAttribute("aria-pressed", current ? "true" : "false");
    button.addEventListener("click", () => {
      if (!current) selectPlace(fav);
    });
    row.append(button);
  }
}

function emptyPhrase() {
  if (state.refreshing || state.status === "locating") {
    return state.mode === "place" ? "Checking the wind at this spot." : "Checking the wind where you are.";
  }
  return "Choose a course, or allow location.";
}

function renderHero() {
  const reading = state.reading;
  const unit = state.units;
  setText("speed-unit", unitLabel(unit));
  if (!reading) {
    setText("speed", "–");
    setText("strength-word", "");
    setText("cardinal", "–");
    setText("phrase", emptyPhrase());
    setText("gust-line", "");
    setText("advice", "");
    delete app.dataset.strength;
    document.title = "Live Wind";
    return;
  }
  const current = reading.current;
  const band = strength(current.speed);
  app.dataset.strength = band ? band.id : "";
  setText("speed", formatSpeed(current.speed, unit));
  setText("strength-word", band ? band.label : "");
  setText("cardinal", cardinal(current.direction));
  setText("phrase", `from ${directionPhrase(current.direction)}`);
  const degrees = current.direction == null ? "" : `${Math.round(current.direction)}°`;
  const gust = `Gusts ${formatSpeed(current.gust, unit)} ${unitLabel(unit)}`;
  setText("gust-line", degrees ? `${gust} · ${degrees}` : gust);
  setText("advice", adviceFor(current));
  setNeedle(current.direction);
  const summary = `Wind from ${directionPhrase(current.direction)} at ${formatSpeed(current.speed, unit)} ${unitLabel(unit)}, gusting ${formatSpeed(current.gust, unit)}. ${band ? band.label : ""}.`;
  document.getElementById("compass-title").textContent = summary;
  document.title = `${cardinal(current.direction)} ${formatSpeed(current.speed, unit)} ${unitLabel(unit)} · Live Wind`;
}

function hourSentence(hour) {
  const unit = unitLabel(state.units);
  return `${hour.time.slice(11, 16)} · ${formatSpeed(hour.speed, state.units)} ${unit} · gusts ${formatSpeed(hour.gust, state.units)} · from ${directionPhrase(hour.direction)}`;
}

function renderOutlook() {
  const todayBtn = document.getElementById("tab-today");
  const tomorrowBtn = document.getElementById("tab-tomorrow");
  todayBtn.setAttribute("aria-selected", state.day === "today" ? "true" : "false");
  tomorrowBtn.setAttribute("aria-selected", state.day === "tomorrow" ? "true" : "false");
  const note = document.getElementById("outlook-note");
  const label = document.getElementById("day-label");
  const scale = document.getElementById("scale-note");
  const unit = state.units;
  const labelUnit = unitLabel(unit);
  scale.textContent = `Tee times 06:00–19:00. Solid bar is the speed, pale cap is the gust. Calm under ${formatSpeed(12, unit)} ${labelUnit}, breezy under ${formatSpeed(28, unit)}, strong under ${formatSpeed(45, unit)}.`;
  if (!state.reading) {
    label.textContent = "";
    note.textContent = "";
    hoursEl.replaceChildren();
    return;
  }
  const today = state.reading.current.time.slice(0, 10);
  const tomorrow = ymdAdd(today, 1);
  const date = state.day === "tomorrow" ? tomorrow : today;
  label.textContent = formatDay(date);
  const tee = state.reading.hours.filter((hour) => hour.hour >= 6 && hour.hour <= 19);
  const visible = tee.filter((hour) => hour.date === date);
  const peak = Math.max(36, ...tee.map((hour) => Math.max(hour.speed || 0, hour.gust || 0)));
  const nowHour = Number(state.reading.current.time.slice(11, 13));
  let calmest = calmestTeeHour(visible, {
    nowHour: state.day === "today" ? nowHour : null,
    skipPast: state.day === "today",
  });
  let calmestDay = state.day;
    if (!calmest && state.day === "today") {
    calmest = calmestTeeHour(tee.filter((hour) => hour.date === tomorrow));
    calmestDay = "tomorrow";
  }
  if (state.selectedHour) {
    const picked = state.reading.hours.find((hour) => hour.time === state.selectedHour);
    note.textContent = picked ? hourSentence(picked) : "";
  } else if (!calmest) {
    note.textContent = "No tee-time hours in this window.";
  } else {
    const when = calmestDay === "tomorrow" ? "Tomorrow" : "Today";
    const band = strength(calmest.speed);
    const hh = `${String(calmest.hour).padStart(2, "0")}:00`;
    const speed = `${formatSpeed(calmest.speed, unit)} ${labelUnit}`;
    const from = directionPhrase(calmest.direction);
    note.textContent = band && (band.id === "strong" || band.id === "severe")
      ? `${when}’s lightest tee time is ${hh}, still ${speed} from ${from}.`
      : `${when}’s calmest tee time is ${hh}, ${speed} from ${from}.`;
  }

  const previous = hoursEl.scrollLeft;
  hoursEl.replaceChildren();
  for (const hour of visible) {
    const band = strength(hour.speed);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hour";
    const past = state.day === "today" && hour.hour < nowHour;
    const now = state.day === "today" && hour.hour === nowHour;
    const selected = state.selectedHour === hour.time;
    const isCalmest = calmest && calmest.time === hour.time && calmestDay === state.day;
    if (past) button.classList.add("is-past");
    if (now) button.classList.add("is-now");
    if (isCalmest) button.classList.add("is-calmest");
    if (selected) button.classList.add("is-selected");
    button.setAttribute("aria-pressed", selected ? "true" : "false");
    button.setAttribute("aria-label", hourSentence(hour));
    const plot = document.createElement("span");
    plot.className = "plot";
    const gustPct = (Math.max(hour.gust || 0, hour.speed || 0) / peak) * 100;
    let speedPct = ((hour.speed || 0) / peak) * 100;
    if (speedPct > 0 && speedPct < 7) speedPct = Math.min(7, Math.max(speedPct, gustPct));
    const gust = document.createElement("span");
    gust.className = `gust-bar${band ? ` ${band.id}` : ""}`;
    if (hour.gust != null && hour.gust > (hour.speed || 0) + 2) {
      gust.style.height = `${Math.min(100, gustPct)}%`;
    } else {
      gust.hidden = true;
    }
    const bar = document.createElement("span");
    bar.className = `bar${band ? ` ${band.id}` : ""}`;
    bar.style.height = `${speedPct}%`;
    plot.append(gust, bar);
    const speedEl = document.createElement("span");
    speedEl.className = "hour-speed";
    speedEl.textContent = formatSpeed(hour.speed, unit);
    const dirEl = document.createElement("span");
    dirEl.className = "hour-dir";
    dirEl.textContent = cardinal(hour.direction);
    const timeEl = document.createElement("span");
    timeEl.className = "hour-time";
    timeEl.textContent = String(hour.hour).padStart(2, "0");
    button.append(plot, speedEl, dirEl, timeEl);
    button.addEventListener("click", () => {
      state.selectedHour = state.selectedHour === hour.time ? null : hour.time;
      renderOutlook();
    });
    hoursEl.append(button);
  }
  if (state.centerHour) {
    const target = hoursEl.querySelector(".is-now") || hoursEl.querySelector(".hour");
    if (target) {
      hoursEl.scrollLeft = Math.max(0, target.offsetLeft - (hoursEl.clientWidth - target.offsetWidth) / 2);
    }
    state.centerHour = false;
  } else {
    hoursEl.scrollLeft = previous;
  }
}

function renderStatus() {
  const banner = document.getElementById("banner");
  let text = state.error || "";
  if (state.offline && !/\boffline\b/i.test(text)) {
    text = text ? `You’re offline. ${text}` : "You’re offline. This is the last wind reading.";
  }
  banner.hidden = !text;
  banner.textContent = text;

  renderFreshness();
}

function renderFreshness() {
  const updated = document.getElementById("updated");
  if (state.refreshing) {
    updated.textContent = "Updating…";
    return;
  }
  if (!state.reading || !state.fetchedAt) {
    updated.textContent = "Waiting for wind";
    return;
  }
  const age = Date.now() - state.fetchedAt;
  const zone = state.reading.timezone || activePlace()?.timezone;
  const formatted = formatUpdated(state.fetchedAt, zone);
  const stamp = `${formatted.clock}${formatted.suffix ? ` ${formatted.suffix}` : ""}`;
  const lead = state.offline || state.stale ? "Saved" : "Updated";
  const ago = `${lead} ${agoLabel(age)} · ${stamp}`;
  if (state.offline || state.stale) {
    updated.textContent = ago;
    return;
  }
  if (document.hidden) {
    updated.textContent = `${ago} · paused`;
    return;
  }
  updated.textContent = `${ago} · next in ${countdownLabel(REFRESH_MS - age)}`;
}

function renderRefresh() {
  const button = document.getElementById("refresh-btn");
  button.classList.toggle("is-spinning", state.refreshing);
  button.setAttribute("aria-busy", state.refreshing ? "true" : "false");
  app.setAttribute("aria-busy", state.refreshing ? "true" : "false");
}

function renderRain() {
  const root = document.getElementById("rain");
  root.replaceChildren();
  if (!state.reading) return;
  const knowsRain = state.reading.hours.some((hour) => hour.pop != null || hour.rain != null);
  if (!knowsRain) {
    const line = document.createElement("p");
    line.className = "rain-body";
    line.textContent = "Pull to refresh for the rain forecast.";
    root.append(line);
    return;
  }
  const today = state.reading.current.time.slice(0, 10);
  const tomorrow = ymdAdd(today, 1);
  for (const [label, date] of [["Today", today], ["Tomorrow", tomorrow]]) {
    const windows = rainWindows(state.reading.hours.filter((hour) => hour.date === date));
    const block = document.createElement("div");
    block.className = `rain-day${windows.length ? " is-wet" : ""}`;
    const when = document.createElement("p");
    when.className = "rain-when";
    when.textContent = label;
    block.append(when);
    const lines = windows.length ? windows.map(formatRainWindow) : [NO_RAIN];
    for (const text of lines) {
      const body = document.createElement("p");
      body.className = "rain-body";
      body.textContent = text;
      block.append(body);
    }
    root.append(block);
  }
}

const WX_OVERRIDE = {
  sunny: { scene: "sunny", windy: false, isDay: true },
  clear: { scene: "sunny", windy: false, isDay: true },
  day: { scene: "sunny", windy: false, isDay: true },
  night: { scene: "night", windy: false, isDay: false },
  "clear-night": { scene: "night", windy: false, isDay: false },
  cloudy: { scene: "cloudy", windy: false, isDay: true },
  "partly-cloudy": { scene: "cloudy", windy: false, isDay: true },
  partly: { scene: "cloudy", windy: false, isDay: true },
  "cloudy-night": { scene: "cloudy", windy: false, isDay: false },
  overcast: { scene: "overcast", windy: false, isDay: true },
  fog: { scene: "fog", windy: false, isDay: true },
  mist: { scene: "fog", windy: false, isDay: true },
  drizzle: { scene: "drizzle", windy: false, isDay: true },
  rain: { scene: "rain", windy: false, isDay: true },
  thunder: { scene: "thunder", windy: false, isDay: true },
  thunderstorm: { scene: "thunder", windy: false, isDay: true },
  storm: { scene: "thunder", windy: false, isDay: true },
  wind: { scene: "cloudy", windy: true, isDay: true },
  windy: { scene: "cloudy", windy: true, isDay: true },
};

function readWxOverride() {
  try {
    const raw = new URLSearchParams(window.location.search).get("wx");
    if (!raw) return null;
    return WX_OVERRIDE[raw.trim().toLowerCase()] || null;
  } catch {
    return null;
  }
}

const wxOverride = readWxOverride();

function renderWeatherBg() {
  const root = document.getElementById("wx-bg");
  if (!root) return;
  let scene = "";
  let windy = false;
  let isDay = true;
  if (wxOverride) {
    scene = wxOverride.scene;
    windy = wxOverride.windy;
    isDay = wxOverride.isDay;
  } else if (state.reading && state.reading.current) {
    const mapped = weatherScene(
      state.reading.current.weatherCode,
      state.reading.current.isDay,
      state.reading.current.speed,
    );
    scene = mapped.scene;
    windy = mapped.windy;
    isDay = mapped.isDay;
  }
  root.dataset.wx = scene;
  root.dataset.wind = windy ? "1" : "0";
  root.dataset.day = isDay ? "1" : "0";
}

renderWeatherBg();

function render() {
  renderRefresh();
  renderPlace();
  renderChips();
  renderHero();
  renderRain();
  renderOutlook();
  renderStatus();
  renderWeatherBg();
  renderCaddie();
}

function starIcon() {
  const svg = svgEl("svg", { viewBox: "0 0 24 24", class: "star-icon", "aria-hidden": "true" });
  svg.append(svgEl("path", { d: "M12 3.2l2.4 5.2 5.7.7-4.2 3.9 1.1 5.6L12 15.8 7 18.6l1.1-5.6L3.9 9.1l5.7-.7L12 3.2z" }));
  return svg;
}

let shownCourses = [];

function renderCourseList(query) {
  const matches = filterCourses(state.courses, query);
  shownCourses = matches;
  const list = document.getElementById("results");
  list.replaceChildren();
  const groups = groupByProvince(matches);
  for (const group of groups) {
    const heading = document.createElement("li");
    heading.className = "result-province";
    heading.textContent = group.province;
    list.append(heading);
    for (const course of group.courses) {
      const item = document.createElement("li");
      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "result-pick";
      const name = document.createElement("span");
      name.className = "result-name";
      name.textContent = course.name;
      const meta = document.createElement("span");
      meta.className = "result-meta";
      meta.textContent = [course.town, course.province].filter(Boolean).join(" · ");
      pick.append(name, meta);
      pick.addEventListener("click", () => selectPlace(course));
      const star = document.createElement("button");
      star.type = "button";
      const saved = isFav(course);
      star.className = `icon-btn star-btn${saved ? " is-on" : ""}`;
      star.setAttribute("aria-label", saved ? `Remove ${course.name}` : `Save ${course.name}`);
      star.setAttribute("aria-pressed", saved ? "true" : "false");
      star.append(starIcon());
      star.addEventListener("click", () => toggleFavourite(course));
      item.append(pick, star);
      list.append(item);
    }
  }
  const count = matches.length;
  if (!normalizeQuery(query)) {
    setSearchStatus(`${state.courses.length} South African courses`);
  } else if (!count) {
    setSearchStatus("No courses match.");
  } else {
    setSearchStatus(`${count} course${count === 1 ? "" : "s"}`);
  }
}

function normalizeQuery(query) {
  return String(query || "").trim().replace(/\s+/g, " ");
}

function setSearchStatus(text) {
  document.getElementById("search-status").textContent = text;
}

function openSheet() {
  sheet.hidden = false;
  app.inert = true;
  searchInput.value = "";
  renderCourseList("");
  searchInput.focus();
}

function closeSheet() {
  if (sheet.hidden) return;
  sheet.hidden = true;
  app.inert = false;
}

function onSearchInput() {
  renderCourseList(searchInput.value);
}

function applyUnits(unit) {
  state.units = unit === "kt" ? "kt" : "kmh";
  localStorage.setItem(UNIT_KEY, state.units);
  document.getElementById("unit-kmh").setAttribute("aria-pressed", state.units === "kmh" ? "true" : "false");
  document.getElementById("unit-kt").setAttribute("aria-pressed", state.units === "kt" ? "true" : "false");
  renderHero();
  renderOutlook();
}

function setupInstallHint() {
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const standalone = window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
  const hint = document.getElementById("install-hint");
  if (ios && !standalone && localStorage.getItem(HINT_KEY) !== "1") hint.hidden = false;
  document.getElementById("install-dismiss").addEventListener("click", () => {
    hint.hidden = true;
    localStorage.setItem(HINT_KEY, "1");
  });
}

function setupPullToRefresh() {
  const ptr = document.getElementById("ptr");
  const label = document.getElementById("ptr-label");
  let startY = null;
  app.addEventListener("touchstart", (event) => {
    if (app.scrollTop > 2) return;
    if (event.target.closest(".hours, .chips, input, .sheet")) return;
    startY = event.touches[0].clientY;
  }, { passive: true });
  app.addEventListener("touchmove", (event) => {
    if (startY == null) return;
    const delta = event.touches[0].clientY - startY;
    if (delta <= 0 || app.scrollTop > 2) {
      ptr.style.height = "0px";
      ptr.classList.remove("is-ready");
      return;
    }
    const dist = Math.min(delta * 0.45, 72);
    ptr.style.height = `${dist}px`;
    const ready = dist > 56;
    ptr.classList.toggle("is-ready", ready);
    label.textContent = ready ? "Release to refresh" : "Pull to refresh";
  }, { passive: true });
  const end = () => {
    if (ptr.classList.contains("is-ready")) refresh();
    ptr.style.height = "0px";
    ptr.classList.remove("is-ready");
    startY = null;
  };
  app.addEventListener("touchend", end);
  app.addEventListener("touchcancel", end);
}


function loadBag() {
  const saved = readJSON(BAG_KEY, null);
  const byId = new Map(Array.isArray(saved) ? saved.map((club) => [club.id, club]) : []);
  return DEFAULT_BAG.map((seed) => {
    const match = byId.get(seed.id);
    if (!match) return { ...seed };
    const carry = Number(match.carryM);
    return {
      ...seed,
      name: match.name || seed.name,
      carryM: Number.isFinite(carry) ? carry : seed.carryM,
      enabled: match.enabled !== false,
    };
  });
}

function saveBag() {
  try { localStorage.setItem(BAG_KEY, JSON.stringify(state.bag)); } catch { /* ignore */ }
}

function loadCaddiePrefs() {
  const dist = Number(localStorage.getItem(CADDIE_DIST_KEY));
  state.caddieDistance = Number.isFinite(dist) ? Math.min(250, Math.max(50, dist)) : 100;
  const shot = Number(localStorage.getItem(CADDIE_SHOT_KEY));
  state.caddieShot = Number.isFinite(shot) ? ((shot % 360) + 360) % 360 : 0;
  state.bag = loadBag();
  applyCaddieOverride();
}

function applyCaddieOverride() {
  try {
    const raw = new URLSearchParams(window.location.search).get("caddie");
    if (!raw) return;
    const [distRaw, dirRaw] = raw.split(",").map((part) => part.trim());
    const dist = Number(distRaw);
    if (Number.isFinite(dist)) state.caddieDistance = Math.min(250, Math.max(50, dist));
    if (!dirRaw) return;
    const lower = dirRaw.toLowerCase();
    if (lower === "into" || lower === "right" || lower === "left" || lower === "tail") {
      state.caddieOverrideAim = lower;
      return;
    }
    const deg = Number(dirRaw);
    if (Number.isFinite(deg)) state.caddieShot = ((deg % 360) + 360) % 360;
  } catch { /* ignore */ }
}

function resolvedShot(windFrom) {
  const aim = state.caddieOverrideAim;
  if (aim && windFrom != null && Number.isFinite(Number(windFrom))) {
    const from = Number(windFrom);
    if (aim === "into") return from;
    if (aim === "tail") return (from + 180) % 360;
    if (aim === "right") return (from + 270) % 360; // hitting so wind comes from the right
    if (aim === "left") return (from + 90) % 360;
  }
  return state.caddieShot;
}

function setCaddieDistance(value) {
  const next = Math.min(250, Math.max(50, Math.round(Number(value) / 5) * 5));
  state.caddieDistance = next;
  try { localStorage.setItem(CADDIE_DIST_KEY, String(next)); } catch { /* ignore */ }
  renderCaddie();
}

function setCaddieShot(degrees) {
  const next = ((Number(degrees) % 360) + 360) % 360;
  state.caddieShot = next;
  if (!state.caddieHeading && !state.caddieOverrideAim) {
    try { localStorage.setItem(CADDIE_SHOT_KEY, String(Math.round(next))); } catch { /* ignore */ }
  }
  renderCaddie();
}

function renderCaddieBag() {
  const list = document.getElementById("caddie-bag-list");
  list.replaceChildren();
  for (const club of state.bag) {
    const item = document.createElement("li");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = club.enabled !== false;
    check.addEventListener("change", () => {
      club.enabled = check.checked;
      saveBag();
      renderCaddie();
    });
    const label = document.createElement("label");
    label.textContent = club.name;
    const carry = document.createElement("input");
    carry.type = "number";
    carry.min = "40";
    carry.max = "280";
    carry.step = "5";
    carry.value = String(Math.round(club.carryM));
    carry.setAttribute("aria-label", `${club.name} carry in metres`);
    carry.addEventListener("change", () => {
      const value = Number(carry.value);
      if (Number.isFinite(value)) {
        club.carryM = Math.min(280, Math.max(40, value));
        carry.value = String(club.carryM);
        saveBag();
        renderCaddie();
      }
    });
    item.append(check, label, carry);
    list.append(item);
  }
}

function renderCaddie() {
  const root = document.getElementById("caddie");
  if (!root) return;
  document.getElementById("caddie-distance-label").textContent = `${state.caddieDistance} m`;
  document.getElementById("caddie-range").value = String(state.caddieDistance);
  document.getElementById("caddie-minus").disabled = state.caddieDistance <= 50;
  document.getElementById("caddie-plus").disabled = state.caddieDistance >= 250;

  const current = state.reading && state.reading.current;
  const windFrom = current && current.direction;
  const shot = resolvedShot(windFrom);
  document.getElementById("caddie-dial-needle").setAttribute("transform", `rotate(${shot} 80 80)`);
  document.getElementById("caddie-shot-cardinal").textContent = cardinal(shot);
  document.getElementById("caddie-shot-deg").textContent = `${Math.round(shot)}°`;
  document.getElementById("caddie-shot-phrase").textContent = `toward ${directionPhrase(shot)}`;
  const dial = document.getElementById("caddie-dial");
  dial.setAttribute("aria-valuenow", String(Math.round(shot)));
  dial.setAttribute("aria-valuetext", `${cardinal(shot)}, ${Math.round(shot)} degrees`);

  const headingBtn = document.getElementById("caddie-heading");
  headingBtn.classList.toggle("is-on", state.caddieHeading);
  headingBtn.textContent = state.caddieHeading ? "Using phone heading" : "Use phone heading";

  const empty = !(current && current.direction != null && current.speed != null);
  root.classList.toggle("is-empty", empty);
  document.getElementById("caddie-empty").hidden = !empty;
  if (empty) return;

  const advice = caddieAdvise({
    distanceM: state.caddieDistance,
    shotToDeg: shot,
    windFromDeg: current.direction,
    speedKmh: current.speed,
    gustKmh: current.gust,
    bag: localStorage.getItem(BAG_KEY) ? state.bag : null,
  });
  document.getElementById("caddie-along").textContent = advice.alongText;
  document.getElementById("caddie-cross").textContent = advice.crossText;
  const unit = unitLabel(state.units);
  const gust = current.gust != null ? `, gusts ${formatSpeed(current.gust, state.units)} ${unit}` : "";
  document.getElementById("caddie-using").textContent =
    `Using ${formatSpeed(current.speed, state.units)} ${unit} from ${cardinal(current.direction)}${gust}`;
  document.getElementById("caddie-plays").textContent = advice.playsLikeText;
  document.getElementById("caddie-club").textContent = advice.clubText;
  document.getElementById("caddie-aim").textContent = advice.aimText;
  document.getElementById("caddie-wind-arrow").setAttribute("transform", `rotate(${advice.windBlowDegOnDial} 55 70)`);
  const mark = document.getElementById("caddie-aim-mark");
  if (Math.abs(advice.aimRightM) >= 1) {
    mark.removeAttribute("hidden");
    mark.setAttribute("cx", advice.aimRightM > 0 ? "73" : "37");
  } else {
    mark.setAttribute("hidden", "");
  }
  root.setAttribute("aria-label", `${advice.playsLikeText}. ${advice.clubText}. ${advice.aimText}`);
}

function shotFromPointer(event, svg) {
  const ctm = svg.getScreenCTM();
  let x;
  let y;
  if (ctm) {
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(ctm.inverse());
    x = local.x;
    y = local.y;
  } else {
    const rect = svg.getBoundingClientRect();
    x = ((event.clientX - rect.left) / rect.width) * 160;
    y = ((event.clientY - rect.top) / rect.height) * 160;
  }
  return ((Math.atan2(x - 80, 80 - y) * 180) / Math.PI + 360) % 360;
}

function setupCaddieDial() {
  const svg = document.getElementById("caddie-dial");
  let dragging = false;
  const apply = (event) => {
    if (state.caddieHeading) return;
    state.caddieOverrideAim = null;
    setCaddieShot(shotFromPointer(event, svg));
  };
  svg.addEventListener("pointerdown", (event) => {
    dragging = true;
    svg.setPointerCapture(event.pointerId);
    apply(event);
  });
  svg.addEventListener("pointermove", (event) => {
    if (dragging) apply(event);
  });
  const stop = () => { dragging = false; };
  svg.addEventListener("pointerup", stop);
  svg.addEventListener("pointercancel", stop);
}

async function toggleCaddieHeading() {
  if (state.caddieHeading) {
    state.caddieHeading = false;
    window.removeEventListener("deviceorientation", onDeviceHeading);
    renderCaddie();
    return;
  }
  try {
    if (typeof DeviceOrientationEvent !== "undefined"
      && typeof DeviceOrientationEvent.requestPermission === "function") {
      const permission = await DeviceOrientationEvent.requestPermission();
      if (permission !== "granted") {
        toast("Compass access was denied.");
        return;
      }
    }
  } catch {
    toast("Compass heading isn’t available in this browser.");
    return;
  }
  state.caddieHeading = true;
  state.caddieOverrideAim = null;
  window.addEventListener("deviceorientation", onDeviceHeading, true);
  renderCaddie();
}

function onDeviceHeading(event) {
  if (!state.caddieHeading) return;
  let heading = event.webkitCompassHeading;
  if (heading == null && event.absolute && event.alpha != null) {
    heading = (360 - event.alpha) % 360;
  }
  if (heading == null || Number.isNaN(Number(heading))) return;
  setCaddieShot(heading);
}

function setupCaddie() {
  loadCaddiePrefs();
  setupCaddieDial();
  renderCaddieBag();
  document.getElementById("caddie-minus").addEventListener("click", () => setCaddieDistance(state.caddieDistance - 5));
  document.getElementById("caddie-plus").addEventListener("click", () => setCaddieDistance(state.caddieDistance + 5));
  document.getElementById("caddie-range").addEventListener("input", (event) => setCaddieDistance(event.target.value));
  document.getElementById("caddie-heading").addEventListener("click", toggleCaddieHeading);
  document.getElementById("caddie-bag-toggle").addEventListener("click", () => {
    const panel = document.getElementById("caddie-bag");
    panel.hidden = !panel.hidden;
  });
  document.getElementById("caddie-bag-reset").addEventListener("click", () => {
    state.bag = DEFAULT_BAG.map((club) => ({ ...club }));
    saveBag();
    renderCaddieBag();
    renderCaddie();
  });
  renderCaddie();
}

function bindEvents() {
  document.getElementById("unit-kmh").addEventListener("click", () => applyUnits("kmh"));
  document.getElementById("unit-kt").addEventListener("click", () => applyUnits("kt"));
  document.getElementById("refresh-btn").addEventListener("click", refresh);
  document.getElementById("fav-btn").addEventListener("click", () => toggleFavourite(favouriteTarget()));
  document.getElementById("nearest").addEventListener("click", () => {
    if (state.nearest) selectPlace(state.nearest.course);
  });
  searchOpen.addEventListener("click", openSheet);
  searchInput.addEventListener("input", onSearchInput);
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && shownCourses[0]) {
      event.preventDefault();
      selectPlace(shownCourses[0]);
    }
  });
  sheet.addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) closeSheet();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !sheet.hidden) closeSheet();
  });
  document.getElementById("tab-today").addEventListener("click", () => {
    state.day = "today";
    state.selectedHour = null;
    state.centerHour = true;
    renderOutlook();
  });
  document.getElementById("tab-tomorrow").addEventListener("click", () => {
    state.day = "tomorrow";
    state.selectedHour = null;
    state.centerHour = true;
    renderOutlook();
  });
  window.addEventListener("online", () => {
    state.offline = false;
    if (!document.hidden && state.reading) refresh();
    else renderStatus();
  });
  window.addEventListener("offline", () => {
    state.offline = true;
    renderStatus();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      renderFreshness();
      return;
    }
    acquireWakeLock();
    renderFreshness();
    if (state.reading && Date.now() - state.fetchedAt >= REFRESH_MS) refresh();
  });
  setInterval(() => {
    if (document.hidden) return;
    renderFreshness();
    if (state.refreshing || !state.reading) return;
    if (Date.now() - state.fetchedAt >= REFRESH_MS) refresh();
  }, 1000);
  setupPullToRefresh();
  setupWakeLock();
  setupCaddie();
}

const wakeSupported = "wakeLock" in navigator;
let wakeSentinel = null;
let wakeNeedsGesture = false;

function loadWakePref() {
  const stored = localStorage.getItem(WAKE_KEY);
  if (stored === "0") return false;
  if (stored === "1") return true;
  return true;
}

function renderWake() {
  const root = document.getElementById("wake");
  const toggle = document.getElementById("wake-toggle");
  const note = document.getElementById("wake-note");
  root.classList.remove("is-on", "is-off", "is-unsupported");
  if (!wakeSupported) {
    root.classList.add("is-unsupported");
    toggle.disabled = true;
    toggle.setAttribute("aria-checked", "false");
    note.textContent = "Not available on this iPhone. Settings → Display & Brightness → Auto-Lock → Never.";
    return;
  }
  toggle.disabled = false;
  const on = state.keepAwake === true;
  root.classList.add(on ? "is-on" : "is-off");
  toggle.setAttribute("aria-checked", on ? "true" : "false");
  if (!on) {
    note.textContent = "Off · uses more battery.";
    return;
  }
  note.textContent = wakeNeedsGesture && !wakeSentinel
    ? "On · tap the switch once if the screen still dims. Uses more battery."
    : "On · uses more battery.";
}

async function acquireWakeLock() {
  if (!wakeSupported || !state.keepAwake || document.hidden) return;
  if (wakeSentinel && !wakeSentinel.released) return;
  try {
    const sentinel = await navigator.wakeLock.request("screen");
    wakeSentinel = sentinel;
    wakeNeedsGesture = false;
    document.getElementById("wake").dataset.wakeError = "";
    sentinel.addEventListener("release", () => {
      if (wakeSentinel === sentinel) wakeSentinel = null;
      renderWake();
    });
  } catch (err) {
    wakeSentinel = null;
    wakeNeedsGesture = err?.name === "NotAllowedError";
    const root = document.getElementById("wake");
    if (root) root.dataset.wakeError = `${err?.name || "Error"}: ${err?.message || ""}`;
  }
  renderWake();
}

async function releaseWakeLock() {
  const sentinel = wakeSentinel;
  wakeSentinel = null;
  if (!sentinel) return;
  try {
    await sentinel.release();
  } catch {
    /* Already released when the page was hidden. */
  }
}

async function setWake(on) {
  state.keepAwake = on && wakeSupported;
  localStorage.setItem(WAKE_KEY, state.keepAwake ? "1" : "0");
  if (state.keepAwake) await acquireWakeLock();
  else await releaseWakeLock();
  renderWake();
}

function setupWakeLock() {
  state.keepAwake = wakeSupported && loadWakePref();
  const toggle = document.getElementById("wake-toggle");
  toggle.addEventListener("click", () => {
    const turningOn = toggle.getAttribute("aria-checked") !== "true";
    if (!turningOn && !wakeSentinel) {
      acquireWakeLock();
      return;
    }
    setWake(turningOn);
  });
  renderWake();
  acquireWakeLock();
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

async function boot() {
  drawRose();
  state.units = localStorage.getItem(UNIT_KEY) === "kt" ? "kt" : "kmh";
  applyUnits(state.units);
  setupInstallHint();
  bindEvents();
  registerSW();
  try {
    const response = await fetch("./data/courses.json");
    if (!response.ok) throw new Error("courses");
    const records = await response.json();
    state.courses = records.map(asCourse);
  } catch {
    state.courses = [];
    state.error = "The course list didn’t load.";
  }
  hydrateFavourites();
  if (!navigator.onLine) {
    if (tryShowCache()) {
      state.offline = true;
      state.error = state.error || "This is the last wind reading.";
      render();
      return;
    }
  }
  render();
  loadMyLocation({ fresh: false });
}

boot();
