import crypto from "node:crypto";
import webpush from "web-push";
import { get, list, put, del } from "@vercel/blob";

const FEED_PATH = "push/messages.json";
const SUBS_PREFIX = "push/subs/";

function hasBlobStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function readFeed() {
  try {
    const result = await get(FEED_PATH, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) return [];
    const text = await new Response(result.stream).text();
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export async function GET(request) {
  const adminSecret = (process.env.ADMIN_SECRET || "").trim();
  if (!adminSecret || !hasBlobStorage()) {
    return Response.json(
      {
        error: "not_configured",
        missing: {
          ADMIN_SECRET: !adminSecret,
          VAPID_PUBLIC_KEY: !(process.env.VAPID_PUBLIC_KEY || "").trim(),
          VAPID_PRIVATE_KEY: !(process.env.VAPID_PRIVATE_KEY || "").trim(),
          VERCEL_BLOB: !hasBlobStorage()
        }
      },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!safeEqual(token, adminSecret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const { blobs } = await list({ prefix: SUBS_PREFIX });
    return Response.json(
      { ok: true, totalSubscribers: blobs.length },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("send-push GET error:", err);
    return Response.json({ error: "list_failed" }, { status: 500 });
  }
}

export async function POST(request) {
  const adminSecret = (process.env.ADMIN_SECRET || "").trim();
  const publicKey = (process.env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "mailto:shalo@rincondeshalo.vercel.app").trim();

  if (!adminSecret || !publicKey || !privateKey || !hasBlobStorage()) {
    return Response.json(
      {
        error: "not_configured",
        missing: {
          ADMIN_SECRET: !adminSecret,
          VAPID_PUBLIC_KEY: !publicKey,
          VAPID_PRIVATE_KEY: !privateKey,
          VERCEL_BLOB: !hasBlobStorage()
        }
      },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!safeEqual(token, adminSecret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const data = await request.json();
    const title = String(data.title || "").trim().slice(0, 80);
    const body = String(data.body || "").trim().slice(0, 240);
    const rawUrl = String(data.url || "/").trim();
    const url = rawUrl.startsWith("/") ? rawUrl : "/";
    const tag = String(data.tag || `shalo-${Date.now()}`).slice(0, 48);
    const saveToFeed = data.saveToFeed !== false;

    if (!title || !body) {
      return Response.json({ error: "title_and_body_required" }, { status: 400 });
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    let savedToFeed = false;
    const messageId = `msg-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    if (saveToFeed) {
      const feed = await readFeed();
      feed.unshift({
        id: messageId,
        title,
        body,
        url,
        icon: "💌",
        cta: url === "/" ? "Abrir inicio →" : "Ver sorpresa →",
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
      title,
      body,
      url,
      tag,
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

    return Response.json({
      ok: true,
      totalSubscribers: blobs.length,
      sent,
      removed,
      failed,
      savedToFeed,
      id: messageId
    });
  } catch (err) {
    console.error("send-push error:", err);
    return Response.json({ error: "send_failed" }, { status: 500 });
  }
}
