import crypto from "node:crypto";
import { put, del } from "@vercel/blob";

function hasBlobStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function hashEndpoint(endpoint) {
  return crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 32);
}

function isValidSubscription(sub) {
  if (!sub || typeof sub !== "object") return false;
  if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://")) return false;
  if (sub.endpoint.length > 2048) return false;
  if (!sub.keys || typeof sub.keys !== "object") return false;
  if (typeof sub.keys.p256dh !== "string" || sub.keys.p256dh.length < 20) return false;
  if (typeof sub.keys.auth !== "string" || sub.keys.auth.length < 10) return false;
  return true;
}

export async function POST(request) {
  if (!hasBlobStorage()) {
    return Response.json(
      { error: "storage_not_configured", message: "Falta conectar Vercel Blob en el proyecto." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const subscription = body && body.subscription;

    if (!isValidSubscription(subscription)) {
      return Response.json({ error: "invalid_subscription" }, { status: 400 });
    }

    const record = {
      endpoint: subscription.endpoint,
      expirationTime: subscription.expirationTime ?? null,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth
      },
      userAgent: String(request.headers.get("user-agent") || "").slice(0, 180),
      createdAt: new Date().toISOString()
    };

    const key = `push/subs/${hashEndpoint(subscription.endpoint)}.json`;
    await put(key, JSON.stringify(record), {
      access: "private",
      contentType: "application/json",
      allowOverwrite: true,
      addRandomSuffix: false
    });

    return Response.json({ ok: true });
  } catch (err) {
    console.error("subscribe error:", err);
    return Response.json({ error: "subscribe_failed" }, { status: 500 });
  }
}

export async function DELETE(request) {
  if (!hasBlobStorage()) {
    return Response.json({ error: "storage_not_configured" }, { status: 503 });
  }

  try {
    const body = await request.json();
    const endpoint = body && body.endpoint;
    if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
      return Response.json({ error: "invalid_endpoint" }, { status: 400 });
    }

    const key = `push/subs/${hashEndpoint(endpoint)}.json`;
    await del(key);
    return Response.json({ ok: true });
  } catch (err) {
    console.error("unsubscribe error:", err);
    return Response.json({ error: "unsubscribe_failed" }, { status: 500 });
  }
}
