function hasBlobStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

export async function GET() {
  try {
    const publicKey = (process.env.VAPID_PUBLIC_KEY || "").trim();
    const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
    const configured = Boolean(publicKey && privateKey);
    const storageConfigured = hasBlobStorage();

    return Response.json(
      {
        configured,
        storageConfigured,
        publicKey: configured ? publicKey : null
      },
      {
        headers: { "Cache-Control": "no-store" }
      }
    );
  } catch (err) {
    console.error("push-config error:", err);
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
