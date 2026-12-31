import { hasBlobStorage, hasVapidConfig } from "./_lib/push.js";
import { hasRedis } from "./_lib/redis.js";
import { hasEmailConfig } from "./_lib/email.js";
import { hasGmailConfig, getAuthGateEnabled } from "./_lib/auth.js";

export async function GET() {
  try {
    const publicKey = (process.env.VAPID_PUBLIC_KEY || "").trim();
    const configured = hasVapidConfig();
    const storageConfigured = hasBlobStorage();
    const redisConfigured = hasRedis();
    const emailConfigured = hasEmailConfig();
    const gmailConfigured = hasGmailConfig();
    const authGateEnabled = await getAuthGateEnabled();

    return Response.json(
      {
        configured,
        storageConfigured,
        redisConfigured,
        emailConfigured,
        gmailConfigured,
        authGateEnabled,
        schedulesConfigured: redisConfigured && configured && storageConfigured,
        publicKey: configured ? publicKey : null
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("push-config error:", err);
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
