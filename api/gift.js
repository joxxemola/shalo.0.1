import crypto from "node:crypto";
import { getRedis } from "./_lib/redis.js";
import { requireAdmin, sendPushToAll } from "./_lib/push.js";
import { sendMilestoneEmail } from "./_lib/email.js";
import { getSessionUser, isInteractiveUser } from "./_lib/auth.js";

const GIFTS_HASH = "shalo:gifts";
const SAVED_PAYOUTS_HASH = "shalo:gift:saved-payouts";
const LOCK_PREFIX = "shalo:gift:lock:";
const TRIES_PREFIX = "shalo:gift:tries:";
const MAX_TRIES = 3;
const MAX_PAYOUT_UPDATES = 3;
const PAYOUT_TYPES = new Set(["Bre-B", "Nequi", "Daviplata", "Cuenta bancaria"]);

const GIFT_REGISTRY = {
  valentin2027: {
    prefix: "VAL",
    label: "Raspa y Gana · San Valentín 2027",
    page: "/cartas/San_Valentin_2027.html"
  },
  cumple18: {
    prefix: "HBD",
    label: "Raspa y Gana · Cumpleaños #18",
    page: "/cartas/Cumpleanos_Salo_18.html"
  },
  test100: {
    prefix: "TST",
    label: "Prueba privada de envío (sin push a Salo)",
    page: "/enviar.html",
    adminOnly: true
  }
};

