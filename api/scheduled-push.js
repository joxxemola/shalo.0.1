import { handleSchedule } from "@vercel/schedules";
import { getRedis } from "./_lib/redis.js";
import { sendPushToAll, hasBlobStorage, hasVapidConfig } from "./_lib/push.js";

const SCHEDULED_KEY = "shalo:scheduled";

export const POST = handleSchedule(async (metadata) => {
  const redis = getRedis();
  if (!redis || !hasBlobStorage() || !hasVapidConfig()) {
    console.log("scheduled-push skipped: missing Redis/Blob/VAPID config", metadata.executionId);
    return;
  }

  const now = Date.now();
  const dueRows = await redis.zrange(SCHEDULED_KEY, 0, now, { byScore: true });
  if (!dueRows || dueRows.length === 0) {
    return;
  }

  let sentCount = 0;
  for (const row of dueRows) {
    const raw = typeof row === "string" ? row : JSON.stringify(row);
    // Elimina primero de forma atómica para garantizar idempotencia
    const claimed = await redis.zrem(SCHEDULED_KEY, raw);
    if (!claimed) continue;

    let job;
    try {
      job = typeof row === "string" ? JSON.parse(row) : row;
      await sendPushToAll({
        title: job.title,
        body: job.body,
        url: job.url || "/",
        tag: `sched-${job.id}`,
        saveToFeed: job.saveToFeed !== false
      });
      sentCount++;
    } catch (err) {
      console.error("scheduled-push send error:", job && job.id, err);
    }
  }

  console.log(`scheduled-push run ${metadata.executionId}: dispatched ${sentCount}`);
});
