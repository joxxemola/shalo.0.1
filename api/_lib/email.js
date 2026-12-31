function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function hasEmailConfig() {
  return Boolean(
    (process.env.RESEND_API_KEY || "").trim() &&
    (process.env.NOTIFY_EMAIL || "").trim()
  );
}

export async function sendMilestoneEmail({ subject, heading, body, ctaUrl, ctaLabel }) {
  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  const to = (process.env.NOTIFY_EMAIL || "").trim();
  const from = (process.env.RESEND_FROM || "Shalo <onboarding@resend.dev>").trim();

  if (!apiKey || !to) return { sent: false, reason: "not_configured" };

  const safeHref = ctaUrl && ctaUrl.startsWith("/")
    ? `https://rincondeshalo.vercel.app${ctaUrl}`
    : "https://rincondeshalo.vercel.app/enviar.html";

  const html = `
    <div style="background:#11050b;padding:28px 16px;font-family:Georgia,serif;color:#f8eee6;">
      <div style="max-width:520px;margin:0 auto;background:#220c15;border:1px solid rgba(232,201,142,0.35);border-radius:20px;padding:26px 24px;">
        <div style="font-family:sans-serif;font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#e8c98e;margin-bottom:8px;">
          Rincón de Shalo
        </div>
        <h2 style="margin:0 0 12px;font-size:22px;font-weight:500;color:#fffaf6;">
          ${escapeHtml(heading)}
        </h2>
        <p style="margin:0 0 18px;font-size:16px;line-height:1.5;color:#f3cdd6;">
          ${escapeHtml(body)}
        </p>
        <a href="${escapeHtml(safeHref)}" style="display:inline-block;padding:10px 18px;border-radius:999px;background:#e8c98e;color:#1a0810;text-decoration:none;font-family:sans-serif;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;font-weight:600;">
          ${escapeHtml(ctaLabel || "Abrir panel")}
        </a>
      </div>
    </div>
  `;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: String(subject || "Aviso de Shalo").slice(0, 120),
        html
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("Resend email failed:", res.status, errText.slice(0, 240));
      return { sent: false, status: res.status };
    }
    return { sent: true };
  } catch (err) {
    console.error("Resend fetch error:", err);
    return { sent: false, error: "fetch_failed" };
  }
}
