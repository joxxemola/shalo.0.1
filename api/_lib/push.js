import crypto from "node:crypto";
import webpush from "web-push";
import { get, list, put, del } from "@vercel/blob";

export const FEED_PATH = "push/messages.json";
export const SUBS_PREFIX = "push/subs/";

export function hasBlobStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

export function hasVapidConfig() {
  return Boolean(
    (process.env.VAPID_PUBLIC_KEY || "").trim() &&
    (process.env.VAPID_PRIVATE_KEY || "").trim()
  );
}

export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function requireAdmin(request) {
  const adminSecret = (process.env.ADMIN_SECRET || "").trim();
  if (!adminSecret) {
    return { ok: false, status: 503, error: "admin_secret_not_configured" };
  }
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!safeEqual(token, adminSecret)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: true };
}

export async function readFeed() {
  if (!hasBlobStorage()) return [];
  try {
    const result = await get(FEED_PATH, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) return [];
    const text = await new Response(result.stream).text();
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    const status = err && (err.status || err.statusCode);
    const name = (err && err.name) || "";
    if (status === 404 || name === "BlobNotFoundError") return [];
    console.error("readFeed error:", err);
    return [];
  }
}

export async function listSubscriberCount() {
  if (!hasBlobStorage()) return 0;
  const { blobs } = await list({ prefix: SUBS_PREFIX });
  return blobs.length;
}

export async function sendPushToAll({ title, body, url = "/", tag, saveToFeed = true }) {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "mailto:shalo@rincondeshalo.vercel.app").trim();

  if (!publicKey || !privateKey || !hasBlobStorage()) {
    throw new Error("push_not_configured");
  }

  const cleanTitle = String(title || "").trim().slice(0, 80);
  const cleanBody = String(body || "").trim().slice(0, 240);
  const cleanUrl = String(url || "/").startsWith("/") ? String(url || "/") : "/";
  const cleanTag = String(tag || `shalo-${Date.now()}`).slice(0, 48);

  webpush.setVapidDetails(subject, publicKey, privateKey);

  let savedToFeed = false;
  const messageId = `msg-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  if (saveToFeed) {
    const feed = await readFeed();
    feed.unshift({
      id: messageId,
      title: cleanTitle,
      body: cleanBody,
      url: cleanUrl,
      icon: "💌",
      cta: cleanUrl === "/" || cleanUrl === "/index.html" ? "Abrir inicio →" : "Ver sorpresa →",
      createdAt: new Date().toISOString()
    });
    await put(FEED_PATH, JSON.stringify(feed.slice(0, 40)), {
      access: "private",
      contentType: "application/json",
      allowOverwrite: true,
      addRandomSuffix: false
    });
    savedToFeed = true;
  }

  const { blobs } = await list({ prefix: SUBS_PREFIX });
  const payload = JSON.stringify({
    title: cleanTitle,
    body: cleanBody,
    url: cleanUrl,
    tag: cleanTag,
    icon: "/assets/icon-192.png",
    badge: "/assets/icon-192.png"
  });

  let sent = 0;
  let removed = 0;
  let failed = 0;

  for (const blobItem of blobs) {
    try {
      const res = await get(blobItem.pathname, { access: "private" });
      if (!res || res.statusCode !== 200 || !res.stream) continue;
      const subText = await new Response(res.stream).text();
      const subscription = JSON.parse(subText);
      await webpush.sendNotification(subscription, payload);
      sent++;
    } catch (pushErr) {
      const code = pushErr && pushErr.statusCode;
      if (code === 404 || code === 410) {
        try {
          await del(blobItem.pathname);
          removed++;
        } catch (delErr) {
          console.error("Failed removing dead subscription:", delErr);
        }
      } else {
        failed++;
        console.error("Push send error:", code, pushErr && pushErr.message);
      }
    }
  }

  return {
    ok: true,
    totalSubscribers: blobs.length,
    sent,
    removed,
    failed,
    savedToFeed,
    id: messageId
  };
}
