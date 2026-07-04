// send-booking-email — emails a customer their booking confirmation when the
// venue owner approves a pending request. Uses Brevo's transactional REST API
// over HTTPS (the edge runtime supports fetch; raw SMTP/TCP is not reliable).
// The Brevo API key lives ONLY here as a server secret, never in the public
// app. Requires a valid signed-in venue-owner JWT (platform verify_jwt).
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function buildHtml(o: Record<string, string>) {
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 0;color:#8a8074;font-size:13px">${esc(k)}</td>` +
    `<td style="padding:6px 0;color:#f5f1ea;font-size:13px;font-weight:600;text-align:right">${esc(v)}</td></tr>`;
  return [
    '<div style="background:#0a0908;padding:40px 20px;font-family:-apple-system,Segoe UI,sans-serif">',
    '<div style="max-width:460px;margin:0 auto;background:#17140f;border:1px solid #2a2419;border-radius:16px;padding:34px 30px">',
    `<div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#8a8074;margin-bottom:6px">${esc(o.venueName || "Courtside")}</div>`,
    '<h1 style="font-size:22px;color:#10b981;margin:0 0 6px">Booking confirmed &#10003;</h1>',
    `<p style="font-size:14px;color:#c8bfb1;line-height:1.6;margin:0 0 22px">Hi ${esc(o.customerName || "there")}, your court reservation is confirmed. See you on the floor!</p>`,
    '<table style="width:100%;border-collapse:collapse;border-top:1px solid #2a2419;border-bottom:1px solid #2a2419;margin-bottom:22px">',
    row("Court", o.court || "—"),
    row("Date", o.date || "—"),
    row("Time", (o.start || "") + (o.end ? " – " + o.end : "")),
    o.ref ? row("Reference", o.ref) : "",
    "</table>",
    '<p style="font-size:12px;color:#8a8074;line-height:1.6;margin:0">Need to reschedule or cancel? Just reply to this email or message the venue directly. Please keep this confirmation for your records.</p>',
    "</div>",
    `<p style="text-align:center;font-size:11px;color:#8a8074;margin-top:18px">${esc(o.venueName || "")} &middot; powered by Courtside</p>`,
    "</div>",
  ].join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let o: Record<string, string>;
  try { o = await req.json(); } catch { return json({ error: "bad_json" }, 400); }

  const to = (o.to || "").trim();
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json({ error: "invalid_recipient" }, 400);

  const apiKey = Deno.env.get("BREVO_API_KEY");
  const sender = Deno.env.get("BREVO_SENDER") || "rjamscxx@gmail.com";
  if (!apiKey) return json({ error: "brevo_not_configured" }, 500);

  const replyTo = o.replyTo && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.replyTo) ? o.replyTo : sender;
  try {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: (o.venueName || "Courtside"), email: sender },
        to: [{ email: to, name: o.customerName || undefined }],
        replyTo: { email: replyTo },
        subject: `Booking confirmed — ${o.venueName || "Courtside"}`,
        htmlContent: buildHtml(o),
      }),
    });
    const body = await r.text();
    if (r.status >= 200 && r.status < 300) return json({ sent: true });
    return json({ error: "brevo_rejected", status: r.status, detail: body.slice(0, 200) }, 502);
  } catch (e) {
    return json({ error: "send_failed", detail: String(e).slice(0, 200) }, 500);
  }
});
