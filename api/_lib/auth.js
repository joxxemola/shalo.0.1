import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { getRedis } from "./redis.js";

export const SESSION_COOKIE = "shalo_session";
export const GATE_KEY = "shalo:settings:auth_gate";
export const INTERACTIVE_KEY = "shalo:settings:interactive_emails";
export const USERS_KEY = "shalo:users";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 90; // 90 días

export async function getInteractiveEmails() {
  const list = new Set();
  const envRaw = (process.env.SALO_EMAIL || "").trim();
  if (envRaw) {
    envRaw.split(",").map(s => s.trim().toLowerCase()).filter(Boolean).forEach(e => list.add(e));
  }
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.get(INTERACTIVE_KEY);
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed)) {
        parsed.map(s => String(s || "").trim().toLowerCase()).filter(Boolean).forEach(e => list.add(e));
      }
    } catch (_) {}
  }
  return [...list];
}

export async function setInteractiveEmail(email, enabled) {
  const redis = getRedis();
  if (!redis) throw new Error("redis_not_configured");
  const norm = String(email || "").trim().toLowerCase();
  if (!isValidEmail(norm)) throw new Error("invalid_email");
  const current = new Set(await getInteractiveEmails());
  if (enabled) current.add(norm);
  else current.delete(norm);
  const arr = [...current];
  await redis.set(INTERACTIVE_KEY, JSON.stringify(arr));
  return arr;
}

export async function isInteractiveUser(user) {
  if (!user || !user.email) return false;
  const email = String(user.email).trim().toLowerCase();
  const allowed = await getInteractiveEmails();
  return allowed.includes(email);
}

function getSigningKey() {
  const custom = (process.env.SESSION_SECRET || "").trim();
  if (custom) return custom;
  const admin = (process.env.ADMIN_SECRET || "").trim();
  if (admin) {
    return crypto.createHash("sha256").update(`shalo-session-key:${admin}`).digest("hex");
  }
  return "";
}

export function hasGmailConfig() {
  return Boolean(
    (process.env.GMAIL_USER || "").trim() &&
    (process.env.GMAIL_APP_PASSWORD || "").trim()
  );
}

export function hasOtpMailConfig() {
  return hasGmailConfig() || Boolean((process.env.RESEND_API_KEY || "").trim());
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

export function hashOtp(email, code) {
  const key = getSigningKey() || "shalo-otp-fallback";
  return crypto.createHash("sha256").update(`${email}:${code}:${key}`).digest("hex");
}

export function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function b64u(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64u(str) {
  const norm = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = "=".repeat((4 - (norm.length % 4)) % 4);
  return Buffer.from(norm + pad, "base64").toString("utf8");
}

export function signSessionToken({ name, email }) {
  const key = getSigningKey();
  if (!key) throw new Error("session_secret_missing");
  const payload = {
    name,
    email,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE
  };
  const body = b64u(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", key)
    .update(body)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${body}.${sig}`;
}

export function verifySessionToken(token) {
  const key = getSigningKey();
  if (!key || !token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto
    .createHmac("sha256", key)
    .update(body)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  if (!safeEqualHex(sig, expected)) return null;
  try {
    const payload = JSON.parse(unb64u(body));
    if (!payload || !payload.email || !payload.name) return null;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return { name: String(payload.name), email: String(payload.email) };
  } catch (_) {
    return null;
  }
}

export function parseCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return "";
}

export function getSessionUser(request) {
  const token = parseCookie(request, SESSION_COOKIE);
  if (!token) return null;
  return verifySessionToken(token);
}

export function buildSessionCookie(token, maxAge = SESSION_MAX_AGE) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export async function getAuthGateEnabled() {
  const redis = getRedis();
  if (!redis) return false;
  try {
    const val = await redis.get(GATE_KEY);
    return val === true || val === "true" || val === "1" || val === 1;
  } catch (_) {
    return false;
  }
}

export async function setAuthGateEnabled(enabled) {
  const redis = getRedis();
  if (!redis) throw new Error("redis_not_configured");
  await redis.set(GATE_KEY, enabled ? "true" : "false");
  return Boolean(enabled);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendOtpEmail({ to, name, code }) {
  const html = `
    <div style="background:#11050b;padding:30px 16px;font-family:Georgia,serif;color:#f8eee6;">
      <div style="max-width:480px;margin:0 auto;background:#220c15;border:1px solid rgba(232,201,142,0.36);border-radius:22px;padding:28px 24px;text-align:center;">
        <div style="font-family:sans-serif;font-size:11px;letter-spacing:0.24em;text-transform:uppercase;color:#e8c98e;margin-bottom:10px;">
          Rincón de Shalo
        </div>
        <h2 style="margin:0 0 10px;font-size:24px;font-weight:500;color:#fffaf6;">
          Hola, ${escapeHtml(name)}
        </h2>
        <p style="margin:0 0 20px;font-size:16px;line-height:1.5;color:#f3cdd6;">
          Usa este código para verificar tu correo y entrar a la página:
        </p>
        <div style="display:inline-block;padding:14px 28px;border-radius:16px;background:rgba(232,201,142,0.14);border:1px solid rgba(232,201,142,0.55);font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#ffe8b8;">
          ${escapeHtml(code)}
        </div>
        <p style="margin:20px 0 0;font-family:sans-serif;font-size:12px;color:rgba(248,238,230,0.62);">
          Este código vence en 10 minutos. Si no lo pediste, puedes ignorar este correo.
        </p>
      </div>
    </div>
  `;

  if (hasGmailConfig()) {
    const user = (process.env.GMAIL_USER || "").trim();
    const pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user, pass }
    });
    await transporter.sendMail({
      from: `"Shalo" <${user}>`,
      to,
      subject: `${code} es tu código para entrar a Shalo`,
      text: `Hola, ${name}. Tu código para entrar a Shalo es: ${code} (vence en 10 minutos).`,
      html
    });
    return { sent: true, provider: "gmail" };
  }

  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    const from = (process.env.RESEND_FROM || "Shalo <onboarding@resend.dev>").trim();
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `${code} es tu código para entrar a Shalo`,
        html
      })
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      console.error("Resend OTP failed:", res.status, txt.slice(0, 240));
      throw new Error(res.status === 403 ? "resend_domain_required" : "email_send_failed");
    }
    return { sent: true, provider: "resend" };
  }

  throw new Error("mail_not_configured");
}