function normalizeAnswer(raw) {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sha256(str) {
  return crypto.createHash("sha256").update(str).digest("hex");
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function getGiftConfig() {
  const providerRaw = (process.env.GIFT_PROVIDER || "manual").trim().toLowerCase();
  const provider = providerRaw === "mercadopago" ? "mercadopago" : "manual";
  const question = (process.env.GIFT_SECRET_QUESTION || "¿Cómo firmo siempre tus cartas especiales aquí?").trim();
  const rawAnswer = (process.env.GIFT_SECRET_ANSWER || "").trim();
  const amountCop = Math.max(0, Math.floor(Number(process.env.GIFT_AMOUNT_COP || 100)));
  const maxAmountCop = Math.max(0, Math.floor(Number(process.env.GIFT_MAX_AMOUNT_COP || 100)));
  const mpToken = (process.env.MP_ACCESS_TOKEN || "").trim();
  const recipientEmail = (process.env.GIFT_RECIPIENT_EMAIL || "").trim().toLowerCase();
  const autoSend = ["1", "true", "yes"].includes((process.env.GIFT_AUTO_SEND || "false").trim().toLowerCase());

  return {
    provider,
    question,
    hasAnswer: Boolean(rawAnswer),
    answerHash: rawAnswer ? sha256(normalizeAnswer(rawAnswer)) : "",
    amountCop,
    maxAmountCop,
    amountAllowed: amountCop > 0 && amountCop <= maxAmountCop,
    mpConfigured: Boolean(mpToken),
    recipientConfigured: Boolean(recipientEmail),
    autoSend,
    mpToken,
    recipientEmail
  };
}

async function sendMercadoPagoPayout({ cfg, record }) {
  if (!cfg.mpConfigured || !cfg.recipientConfigured) {
    throw new Error("mp_not_configured");
  }
  if (!cfg.amountAllowed) {
    throw new Error("amount_exceeds_limit");
  }

  const idempotencyKey = `shalo-${record.giftId}-${record.code}`;
  const res = await fetch("https://api.mercadopago.com/v1/payouts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.mpToken}`,
      "Content-Type": "application/json",
      "X-Idempotency-Key": idempotencyKey
    },
    body: JSON.stringify({
      external_reference: idempotencyKey,
      description: `${record.label} (${record.code})`,
      notification_mode: "automatic",
      transactions: [
        {
          id: record.code,
          receiver: {
            email: cfg.recipientEmail
          },
          amount: {
            value: cfg.amountCop,
            currency_id: "COP"
          }
        }
      ]
    })
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("Mercado Pago payout error:", res.status, JSON.stringify(payload).slice(0, 300));
    const msg = payload && (payload.message || payload.error) ? String(payload.message || payload.error) : `HTTP ${res.status}`;
    throw new Error(`mp_failed:${msg}`);
  }
  return payload;
}

export async function GET(request) {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") || "public";
  const cfg = getGiftConfig();
  const redis = getRedis();

  if (scope === "admin") {
    const auth = requireAdmin(request);
    if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

    let claims = [];
    let savedPayouts = [];
    if (redis) {
      try {
        const [rawMap, rawSaved] = await Promise.all([
          redis.hgetall(GIFTS_HASH),
          redis.hgetall(SAVED_PAYOUTS_HASH)
        ]);
        claims = Object.values(rawMap || {})
          .map(v => (typeof v === "string" ? JSON.parse(v) : v))
          .filter(Boolean)
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        savedPayouts = Object.entries(rawSaved || {})
          .map(([email, v]) => {
            const parsed = typeof v === "string" ? JSON.parse(v) : v;
            return parsed ? { email, ...parsed } : null;
          })
          .filter(Boolean);
      } catch (err) {
        console.error("gift admin read error:", err);
      }
    }
    return Response.json(
      {
        ok: true,
        config: {
          provider: cfg.provider,
          question: cfg.question,
          hasAnswer: cfg.hasAnswer,
          amountCop: cfg.amountCop,
          maxAmountCop: cfg.maxAmountCop,
          amountAllowed: cfg.amountAllowed,
          mpConfigured: cfg.mpConfigured,
          recipientConfigured: cfg.recipientConfigured,
          autoSend: cfg.autoSend
        },
        savedPayouts,
        claims
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const giftId = String(url.searchParams.get("giftId") || "").trim();
  if (!GIFT_REGISTRY[giftId]) {
    return Response.json({ error: "invalid_gift" }, { status: 400 });
  }

  let status = "unclaimed";
  let code = null;
  let hasPayoutKey = false;
  let payoutType = null;
  let payoutReused = false;
  if (redis) {
    try {
      const raw = await redis.hget(GIFTS_HASH, giftId);
      if (raw) {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        status = parsed.status || "pending";
        code = parsed.code || null;
        hasPayoutKey = Boolean(parsed.payoutKey);
        payoutType = parsed.payoutType || null;
        payoutReused = Boolean(parsed.payoutReused);
      }
    } catch (_) {}
  }

  return Response.json(
    {
      ok: true,
      configured: cfg.hasAnswer,
      question: cfg.question,
      status,
      code,
      hasPayoutKey,
      payoutType,
      payoutReused
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request) {
  const redis = getRedis();
  if (!redis) return Response.json({ error: "redis_not_configured" }, { status: 503 });

  try {
    const data = await request.json();
    const action = String(data.action || "").trim();
    const giftId = String(data.giftId || "").trim();
    const meta = GIFT_REGISTRY[giftId];
    const cfg = getGiftConfig();

    if (!meta) return Response.json({ error: "invalid_gift" }, { status: 400 });

    if (action === "claim") {
      if (meta.adminOnly) {
        return Response.json({ error: "invalid_gift" }, { status: 400 });
      }
      // Layer 1: Verified Salo session only
      const user = getSessionUser(request);
      const allowed = await isInteractiveUser(user);
      if (!allowed) {
        return Response.json(
          { error: "solo_salo", message: "Solo Salo verificada con su correo puede reclamar este regalo ✨" },
          { status: 403 }
        );
      }

      // Layer 2: Secret verification answer configured on server
      if (!cfg.hasAnswer) {
        return Response.json(
          { error: "gift_not_configured", message: "Aún falta configurar la pregunta secreta en Vercel." },
          { status: 503 }
        );
      }

      // Layer 3: Already claimed check
      const existing = await redis.hget(GIFTS_HASH, giftId);
      if (existing) {
        const parsed = typeof existing === "string" ? JSON.parse(existing) : existing;
        return Response.json(
          { error: "already_claimed", status: parsed.status, code: parsed.code, message: "Este vale ya fue reclamado." },
          { status: 409 }
        );
      }

      // Rate-limit max 3 wrong attempts per 30 minutes
      const triesKey = `${TRIES_PREFIX}${giftId}`;
      const tries = Number(await redis.get(triesKey) || 0);
      if (tries >= MAX_TRIES) {
        return Response.json(
          { error: "too_many_attempts", message: "Demasiados intentos. Espera 30 minutos para volver a intentar." },
          { status: 429 }
        );
      }

      const providedHash = sha256(normalizeAnswer(data.answer));
      if (!safeEqual(providedHash, cfg.answerHash)) {
        const nextTries = Number(await redis.incr(triesKey));
        await redis.expire(triesKey, 1800);
        const rem = Math.max(0, MAX_TRIES - nextTries);
        return Response.json(
          { error: "wrong_answer", remaining: rem, message: rem > 0 ? `Respuesta incorrecta (${rem} intento(s) restantes).` : "Demasiados intentos. Espera 30 minutos." },
          { status: 400 }
        );
      }

      // Atomic 1-time lock
      const lock = await redis.set(`${LOCK_PREFIX}${giftId}`, "1", { nx: true });
      if (lock !== "OK") {
        return Response.json({ error: "already_claimed", message: "Este vale ya fue reclamado." }, { status: 409 });
      }

      await redis.del(triesKey).catch(() => {});
      const code = `${meta.prefix}-${crypto.randomInt(1000, 9999)}`;
      const nowIso = new Date().toISOString();
      const record = {
        giftId,
        code,
        label: meta.label,
        page: meta.page,
        userName: user.name,
        userEmail: user.email,
        amountCop: cfg.amountCop,
        provider: cfg.provider,
        status: "pending",
        createdAt: nowIso
      };

      // Reuse previously saved payout key for this verified email (so Salo only enters it once!)
      const userEmailKey = String(user.email || "").toLowerCase();
      let savedPayout = null;
      try {
        const rawSaved = await redis.hget(SAVED_PAYOUTS_HASH, userEmailKey);
        if (rawSaved) {
          savedPayout = typeof rawSaved === "string" ? JSON.parse(rawSaved) : rawSaved;
        } else {
          const allRaw = (await redis.hgetall(GIFTS_HASH)) || {};
          const prev = Object.values(allRaw)
            .map(v => (typeof v === "string" ? JSON.parse(v) : v))
            .filter(r => r && r.giftId !== "test100" && String(r.userEmail || "").toLowerCase() === userEmailKey && r.payoutKey)
            .sort((a, b) => new Date(b.payoutUpdatedAt || b.createdAt || 0).getTime() - new Date(a.payoutUpdatedAt || a.createdAt || 0).getTime())[0];
          if (prev) {
            savedPayout = { payoutType: prev.payoutType || "Bre-B", payoutKey: prev.payoutKey, updatedAt: prev.payoutUpdatedAt || prev.createdAt };
            await redis.hset(SAVED_PAYOUTS_HASH, { [userEmailKey]: JSON.stringify(savedPayout) });
          }
        }
      } catch (_) {}

      if (savedPayout && savedPayout.payoutKey) {
        record.payoutType = savedPayout.payoutType || "Bre-B";
        record.payoutKey = savedPayout.payoutKey;
        record.payoutUpdatedAt = savedPayout.updatedAt || nowIso;
        record.payoutReused = true;
      }

      // Optional auto-send (disabled by default until Jose tests $100 COP manually!)
      if (cfg.provider === "mercadopago" && cfg.autoSend && cfg.mpConfigured && cfg.recipientConfigured && cfg.amountAllowed) {
        try {
          const mpRes = await sendMercadoPagoPayout({ cfg, record });
          record.status = "sent";
          record.sentAt = new Date().toISOString();
          record.payoutRef = String(mpRes.id || code);
        } catch (err) {
          record.status = "error";
          record.error = String(err.message || "payout_failed").slice(0, 160);
        }
      }

      await redis.hset(GIFTS_HASH, { [giftId]: JSON.stringify(record) });
      const keyLine = record.payoutKey
        ? ` Llave guardada reutilizada: ${record.payoutType} (${record.payoutKey}).`
        : " Pendiente de que registre su llave Bre-B / Nequi.";
      await sendMilestoneEmail({
        subject: record.payoutKey
          ? `🎁 ${user.name} reclamó ${code} (llave lista)`
          : `🎁 ${user.name} verificó y reclamó ${code}`,
        heading: record.status === "sent" ? `¡Envío automático completado (${code})!` : `¡Nuevo vale listo para aprobar (${code})!`,
        body: `${user.name} superó la pregunta secreta en "${meta.label}". Monto configurado: $${cfg.amountCop} COP (${cfg.provider}). Estado: ${record.status}.${keyLine}`,
        ctaUrl: "/enviar.html",
        ctaLabel: record.payoutKey ? "Copiar y marcar enviado" : "Abrir panel de envíos"
      }).catch(() => {});

      return Response.json({
        ok: true,
        status: record.status,
        code,
        hasPayoutKey: Boolean(record.payoutKey),
        payoutType: record.payoutType || null,
        payoutReused: Boolean(record.payoutReused)
      });
    }

    if (action === "set-payout-key") {
      if (meta.adminOnly) {
        return Response.json({ error: "invalid_gift" }, { status: 400 });
      }
      const user = getSessionUser(request);
      const allowed = await isInteractiveUser(user);
      if (!allowed) {
        return Response.json(
          { error: "solo_salo", message: "Solo Salo verificada con su correo puede guardar su llave ✨" },
          { status: 403 }
        );
      }

      const raw = await redis.hget(GIFTS_HASH, giftId);
      if (!raw) {
        return Response.json(
          { error: "not_found", message: "Primero debes responder la pregunta secreta." },
          { status: 404 }
        );
      }
      const record = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (String(record.userEmail || "").toLowerCase() !== String(user.email || "").toLowerCase()) {
        return Response.json({ error: "forbidden", message: "Solo quien reclamó este vale puede registrar su llave." }, { status: 403 });
      }
      if (record.status === "sent") {
        return Response.json({ error: "already_sent", message: "Este regalo ya fue marcado como enviado." }, { status: 409 });
      }

      const updates = Number(record.payoutUpdates || 0);
      if (updates >= MAX_PAYOUT_UPDATES) {
        return Response.json(
          { error: "too_many_updates", message: "Ya actualizaste tu llave 3 veces. Escríbele a tu Spider-Man si necesitas cambiarla." },
          { status: 429 }
        );
      }

      const rawType = String(data.payoutType || "Bre-B").trim();
      const payoutType = PAYOUT_TYPES.has(rawType) ? rawType : "Bre-B";
      const payoutKey = String(data.payoutKey || "")
        .replace(/[\u0000-\u001f\u007f<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);

      if (payoutKey.length < 4) {
        return Response.json(
          { error: "invalid_payout_key", message: "Escribe una llave, correo o número válido (mínimo 4 caracteres)." },
          { status: 400 }
        );
      }

      record.payoutType = payoutType;
      record.payoutKey = payoutKey;
      record.payoutUpdatedAt = new Date().toISOString();
      record.payoutUpdates = updates + 1;
      record.payoutReused = false;
      const savedEntry = { payoutType, payoutKey, updatedAt: record.payoutUpdatedAt };
      await Promise.all([
        redis.hset(GIFTS_HASH, { [giftId]: JSON.stringify(record) }),
        redis.hset(SAVED_PAYOUTS_HASH, { [String(user.email || "").toLowerCase()]: JSON.stringify(savedEntry) })
      ]);

      await sendMilestoneEmail({
        subject: `🔑 ${user.name} dejó su ${payoutType} (${record.code})`,
        heading: `Llave lista para ${record.code}`,
        body: `${user.name} registró su dato para "${meta.label}". Medio: ${payoutType}. Llave o número: ${payoutKey}. Monto ref.: $${record.amountCop || cfg.amountCop} COP.`,
        ctaUrl: "/enviar.html",
        ctaLabel: "Copiar y marcar enviado"
      }).catch(() => {});

      return Response.json({ ok: true, hasPayoutKey: true, payoutType, code: record.code });
    }

    if (action === "approve-send") {
      const auth = requireAdmin(request);
      if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

      const raw = await redis.hget(GIFTS_HASH, giftId);
      if (!raw) return Response.json({ error: "not_found" }, { status: 404 });
      const record = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (record.status === "sent") {
        return Response.json({ ok: true, status: "sent", alreadySent: true, record });
      }

      if (cfg.provider === "mercadopago" && data.mode !== "manual") {
        if (!cfg.mpConfigured || !cfg.recipientConfigured) {
          return Response.json({ error: "mp_not_configured", message: "Falta MP_ACCESS_TOKEN o GIFT_RECIPIENT_EMAIL en Vercel." }, { status: 503 });
        }
        if (!cfg.amountAllowed) {
          return Response.json({ error: "amount_exceeds_limit", message: "GIFT_AMOUNT_COP supera GIFT_MAX_AMOUNT_COP." }, { status: 400 });
        }
        try {
          const mpRes = await sendMercadoPagoPayout({ cfg, record });
          record.status = "sent";
          record.provider = "mercadopago";
          record.amountCop = cfg.amountCop;
          record.sentAt = new Date().toISOString();
          record.payoutRef = String(mpRes.id || record.code);
          delete record.error;
        } catch (err) {
          record.status = "error";
          record.error = String(err.message || "payout_failed").slice(0, 160);
          await redis.hset(GIFTS_HASH, { [giftId]: JSON.stringify(record) });
          return Response.json({ error: "payout_failed", message: record.error, record }, { status: 502 });
        }
      } else {
        record.status = "sent";
        record.provider = "manual";
        record.sentAt = new Date().toISOString();
        delete record.error;
      }

      await redis.hset(GIFTS_HASH, { [giftId]: JSON.stringify(record) });
      if (!meta.adminOnly) {
        await sendPushToAll({
          title: "💸 ¡Tu regalo ya va en camino!",
          body: `Tu Spider-Man aprobó tu vale ${record.code}. Revisa tu cuenta 💕`,
          url: meta.page,
          tag: `gift-${record.code}`,
          saveToFeed: true
        }).catch(() => {});
      }

      return Response.json({ ok: true, status: "sent", record });
    }

    if (action === "create-test") {
      const auth = requireAdmin(request);
      if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
      const testMeta = GIFT_REGISTRY.test100;
      const code = `${testMeta.prefix}-${crypto.randomInt(1000, 9999)}`;
      const record = {
        giftId: "test100",
        code,
        label: testMeta.label,
        page: testMeta.page,
        userName: "Prueba Jose",
        userEmail: "admin-test",
        amountCop: cfg.amountCop,
        provider: cfg.provider,
        status: "pending",
        createdAt: new Date().toISOString()
      };
      await redis.hset(GIFTS_HASH, { test100: JSON.stringify(record) });
      return Response.json({ ok: true, record });
    }

    if (action === "test-claim") {
      const auth = requireAdmin(request);
      if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
      if (giftId !== "test100") return Response.json({ error: "invalid_gift" }, { status: 400 });
      if (!cfg.hasAnswer) {
        return Response.json({ error: "gift_not_configured", message: "Falta GIFT_SECRET_ANSWER en Vercel." }, { status: 503 });
      }
      const providedHash = sha256(normalizeAnswer(data.answer));
      if (!safeEqual(providedHash, cfg.answerHash)) {
        return Response.json({ error: "wrong_answer", message: "Respuesta incorrecta (prueba con la misma de GIFT_SECRET_ANSWER)." }, { status: 400 });
      }
      const testMeta = GIFT_REGISTRY.test100;
      const code = `${testMeta.prefix}-${crypto.randomInt(1000, 9999)}`;
      const record = {
        giftId: "test100",
        code,
        label: testMeta.label,
        page: testMeta.page,
        userName: "Prueba Jose",
        userEmail: "admin-test",
        amountCop: cfg.amountCop,
        provider: cfg.provider,
        status: "pending",
        createdAt: new Date().toISOString()
      };
      await redis.hset(GIFTS_HASH, { test100: JSON.stringify(record) });
      await sendMilestoneEmail({
        subject: `🎁 [PRUEBA] Vale verificado (${code})`,
        heading: `Prueba paso 1 completada (${code})`,
        body: `Superaste la pregunta secreta en modo prueba privada. Ahora registra tu llave Bre-B / Nequi en el paso 2. Monto ref.: $${cfg.amountCop} COP (${cfg.provider}). No se envió push a Salo.`,
        ctaUrl: "/enviar.html",
        ctaLabel: "Abrir panel de envíos"
      }).catch(() => {});
      return Response.json({ ok: true, status: record.status, code, record });
    }

    if (action === "test-set-payout-key") {
      const auth = requireAdmin(request);
      if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
      if (giftId !== "test100") return Response.json({ error: "invalid_gift" }, { status: 400 });
      const raw = await redis.hget(GIFTS_HASH, "test100");
      if (!raw) {
        return Response.json({ error: "not_found", message: "Primero completa el paso 1 (pregunta secreta)." }, { status: 404 });
      }
      const record = typeof raw === "string" ? JSON.parse(raw) : raw;
      const rawType = String(data.payoutType || "Bre-B").trim();
      const payoutType = PAYOUT_TYPES.has(rawType) ? rawType : "Bre-B";
      const payoutKey = String(data.payoutKey || "")
        .replace(/[\u0000-\u001f\u007f<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      if (payoutKey.length < 4) {
        return Response.json({ error: "invalid_payout_key", message: "Escribe una llave o número válido (mínimo 4 caracteres)." }, { status: 400 });
      }
      record.payoutType = payoutType;
      record.payoutKey = payoutKey;
      record.payoutUpdatedAt = new Date().toISOString();
      await redis.hset(GIFTS_HASH, { test100: JSON.stringify(record) });
      await sendMilestoneEmail({
        subject: `🔑 [PRUEBA] Llave ${payoutType} recibida (${record.code})`,
        heading: `Prueba paso 2 completada (${record.code})`,
        body: `Llave registrada en modo prueba privada. Medio: ${payoutType}. Llave o número: ${payoutKey}. Monto ref.: $${record.amountCop} COP. No se envió push a Salo.`,
        ctaUrl: "/enviar.html",
        ctaLabel: "Copiar y marcar enviado"
      }).catch(() => {});
      return Response.json({ ok: true, hasPayoutKey: true, payoutType, code: record.code, record });
    }

    if (action === "reset-test") {
      const auth = requireAdmin(request);
      if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
      await Promise.all([
        redis.hdel(GIFTS_HASH, giftId),
        redis.del(`${LOCK_PREFIX}${giftId}`),
        redis.del(`${TRIES_PREFIX}${giftId}`)
      ]);
      return Response.json({ ok: true, reset: giftId });
    }

    return Response.json({ error: "invalid_action" }, { status: 400 });
  } catch (err) {
    console.error("gift POST error:", err);
    return Response.json({ error: "gift_failed" }, { status: 500 });
  }
}
