/** Wind helpers. Open-Meteo direction is where the wind comes FROM (0° = north). */

export const KMH_PER_KNOT = 1.852;

export const CARDINALS = [
  { code: "N", phrase: "the north" },
  { code: "NNE", phrase: "the north-northeast" },
  { code: "NE", phrase: "the northeast" },
  { code: "ENE", phrase: "the east-northeast" },
  { code: "E", phrase: "the east" },
  { code: "ESE", phrase: "the east-southeast" },
  { code: "SE", phrase: "the southeast" },
  { code: "SSE", phrase: "the south-southeast" },
  { code: "S", phrase: "the south" },
  { code: "SSW", phrase: "the south-southwest" },
  { code: "SW", phrase: "the southwest" },
  { code: "WSW", phrase: "the west-southwest" },
  { code: "W", phrase: "the west" },
  { code: "WNW", phrase: "the west-northwest" },
  { code: "NW", phrase: "the northwest" },
  { code: "NNW", phrase: "the north-northwest" },
];

export const STRENGTHS = [
  { id: "calm", label: "Calm", belowKmh: 12, advice: "Little movement on the ball." },
  { id: "breezy", label: "Breezy", belowKmh: 28, advice: "Worth a club either way." },
  { id: "strong", label: "Strong", belowKmh: 45, advice: "Take more club and start it off the wind." },
  { id: "severe", label: "Very strong", belowKmh: Infinity, advice: "Hard to hold a line. A calmer hour may play easier." },
];

export function cardinalInfo(degrees) {
  if (degrees == null || Number.isNaN(Number(degrees))) return null;
  const deg = ((Number(degrees) % 360) + 360) % 360;
  const index = Math.round(deg / 22.5) % 16;
  return CARDINALS[index];
}

export function cardinal(degrees) {
  const info = cardinalInfo(degrees);
  return info ? info.code : "–";
}

export function directionPhrase(degrees) {
  const info = cardinalInfo(degrees);
  return info ? info.phrase : "an unknown direction";
}

export function strength(kmh) {
  if (kmh == null || Number.isNaN(Number(kmh))) return null;
  const speed = Number(kmh);
  for (const band of STRENGTHS) {
    if (speed < band.belowKmh) return band;
  }
  return STRENGTHS[STRENGTHS.length - 1];
}

export function toUnit(kmh, unit) {
  if (kmh == null || Number.isNaN(Number(kmh))) return null;
  const speed = Number(kmh);
  return unit === "kt" ? speed / KMH_PER_KNOT : speed;
}

export function formatSpeed(kmh, unit) {
  const value = toUnit(kmh, unit);
  if (value == null) return "–";
  return String(Math.round(value));
}

export function unitLabel(unit) {
  return unit === "kt" ? "kt" : "km/h";
}

export function ymdAdd(ymd, days) {
  const [year, month, day] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function formatDay(ymd) {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatUpdated(ms, timeZone) {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  let clock;
  try {
    clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(ms));
  } catch {
    clock = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(ms));
  }
  return { clock, suffix: zoneLabel(zone, ms), zone };
}

function zoneLabel(zone, ms) {
  if (zone === "Africa/Johannesburg") return "SAST";
  try {
    const part = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      timeZoneName: "short",
    })
      .formatToParts(new Date(ms))
      .find((item) => item.type === "timeZoneName");
    return part ? part.value : "";
  } catch {
    return "";
  }
}

export const TEE_FROM = 6;
export const TEE_UNTIL = 19;

export function inTeeWindow(hour) {
  return hour >= TEE_FROM && hour <= TEE_UNTIL;
}

export function calmestTeeHour(hours, { nowHour = null, skipPast = false } = {}) {
  let best = null;
  for (const hour of hours) {
    if (hour.speed == null || Number.isNaN(Number(hour.speed))) continue;
    if (!inTeeWindow(hour.hour)) continue;
    if (skipPast && nowHour != null && hour.hour < nowHour) continue;
    if (!best || hour.speed < best.speed) best = hour;
  }
  return best;
}

export function normalizeQuery(query) {
  return String(query || "").trim().replace(/\s+/g, " ");
}

function hourIsWet(hour) {
  const chance = Number(hour.pop);
  const amount = Number(hour.rain);
  return (Number.isFinite(amount) && amount >= 0.2) || (Number.isFinite(chance) && chance >= 40);
}

