import { get } from "@vercel/blob";

const FEED_PATH = "push/messages.json";

function hasBlobStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

export async function GET() {
  if (!hasBlobStorage()) {
    return Response.json({ messages: [], storageConfigured: false }, {
      headers: { "Cache-Control": "no-store" }
    });
  }

  try {
    const result = await get(FEED_PATH, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return Response.json({ messages: [], storageConfigured: true }, {
        headers: { "Cache-Control": "no-store" }
      });
    }

    const raw = await new Response(result.stream).text();
    const parsed = JSON.parse(raw);
    const messages = Array.isArray(parsed) ? parsed.slice(0, 25) : [];

    return Response.json({ messages, storageConfigured: true }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (err) {
    const status = err && (err.status || err.statusCode);
    const name = (err && err.name) || "";
    if (status === 404 || name === "BlobNotFoundError") {
      return Response.json({ messages: [], storageConfigured: true }, {
        headers: { "Cache-Control": "no-store" }
      });
    }
    console.error("notifications GET error:", err);
    return Response.json({ messages: [], storageConfigured: true }, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  }
}
