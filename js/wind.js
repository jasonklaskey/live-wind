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