function clock(hour) {
  return `${String(hour).padStart(2, "0")}:00`;
}

/** Consecutive wet hours between 06:00 and 19:00. End is the clock time the rain stops. */
export function rainWindows(hours) {
  const tee = hours
    .filter((hour) => inTeeWindow(hour.hour))
    .slice()
    .sort((a, b) => a.hour - b.hour);
  const windows = [];
  let open = null;
  const close = () => {
    if (!open) return;
    const chances = open.pops.filter((value) => value != null && !Number.isNaN(Number(value)));
    windows.push({
      start: open.start,
      end: open.end + 1,
      duration: open.end - open.start + 1,
      probability: chances.length ? Math.round(Math.max(...chances.map(Number))) : null,
    });
    open = null;
  };
  for (const hour of tee) {
    if (!hourIsWet(hour)) {
      close();
      continue;
    }
    if (open && hour.hour === open.end + 1) {
      open.end = hour.hour;
      open.pops.push(hour.pop);
    } else {
      close();
      open = { start: hour.hour, end: hour.hour, pops: [hour.pop] };
    }
  }
  close();
  return windows;
}

export function formatRainWindow(window) {
  const length = window.duration === 1 ? "1 hr" : `${window.duration} hrs`;
  const chance = window.probability == null ? "" : `, ${window.probability}%`;
  return `Rain ${clock(window.start)}–${clock(window.end)}, ${length}${chance}`;
}

export const NO_RAIN = "No rain expected 06:00–19:00";

export function distanceKm(lat1, lon1, lat2, lon2) {
  const earth = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function agoLabel(ageMs) {
  if (ageMs < 45_000) return "just now";
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes <= 1) return "1 min ago";
  return `${minutes} min ago`;
}

