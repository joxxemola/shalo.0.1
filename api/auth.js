import crypto from "node:crypto";
import { getRedis } from "./_lib/redis.js";
import { requireAdmin } from "./_lib/push.js";
import { sendMilestoneEmail } from "./_lib/email.js";
import {
  USERS_KEY,
  hasGmailConfig,
  hasOtpMailConfig,
  isValidEmail,
  hashOtp,
  safeEqualHex,
  signSessionToken,
  getSessionUser,
  buildSessionCookie,
  getAuthGateEnabled,
  setAuthGateEnabled,
  getInteractiveEmails,
  setInteractiveEmail,
  isInteractiveUser,
  sendOtpEmail
} from "./_lib/auth.js";

const OTP_PREFIX = "shalo:otp:";
const COOLDOWN_PREFIX = "shalo:otp:cd:";
const ACTIVITY_KEY = "shalo:activity";

export async function GET(request) {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") || "session";
  const gateEnabled = await getAuthGateEnabled();

  if (scope === "admin") {
    const auth = requireAdmin(request);
    if (!auth.ok) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }
    const redis = getRedis();
    let users = [];
    if (redis) {
      try {
        const rawMap = (await redis.hgetall(USERS_KEY)) || {};
        users = Object.values(rawMap)
          .map(v => (typeof v === "string" ? JSON.parse(v) : v))
          .filter(Boolean)
          .sort((a, b) => new Date(b.lastLoginAt || 0).getTime() - new Date(a.lastLoginAt || 0).getTime());
      } catch (err) {
        console.error("auth admin users read error:", err);
      }
    }
    const interactiveEmails = await getInteractiveEmails();
    return Response.json(
      {
        ok: true,
        gateEnabled,
        interactiveEmails,
        gmailConfigured: hasGmailConfig(),
        mailConfigured: hasOtpMailConfig(),
        redisConfigured: Boolean(redis),
        users
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const user = getSessionUser(request);
  const canInteract = user ? await isInteractiveUser(user) : false;
  return Response.json(
    {
      gateEnabled,
      authenticated: Boolean(user),
      user: user ? { ...user, canInteract } : null,
      canInteract,
      gmailConfigured: hasGmailConfig(),
      mailConfigured: hasOtpMailConfig()
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request) {
  try {
    const data = await request.json();
    const action = String(data.action || "").trim();

    if (action === "logout") {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": buildSessionCookie("", 0),
          "Cache-Control": "no-store"
        }
      });
    }

    if (action === "toggle-gate") {
      const auth = requireAdmin(request);
      if (!auth.ok) {
        return Response.json({ error: auth.error }, { status: auth.status });
      }
      const next = await setAuthGateEnabled(Boolean(data.enabled));
      return Response.json({ ok: true, gateEnabled: next });
    }

    if (action === "toggle-interactive") {
      const auth = requireAdmin(request);
      if (!auth.ok) {
        return Response.json({ error: auth.error }, { status: auth.status });
      }
      const email = String(data.email || "").trim().toLowerCase();
      const list = await setInteractiveEmail(email, Boolean(data.enabled));
      return Response.json({ ok: true, interactiveEmails: list });
    }

    const redis = getRedis();
    if (!redis) {
      return Response.json(
        { error: "redis_not_configured", message: "Falta conectar Upstash Redis." },
        { status: 503 }
      );
    }

    if (action === "request-code") {
      if (!hasOtpMailConfig()) {
        return Response.json(
          { error: "mail_not_configured", message: "Falta configurar Gmail SMTP (GMAIL_USER y GMAIL_APP_PASSWORD) en Vercel." },
          { status: 503 }
        );
      }

      const name = String(data.name || "").trim().replace(/\s+/g, " ").slice(0, 50);
      const email = String(data.email || "").trim().toLowerCase();

      if (name.length < 2) {
        return Response.json({ error: "invalid_name", message: "Escribe tu nombre (mínimo 2 letras)." }, { status: 400 });
      }
      if (!isValidEmail(email)) {
        return Response.json({ error: "invalid_email", message: "Escribe un correo electrónico válido." }, { status: 400 });
      }

      // Límite de 1 código cada 60 segundos por correo
      const cdKey = `${COOLDOWN_PREFIX}${email}`;
      const allowed = await redis.set(cdKey, "1", { nx: true, ex: 60 });
      if (allowed !== "OK") {
        return Response.json(
          { error: "cooldown", message: "Espera un minuto antes de pedir otro código." },
          { status: 429 }
        );
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const record = {
        name,
        email,
        hash: hashOtp(email, code),
        attempts: 0,
        createdAt: new Date().toISOString()
      };
      await redis.set(`${OTP_PREFIX}${email}`, JSON.stringify(record), { ex: 600 });

      try {
        const mailRes = await sendOtpEmail({ to: email, name, code });
        return Response.json({ ok: true, provider: mailRes.provider, expiresInMinutes: 10 });
      } catch (mailErr) {
        await redis.del(`${OTP_PREFIX}${email}`).catch(() => {});
        await redis.del(cdKey).catch(() => {});
        console.error("sendOtpEmail error:", mailErr && mailErr.message);
        const msg = mailErr && mailErr.message === "resend_domain_required"
          ? "Con Resend gratis solo se puede enviar a tu propio correo. Configura GMAIL_USER y GMAIL_APP_PASSWORD en Vercel."
          : "No pudimos enviar el correo. Revisa el correo escrito o la configuración SMTP.";
        return Response.json({ error: "mail_send_failed", message: msg }, { status: 502 });
      }
    }

    if (action === "verify-code") {
      const email = String(data.email || "").trim().toLowerCase();
      const code = String(data.code || "").replace(/\D/g, "").slice(0, 6);

      if (!isValidEmail(email) || code.length !== 6) {
        return Response.json({ error: "invalid_code", message: "Escribe el código de 6 dígitos." }, { status: 400 });
      }

      const otpKey = `${OTP_PREFIX}${email}`;
      const raw = await redis.get(otpKey);
      if (!raw) {
        return Response.json(
          { error: "code_expired", message: "El código venció o no existe. Pide uno nuevo." },
          { status: 400 }
        );
      }

      const record = typeof raw === "string" ? JSON.parse(raw) : raw;
      const attempts = Number(record.attempts || 0) + 1;
      if (attempts > 5) {
        await redis.del(otpKey);
        return Response.json(
          { error: "too_many_attempts", message: "Demasiados intentos. Pide un código nuevo." },
          { status: 429 }
        );
      }

      const matches = safeEqualHex(hashOtp(email, code), record.hash);
      if (!matches) {
        record.attempts = attempts;
        await redis.set(otpKey, JSON.stringify(record), { ex: 600 });
        return Response.json(
          { error: "wrong_code", message: `Código incorrecto (${5 - attempts} intento(s) restantes).` },
          { status: 400 }
        );
      }

      // Código válido: un solo uso
      await redis.del(otpKey);

      const nowIso = new Date().toISOString();
      const existingRaw = await redis.hget(USERS_KEY, email);
      const existing = existingRaw ? (typeof existingRaw === "string" ? JSON.parse(existingRaw) : existingRaw) : null;
      const userObj = {
        name: record.name,
        email,
        firstLoginAt: (existing && existing.firstLoginAt) || nowIso,
        lastLoginAt: nowIso,
        loginCount: Number((existing && existing.loginCount) || 0) + 1
      };

      await redis.hset(USERS_KEY, { [email]: JSON.stringify(userObj) });
      await redis.lpush(
        ACTIVITY_KEY,
        JSON.stringify({
          type: "login",
          page: "/index.html",
          label: `Inició sesión: ${userObj.name} (${email})`,
          at: nowIso
        })
      );
      await redis.ltrim(ACTIVITY_KEY, 0, 99);

      // Aviso discreto a Jose por Resend si está activo
      await sendMilestoneEmail({
        subject: `👋 ${userObj.name} inició sesión en Shalo`,
        heading: `${userObj.name} verificó su correo`,
        body: `${userObj.name} (${email}) entró a https://rincondeshalo.vercel.app/. Total de ingresos: ${userObj.loginCount}.`,
        ctaUrl: "/enviar.html",
        ctaLabel: "Ver usuarios registrados"
      }).catch(() => {});

      const canInteract = await isInteractiveUser(userObj);
      const token = signSessionToken({ name: userObj.name, email: userObj.email });
      return new Response(
        JSON.stringify({ ok: true, user: { name: userObj.name, email: userObj.email, canInteract }, canInteract }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Set-Cookie": buildSessionCookie(token),
            "Cache-Control": "no-store"
          }
        }
      );
    }

    return Response.json({ error: "invalid_action" }, { status: 400 });
  } catch (err) {
    console.error("auth POST error:", err);
    return Response.json({ error: "auth_failed", message: "Error interno del servidor." }, { status: 500 });
  }
}
