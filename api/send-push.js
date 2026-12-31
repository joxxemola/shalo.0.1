import crypto from "node:crypto";
import {
  hasBlobStorage,
  hasVapidConfig,
  requireAdmin,
  listSubscriberCount,
  sendPushToAll
} from "./_lib/push.js";
import { getRedis, hasRedis } from "./_lib/redis.js";

const SCHEDULED_KEY = "shalo:scheduled";

async function listScheduledItems() {
  const redis = getRedis();
  if (!redis) return [];
  try {
    const rows = await redis.zrange(SCHEDULED_KEY, 0, -1);
    return rows
      .map(r => (typeof r === "string" ? JSON.parse(r) : r))
      .filter(Boolean)
      .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
  } catch (err) {
    console.error("listScheduledItems error:", err);
    return [];
  }
}

export async function GET(request) {
  const auth = requireAdmin(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status });
  }

  if (!hasBlobStorage()) {
    return Response.json({ error: "storage_not_configured" }, { status: 503 });
  }

  try {
    const totalSubscribers = await listSubscriberCount();
    const scheduled = await listScheduledItems();
    return Response.json(
      {
        ok: true,
        totalSubscribers,
        scheduled,
        redisConfigured: hasRedis()
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("send-push GET error:", err);
    return Response.json({ error: "list_failed" }, { status: 500 });
  }
}

export async function POST(request) {
  const auth = requireAdmin(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status });
  }

  if (!hasVapidConfig() || !hasBlobStorage()) {
    return Response.json(
      {
        error: "not_configured",
        missing: {
          VAPID_PUBLIC_KEY: !(process.env.VAPID_PUBLIC_KEY || "").trim(),
          VAPID_PRIVATE_KEY: !(process.env.VAPID_PRIVATE_KEY || "").trim(),
          VERCEL_BLOB: !hasBlobStorage()
        }
      },
      { status: 503 }
    );
  }

  try {
    const data = await request.json();
    const title = String(data.title || "").trim().slice(0, 80);
    const body = String(data.body || "").trim().slice(0, 240);
    const rawUrl = String(data.url || "/").trim();
    const url = rawUrl.startsWith("/") ? rawUrl : "/";
    const tag = String(data.tag || "").trim().slice(0, 48) || undefined;
    const saveToFeed = data.saveToFeed !== false;
    const scheduledAtRaw = data.scheduledAt ? String(data.scheduledAt).trim() : "";

    if (!title || !body) {
      return Response.json({ error: "title_and_body_required" }, { status: 400 });
    }

    // Si trae fecha futura, la guardamos en la cola Redis para Vercel Schedules
    if (scheduledAtRaw) {
      const redis = getRedis();
      if (!redis) {
        return Response.json({ error: "redis_not_configured" }, { status: 503 });
      }
      const whenMs = new Date(scheduledAtRaw).getTime();
      if (Number.isNaN(whenMs) || whenMs < Date.now() + 60000) {
        return Response.json({ error: "invalid_future_date" }, { status: 400 });
      }

      const id = `sched-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const job = {
        id,
        title,
        body,
        url,
        saveToFeed,
        scheduledAt: new Date(whenMs).toISOString(),
        createdAt: new Date().toISOString()
      };
      await redis.zadd(SCHEDULED_KEY, { score: whenMs, member: JSON.stringify(job) });
      return Response.json({ ok: true, scheduled: true, job });
    }

    const result = await sendPushToAll({ title, body, url, tag, saveToFeed });
    return Response.json(result);
  } catch (err) {
    console.error("send-push POST error:", err);
    return Response.json({ error: "send_failed" }, { status: 500 });
  }
}

export async function DELETE(request) {
  const auth = requireAdmin(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status });
  }
  const redis = getRedis();
  if (!redis) {
    return Response.json({ error: "redis_not_configured" }, { status: 503 });
  }

  try {
    const data = await request.json();
    const id = String(data.id || "").trim();
    if (!id) return Response.json({ error: "missing_id" }, { status: 400 });

    const rows = await redis.zrange(SCHEDULED_KEY, 0, -1);
    let removed = 0;
    for (const r of rows) {
      const str = typeof r === "string" ? r : JSON.stringify(r);
      const parsed = typeof r === "string" ? JSON.parse(r) : r;
      if (parsed && parsed.id === id) {
        await redis.zrem(SCHEDULED_KEY, str);
        removed++;
      }
    }
    return Response.json({ ok: true, removed });
  } catch (err) {
    console.error("send-push DELETE error:", err);
    return Response.json({ error: "delete_failed" }, { status: 500 });
  }
}
