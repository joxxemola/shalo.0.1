import { getRedis, hasRedis } from "./_lib/redis.js";
import { requireAdmin } from "./_lib/push.js";
import { sendMilestoneEmail } from "./_lib/email.js";
import { getSessionUser, isInteractiveUser } from "./_lib/auth.js";

const ACTIVITY_KEY = "shalo:activity";
const REACTIONS_KEY = "shalo:reactions";
const WISHES_COUNT_KEY = "shalo:wishes:count";
const WISHES_LIST_KEY = "shalo:wishes:list";
const NOTIFIED_PREFIX = "shalo:emailed:";
const ONLINE_ZSET = "shalo:online";
const ONLINE_META = "shalo:online:meta";
const ONLINE_WINDOW_MS = 120 * 1000; // 2 minutos

function detectDeviceLabel(uaRaw) {
  const ua = String(uaRaw || "");
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh|Mac OS/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  return "Dispositivo";
}

const MILESTONE_PAGES = {
  "/cartas/Feliz_Ano_2027.html": "Carta Feliz Año Nuevo 2027",
  "/proyectos-3d/linternas-salo/index.html": "Noche de Linternas 3D",
  "/calendario-adviento/dia-31": "Día 31 del Calendario de Adviento",
  "/proyectos-3d/corazon-2027/index.html": "Corazón de Rosas 3D",
  "/cartas/San_Valentin_2027.html": "Carta San Valentín 2027",
  "/flores/Dia_de_la_Mujer_2027.html": "Invernadero Día de la Mujer 2027",
  "/proyectos-3d/cumple-18-salo/index.html": "Pastel 3D #18",
  "/cartas/Cumpleanos_Salo_18.html": "Carta Cumpleaños #18",
  "/juegos/Trivia_Shalo_2027.html": "Trivia Día de la Novia 2027",
  "/cartas/Dia_de_la_Novia_2027.html": "Carta Día de la Novia 2027",
  "/proyectos-3d/aniversario-2027/index.html": "Universo de Recuerdos 3D",
  "/cartas/Aniversario_2027.html": "Carta Aniversario 2027",
  "/cartas/Amor_y_Amistad_2027.html": "Raspa y Gana Amor y Amistad 2027",
  "/flores/Flores_Amarillas_2027.html": "Girasoles Dorados 2027"
};

function sanitizePage(raw) {
  const s = String(raw || "/").trim().slice(0, 120);
  if (!/^\/[a-zA-Z0-9/_.-]*$/.test(s)) return "/";
  return s;
}

