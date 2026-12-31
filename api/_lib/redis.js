import { Redis } from "@upstash/redis";

let cachedClient = null;

export function hasRedis() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "").trim();
  return Boolean(url && token);
}

export function getRedis() {
  if (!hasRedis()) return null;
  if (!cachedClient) {
    const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL).trim();
    const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN).trim();
    cachedClient = new Redis({ url, token });
  }
  return cachedClient;
}
