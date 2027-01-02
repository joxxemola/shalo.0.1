import { getRedis } from "./_lib/redis.js";
import { requireAdmin } from "./_lib/push.js";

const WEATHER_MODE_KEY = "shalo:settings:weather_mode";
const DAY_PERIOD_KEY = "shalo:settings:day_period";
const WEATHER_CACHE_KEY = "shalo:cache:weather";
const CACHE_TTL_SEC = 900; // 15 minutes

const VALID_MODES = new Set(["auto", "flores", "sol", "nubes", "lluvia", "tormenta"]);
const VALID_PERIODS = new Set(["auto", "dia", "noche"]);

function getCaliHourPeriod() {
  try {
    const h = Number(
      new Intl.DateTimeFormat("en-US", { timeZone: "America/Bogota", hour: "numeric", hour12: false }).format(new Date())
    );
    return h >= 6 && h < 18 ? "dia" : "noche";
  } catch (_) {
    return "noche";
  }
}

function getLocation() {
  const lat = Number(process.env.WEATHER_LAT || 3.4516);
  const lon = Number(process.env.WEATHER_LON || -76.5320);
  const city = (process.env.WEATHER_CITY || "Cali, Colombia").trim();
  return {
    lat: Number.isFinite(lat) ? lat : 3.4516,
    lon: Number.isFinite(lon) ? lon : -76.5320,
    city: city || "Cali, Colombia"
  };
}

function mapWmoToTheme(code, isDay) {
  const c = Number(code);
  if (c === 95 || c === 96 || c === 99) {
    return { theme: "tormenta", label: "Tormenta eléctrica" };
  }
  if (
    (c >= 51 && c <= 57) ||
    (c >= 61 && c <= 67) ||
    (c >= 80 && c <= 82)
  ) {
    const heavy = c === 63 || c === 65 || c === 67 || c === 81 || c === 82;
    return { theme: "lluvia", label: heavy ? "Lluvia" : "Llovizna" };
  }
  if (c === 1 || c === 2 || c === 3 || c === 45 || c === 48) {
    if (c === 45 || c === 48) return { theme: "nubes", label: "Neblina" };
    if (c === 3) return { theme: "nubes", label: "Nublado" };
    return { theme: "nubes", label: "Parcialmente nublado" };
  }
  if (c === 0) {
    return Number(isDay) === 1
      ? { theme: "sol", label: "Soleado" }
      : { theme: "flores", label: "Noche despejada" };
  }
  return { theme: "flores", label: "Ambiente floral" };
}

async function fetchLiveWeather(redis, loc) {
  if (redis) {
    try {
      const cached = await redis.get(WEATHER_CACHE_KEY);
      if (cached) {
        const parsed = typeof cached === "string" ? JSON.parse(cached) : cached;
        if (parsed && typeof parsed.code === "number") return parsed;
      }
    } catch (_) {}
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const apiUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(loc.lat)}` +
      `&longitude=${encodeURIComponent(loc.lon)}` +
      `&current=weather_code,is_day,temperature_2m,precipitation,cloud_cover` +
      `&timezone=America%2FBogota`;
    const res = await fetch(apiUrl, { signal: controller.signal });
    if (!res.ok) throw new Error(`open_meteo_${res.status}`);
    const data = await res.json();
    const cur = data && data.current ? data.current : null;
    if (!cur || typeof cur.weather_code !== "number") {
      throw new Error("open_meteo_invalid_payload");
    }
    const mapped = mapWmoToTheme(cur.weather_code, cur.is_day);
    const snapshot = {
      code: cur.weather_code,
      isDay: Number(cur.is_day) === 1 ? 1 : 0,
      tempC: typeof cur.temperature_2m === "number" ? Math.round(cur.temperature_2m) : null,
      precipitation: typeof cur.precipitation === "number" ? cur.precipitation : 0,
      cloudCover: typeof cur.cloud_cover === "number" ? cur.cloud_cover : null,
      theme: mapped.theme,
      label: mapped.label,
      fetchedAt: new Date().toISOString()
    };
    if (redis) {
      await redis.set(WEATHER_CACHE_KEY, JSON.stringify(snapshot), { ex: CACHE_TTL_SEC }).catch(() => {});
    }
    return snapshot;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request) {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") || "public";
  const isAdminScope = scope === "admin";
  if (isAdminScope) {
    const auth = requireAdmin(request);
    if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  }

  const redis = getRedis();
  const loc = getLocation();

  let overrideMode = "auto";
  let overridePeriod = "auto";
  if (redis) {
    try {
      const [savedMode, savedPeriod] = await Promise.all([
        redis.get(WEATHER_MODE_KEY),
        redis.get(DAY_PERIOD_KEY)
      ]);
      const normMode = String(savedMode || "auto").trim().toLowerCase();
      const normPeriod = String(savedPeriod || "auto").trim().toLowerCase();
      if (VALID_MODES.has(normMode)) overrideMode = normMode;
      if (VALID_PERIODS.has(normPeriod)) overridePeriod = normPeriod;
    } catch (_) {}
  }

  let weather = null;
  if (overrideMode === "auto" || overridePeriod === "auto" || isAdminScope) {
    try {
      weather = await fetchLiveWeather(redis, loc);
    } catch (err) {
      console.error("weather fetch error:", err && err.message ? err.message : err);
      weather = null;
    }
  }

  let activeTheme = "flores";
  let source = "fallback";
  if (overrideMode !== "auto") {
    activeTheme = overrideMode;
    source = "manual";
  } else if (weather && VALID_MODES.has(weather.theme)) {
    activeTheme = weather.theme;
    source = "live";
  }

  let activePeriod = getCaliHourPeriod();
  let periodSource = "clock";
  if (overridePeriod !== "auto") {
    activePeriod = overridePeriod;
    periodSource = "manual";
  } else if (weather && (weather.isDay === 0 || weather.isDay === 1)) {
    activePeriod = weather.isDay === 1 ? "dia" : "noche";
    periodSource = "live";
  }

  return Response.json(
    {
      ok: true,
      city: loc.city,
      overrideMode,
      overridePeriod,
      activeTheme,
      activePeriod,
      source,
      periodSource,
      weather
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request) {
  const auth = requireAdmin(request);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

  const redis = getRedis();
  if (!redis) return Response.json({ error: "redis_not_configured" }, { status: 503 });

  try {
    const data = await request.json();
    const out = { ok: true };
    if (data.mode !== undefined) {
      const mode = String(data.mode || "auto").trim().toLowerCase();
      if (!VALID_MODES.has(mode)) {
        return Response.json({ error: "invalid_mode" }, { status: 400 });
      }
      await redis.set(WEATHER_MODE_KEY, mode);
      out.mode = mode;
    }
    if (data.period !== undefined) {
      const period = String(data.period || "auto").trim().toLowerCase();
      if (!VALID_PERIODS.has(period)) {
        return Response.json({ error: "invalid_period" }, { status: 400 });
      }
      await redis.set(DAY_PERIOD_KEY, period);
      out.period = period;
    }
    return Response.json(out, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("weather POST error:", err);
    return Response.json({ error: "weather_save_failed" }, { status: 500 });
  }
}