export async function GET(request) {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") || "public";
  const page = sanitizePage(url.searchParams.get("page") || "/");
  const redis = getRedis();

  if (scope === "admin") {
    const auth = requireAdmin(request);
    if (!auth.ok) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }
    if (!redis) {
      return Response.json(
        { ok: true, redisConfigured: false, wishesCount: 0, wishes: [], reactions: {}, recentActivity: [], onlineUsers: [] },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    try {
      const cutoff = Date.now() - ONLINE_WINDOW_MS;
      const staleIds = await redis.zrange(ONLINE_ZSET, 0, cutoff, { byScore: true });
      if (staleIds && staleIds.length) {
        await Promise.all([
          redis.zremrangebyscore(ONLINE_ZSET, 0, cutoff),
          redis.hdel(ONLINE_META, ...staleIds.map(String))
        ]).catch(() => {});
      }

      const [wishesCount, rawWishes, reactions, rawActivity, activeIds, metaMap] = await Promise.all([
        redis.get(WISHES_COUNT_KEY),
        redis.lrange(WISHES_LIST_KEY, 0, 39),
        redis.hgetall(REACTIONS_KEY),
        redis.lrange(ACTIVITY_KEY, 0, 49),
        redis.zrange(ONLINE_ZSET, cutoff, "+inf", { byScore: true }),
        redis.hgetall(ONLINE_META)
      ]);
      const parseItem = (x) => (typeof x === "string" ? JSON.parse(x) : x);
      const onlineUsers = (activeIds || [])
        .map(id => {
          const raw = metaMap && metaMap[String(id)];
          if (!raw) return null;
          return parseItem(raw);
        })
        .filter(Boolean)
        .sort((a, b) => new Date(b.lastSeenAt || 0).getTime() - new Date(a.lastSeenAt || 0).getTime());

      return Response.json(
        {
          ok: true,
          redisConfigured: true,
          wishesCount: Number(wishesCount || 0),
          wishes: (rawWishes || []).map(parseItem).filter(Boolean),
          reactions: reactions || {},
          recentActivity: (rawActivity || []).map(parseItem).filter(Boolean),
          onlineUsers
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      console.error("activity admin GET error:", err);
      return Response.json({ error: "read_failed" }, { status: 500 });
    }
  }

  // Vista pública (solo contadores anónimos)
  if (!redis) {
    return Response.json(
      { redisConfigured: false, wishesCount: 0, reactionCount: 0 },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const [wishesCount, reactionCount] = await Promise.all([
      redis.get(WISHES_COUNT_KEY),
      redis.hget(REACTIONS_KEY, page)
    ]);
    return Response.json(
      {
        redisConfigured: true,
        wishesCount: Number(wishesCount || 0),
        reactionCount: Number(reactionCount || 0)
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("activity public GET error:", err);
    return Response.json({ redisConfigured: true, wishesCount: 0, reactionCount: 0 });
  }
}

export async function POST(request) {
  const redis = getRedis();
  if (!redis) {
    return Response.json({ ok: false, redisConfigured: false }, { status: 200 });
  }

  try {
    const data = await request.json();
    const type = String(data.type || "").trim();
    const page = sanitizePage(data.page || "/");
    const label = String(data.label || page).trim().slice(0, 80);
    const text = String(data.text || "").trim().slice(0, 220);
    const nowIso = new Date().toISOString();

    if (type === "heartbeat") {
      const sid = String(data.sessionId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
      if (sid.length < 6) {
        return Response.json({ ok: false, error: "invalid_session" }, { status: 400 });
      }
      const user = getSessionUser(request);
      const entry = {
        sessionId: sid,
        name: user ? user.name : null,
        email: user ? user.email : null,
        page,
        label,
        device: detectDeviceLabel(request.headers.get("user-agent")),
        lastSeenAt: nowIso
      };
      await Promise.all([
        redis.zadd(ONLINE_ZSET, { score: Date.now(), member: sid }),
        redis.hset(ONLINE_META, { [sid]: JSON.stringify(entry) })
      ]);
      return Response.json({ ok: true });
    }

    if (type === "open") {
      const event = { type: "open", page, label, at: nowIso };
      await redis.lpush(ACTIVITY_KEY, JSON.stringify(event));
      await redis.ltrim(ACTIVITY_KEY, 0, 99);

      // Si es una sorpresa clave y nunca se ha avisado por correo, manda 1 correo a Jose
      if (MILESTONE_PAGES[page]) {
        const flagKey = `${NOTIFIED_PREFIX}${page}`;
        const firstTime = await redis.set(flagKey, nowIso, { nx: true });
        if (firstTime === "OK") {
          await sendMilestoneEmail({
            subject: `✨ Salo acaba de abrir: ${MILESTONE_PAGES[page]}`,
            heading: `¡Abrió ${MILESTONE_PAGES[page]}!`,
            body: `Tu rincón registró la primera visita de Salo a "${MILESTONE_PAGES[page]}".`,
            ctaUrl: page === "/calendario-adviento/dia-31" ? "/calendario-adviento/index.html" : page,
            ctaLabel: "Abrir esa sorpresa"
          });
        }
      }
      return Response.json({ ok: true, redisConfigured: true });
    }

    if (type === "reaction") {
      const user = getSessionUser(request);
      const allowed = await isInteractiveUser(user);
      if (!allowed) {
        return Response.json(
          { ok: false, error: "solo_salo", message: "Solo Salo verificada puede reaccionar." },
          { status: 403 }
        );
      }
      const delta = data.active === false ? -1 : 1;
      const nextRaw = await redis.hincrby(REACTIONS_KEY, page, delta);
      const count = Math.max(0, Number(nextRaw || 0));
      if (nextRaw < 0) await redis.hset(REACTIONS_KEY, { [page]: 0 });

      if (delta > 0) {
        const event = { type: "reaction", page, label, at: nowIso };
        await redis.lpush(ACTIVITY_KEY, JSON.stringify(event));
        await redis.ltrim(ACTIVITY_KEY, 0, 99);
      }
      return Response.json({ ok: true, redisConfigured: true, reactionCount: count });
    }

    if (type === "wish") {
      const user = getSessionUser(request);
      const allowed = await isInteractiveUser(user);
      if (!allowed) {
        return Response.json(
          { ok: false, error: "solo_salo", message: "Solo Salo verificada puede enviar deseos o mensajes." },
          { status: 403 }
        );
      }
      const wishesCount = Number(await redis.incr(WISHES_COUNT_KEY));
      if (text) {
        const wishObj = { text, at: nowIso };
        await redis.lpush(WISHES_LIST_KEY, JSON.stringify(wishObj));
        await redis.ltrim(WISHES_LIST_KEY, 0, 99);
      }
      const event = {
        type: "wish",
        page: "/proyectos-3d/linternas-salo/index.html",
        label: text ? `Deseo: "${text.slice(0, 60)}"` : "Lanzó un deseo en Noche de Linternas 3D",
        at: nowIso
      };
      await redis.lpush(ACTIVITY_KEY, JSON.stringify(event));
      await redis.ltrim(ACTIVITY_KEY, 0, 99);

      if (text) {
        await sendMilestoneEmail({
          subject: "🏮 Nuevo deseo en Noche de Linternas 3D",
          heading: "Salo escribió un deseo ✨",
          body: `"${text}" (Deseo #${wishesCount} lanzado en Noche de Linternas 3D).`,
          ctaUrl: "/enviar.html",
          ctaLabel: "Ver todos los deseos"
        });
      }
      return Response.json({ ok: true, redisConfigured: true, wishesCount });
    }

    if (type === "gift_claim") {
      const user = getSessionUser(request);
      const allowed = await isInteractiveUser(user);
      if (!allowed) {
        return Response.json(
          { ok: false, error: "solo_salo", message: "Solo Salo verificada puede reclamar este regalo." },
          { status: 403 }
        );
      }
      const who = user && user.name ? user.name : "Salo";
      const giftMsg = text || "Raspa y Gana · Regalo de San Valentín 2027";
      const event = {
        type: "gift_claim",
        page,
        label: `🎁 ${who} reclamó: ${giftMsg.slice(0, 60)}`,
        at: nowIso
      };
      await redis.lpush(ACTIVITY_KEY, JSON.stringify(event));
      await redis.ltrim(ACTIVITY_KEY, 0, 99);
      await redis.lpush(WISHES_LIST_KEY, JSON.stringify({ text: `🎁 [${label}] ${giftMsg}`, at: nowIso }));
      await redis.ltrim(WISHES_LIST_KEY, 0, 99);

      await sendMilestoneEmail({
        subject: `🎁 ${who} reclamó su Raspa y Gana`,
        heading: `¡${who} raspó y reclamó su regalo!`,
        body: `Reclamó "${giftMsg}" en "${label}". Ya puedes enviarle el detalle directo a su cuenta 💕`,
        ctaUrl: "/enviar.html",
        ctaLabel: "Abrir panel de control"
      });
      return Response.json({ ok: true, redisConfigured: true });
    }

    return Response.json({ error: "invalid_type" }, { status: 400 });
  } catch (err) {
    console.error("activity POST error:", err);
    return Response.json({ error: "activity_failed" }, { status: 500 });
  }
}
