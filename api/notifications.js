import { hasBlobStorage, readFeed } from "./_lib/push.js";

export async function GET() {
  const storageConfigured = hasBlobStorage();
  if (!storageConfigured) {
    return Response.json(
      { messages: [], storageConfigured: false },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const messages = (await readFeed()).slice(0, 25);
  return Response.json(
    { messages, storageConfigured: true },
    { headers: { "Cache-Control": "no-store" } }
  );
}