export function countdownLabel(remainMs) {
  const remain = Math.max(0, remainMs);
  const minutes = Math.floor(remain / 60_000);
  const seconds = Math.floor((remain % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatDistance(km) {
  if (km == null || Number.isNaN(km)) return "";
  if (km < 0.15) return "here";
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

export function nearestCourse(courses, lat, lon) {
  let best = null;
  let bestDistance = Infinity;
  for (const course of courses) {
    const distance = distanceKm(lat, lon, course.lat, course.lon);
    if (distance < bestDistance) {
      best = course;
      bestDistance = distance;
    }
  }
  return best ? { course: best, km: bestDistance } : null;
}

export function filterCourses(courses, query) {
  const tokens = normalizeQuery(query).toLowerCase().split(" ").filter(Boolean);
  if (!tokens.length) return courses;
  return courses.filter((course) => {
    const haystack = `${course.name} ${course.town || ""} ${course.province || ""}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

export function groupByProvince(courses) {
  const groups = new Map();
  for (const course of courses) {
    const province = course.province || "Other";
    if (!groups.has(province)) groups.set(province, []);
    groups.get(province).push(course);
  }
  return [...groups.keys()]
    .sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b, "en"))
    .map((province) => ({
      province,
      courses: groups.get(province).slice().sort((a, b) => a.name.localeCompare(b.name, "en")),
    }));
}


/** WMO weather codes to a watermark scene. Wind streaks appear from 28 km/h. */
export const WINDY_KMH = 28;

export function weatherScene(code, isDay, windKmh) {
  const n = Number(code);
  const day = isDay === 1 || isDay === true;
  let scene;
  if (!Number.isFinite(n)) scene = day ? "sunny" : "night";
  else if (n === 0 || n === 1) scene = day ? "sunny" : "night";
  else if (n === 2) scene = "cloudy";
  else if (n === 3) scene = "overcast";
  else if (n === 45 || n === 48) scene = "fog";
  else if (n === 51 || n === 53 || n === 55 || n === 56 || n === 57) scene = "drizzle";
  else if (n === 61 || n === 63 || n === 65 || n === 66 || n === 67 || n === 80 || n === 81 || n === 82) scene = "rain";
  else if (n === 71 || n === 73 || n === 75 || n === 77 || n === 85 || n === 86) scene = "overcast";
  else if (n === 95 || n === 96 || n === 99) scene = "thunder";
  else scene = day ? "cloudy" : "overcast";
  return { scene, windy: Number(windKmh) >= WINDY_KMH, isDay: day };
}

/**
 * Wind-adjust a golf shot (Caddie).
 *
 * Wind direction is meteorological: degrees FROM which the wind blows (0 = north).
 * Shot bearing is the direction the ball is struck TO (0 = north, clockwise).
 *
 * Components, with relative = wrap180(windFromDeg − shotToDeg):
 *   headwindKmh       = speed * cos(relative)   // + into the wind, − tailwind
 *   crossFromRightKmh = speed * sin(relative)   // + from the player's right
 *
 * So a 20 km/h wind from dead ahead is +20 headwind, and a 20 km/h wind from
 * the player's right is +20 cross-from-right.
 *
 * Plays-like distance (rule of thumb, not a ball-flight model):
 *   Headwind adds about 1% of carry per 1 km/h.
 *   Tailwind subtracts about 0.5% of carry per 1 km/h.
 *   The along-shot component is capped at ±35 km/h (about +35% / −17.5%).
 *
 * Aim offset:
 *   About 0.18 m of sideways drift per 1 km/h of crosswind, per 100 m of carry,
 *   scaled to the target distance.
 *   Wind from the right blows the ball left, so you aim to the right of the flag
 *   (positive aimRightM).
 *
 * Gusts (if given) are run through the same formulas to produce a range.
 */
export const CADDIE = {
  headwindPctPerKmh: 0.01,
  tailwindPctPerKmh: 0.005,
  alongCapKmh: 35,
  driftMetresPerKmhPer100m: 0.18,
  clubGapM: 12,
  minDistanceM: 50,
  maxDistanceM: 250,
};

export const DEFAULT_BAG = [
  { id: "Dr", name: "Driver", carryM: 220, enabled: true },
  { id: "3W", name: "3-wood", carryM: 200, enabled: true },
  { id: "5W", name: "5-wood", carryM: 185, enabled: true },
  { id: "4H", name: "4-hybrid", carryM: 175, enabled: true },
  { id: "5I", name: "5-iron", carryM: 160, enabled: true },
  { id: "6I", name: "6-iron", carryM: 150, enabled: true },
  { id: "7I", name: "7-iron", carryM: 140, enabled: true },
  { id: "8I", name: "8-iron", carryM: 130, enabled: true },
  { id: "9I", name: "9-iron", carryM: 120, enabled: true },
  { id: "PW", name: "Pitching wedge", carryM: 110, enabled: true },
  { id: "GW", name: "Gap wedge", carryM: 100, enabled: true },
  { id: "SW", name: "Sand wedge", carryM: 85, enabled: true },
  { id: "LW", name: "Lob wedge", carryM: 70, enabled: true },
];

export function wrap180(degrees) {
  let d = ((Number(degrees) % 360) + 360) % 360;
  if (d >= 180) d -= 360;
  return d;
}

export function playsLikeDistance(distanceM, headwindKmh) {
  const along = Math.min(Math.max(headwindKmh, -CADDIE.alongCapKmh), CADDIE.alongCapKmh);
  const factor = along >= 0
    ? 1 + CADDIE.headwindPctPerKmh * along
    : 1 + CADDIE.tailwindPctPerKmh * along;
  return distanceM * factor;
}

export function aimRightMetres(distanceM, crossFromRightKmh) {
  // Wind from the right (positive) drifts the ball left, so aim right.
  return crossFromRightKmh * CADDIE.driftMetresPerKmhPer100m * (distanceM / 100);
}

function metresLabel(metres) {
  return `${Math.round(metres)} m`;
}

function closestClub(bag, metres) {
  if (!bag.length) return null;
  return bag.reduce((best, club) => (
    Math.abs(club.carryM - metres) < Math.abs(best.carryM - metres) ? club : best
  ));
}

function playsLikeText(metres, gust) {
  const base = `Plays like ${metresLabel(metres)}`;
  if (gust != null && Math.abs(gust - metres) >= 1) {
    return gust > metres
      ? `${base}, gusts up to ${metresLabel(gust)}`
      : `${base}, gusts down to ${metresLabel(gust)}`;
  }
  return `${base} (estimate)`;
}

function clubText(distanceM, playsLikeM, bag) {
  if (bag.length >= 2) {
    const stock = closestClub(bag, distanceM);
    const play = closestClub(bag, playsLikeM);
    const stockIndex = bag.indexOf(stock);
    const playIndex = bag.indexOf(play);
    const steps = playIndex - stockIndex;
    const playName = `${play.name} (${metresLabel(play.carryM)})`;
    if (steps === 0) return `Same club: hit your ${playName}`;
    const verb = steps > 0 ? `Club up ${steps}` : `Club down ${Math.abs(steps)}`;
    return `${verb}: hit your ${playName}`;
  }
  const stepCount = Math.round((playsLikeM - distanceM) / CADDIE.clubGapM);
  if (stepCount === 0) return `Same club: it should play about ${metresLabel(playsLikeM)}`;
  const verb = stepCount > 0 ? `Club up ${stepCount}` : `Club down ${Math.abs(stepCount)}`;
  return `${verb}: hit your ${metresLabel(playsLikeM)} club`;
}

function aimText(aimRightM, gustAimRightM) {
  const side = (metres) => {
    const rounded = Math.round(Math.abs(metres));
    if (rounded < 1) return "Hold your line";
    const dir = metres > 0 ? "right" : "left";
    return `Aim about ${rounded} m ${dir} of the flag`;
  };
  const base = side(aimRightM);
  if (
    gustAimRightM == null
    || Math.abs(gustAimRightM) - Math.abs(aimRightM) < 1
    || Math.round(Math.abs(gustAimRightM)) < 1
  ) {
    return base;
  }
  const rounded = Math.round(Math.abs(gustAimRightM));
  const dir = gustAimRightM > 0 ? "right" : "left";
  if (base.startsWith("Hold")) return `Gusts: aim about ${rounded} m ${dir} of the flag`;
  return `${base} (gusts up to ${rounded} m ${dir})`;
}

function alongText(headwind) {
  const rounded = Math.round(Math.abs(headwind));
  if (rounded < 1) return "No headwind or tailwind";
  return headwind > 0 ? `${rounded} km/h headwind` : `${rounded} km/h tailwind`;
}

function crossText(cross) {
  const rounded = Math.round(Math.abs(cross));
  if (rounded < 1) return "No crosswind";
  const from = cross > 0 ? "right" : "left";
  return `${rounded} km/h from the ${from}`;
}

/** The one documented wind-adjust function. Speeds are in km/h, distance in metres. */
export function caddieAdvise({
  distanceM,
  shotToDeg,
  windFromDeg,
  speedKmh,
  gustKmh = null,
  bag = null,
} = {}) {
  const distance = Math.min(Math.max(Number(distanceM) || 0, CADDIE.minDistanceM), CADDIE.maxDistanceM);
  const relative = wrap180(windFromDeg - shotToDeg);
  const rad = (relative * Math.PI) / 180;
  const headwind = speedKmh * Math.cos(rad);
  const cross = speedKmh * Math.sin(rad);
  const playsLike = playsLikeDistance(distance, headwind);
  const aimRight = aimRightMetres(distance, cross);

  let gustPlays = null;
  let gustAim = null;
  let gustHead = null;
  let gustCross = null;
  if (gustKmh != null && Number.isFinite(gustKmh) && gustKmh > speedKmh + 0.5) {
    gustHead = gustKmh * Math.cos(rad);
    gustCross = gustKmh * Math.sin(rad);
    gustPlays = playsLikeDistance(distance, gustHead);
    gustAim = aimRightMetres(distance, gustCross);
  }

  const clubs = (Array.isArray(bag) ? bag : [])
    .filter((club) => club && club.enabled !== false)
    .slice()
    .sort((a, b) => a.carryM - b.carryM);

  return {
    distanceM: distance,
    shotToDeg,
    relativeDeg: relative,
    headwindKmh: headwind,
    crossFromRightKmh: cross,
    playsLikeM: playsLike,
    playsLikeGustM: gustPlays,
    aimRightM: aimRight,
    aimRightGustM: gustAim,
    gustHeadwindKmh: gustHead,
    gustCrossFromRightKmh: gustCross,
    playsLikeText: playsLikeText(playsLike, gustPlays),
    clubText: clubText(distance, playsLike, clubs),
    aimText: aimText(aimRight, gustAim),
    alongText: alongText(headwind),
    crossText: crossText(cross),
    windBlowDegOnDial: wrap180(relative + 180),
  };
}
