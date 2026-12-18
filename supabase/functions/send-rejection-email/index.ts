// send-rejection-email — emails a customer when the venue owner declines their request.
//
// Requires a signed-in venue owner. The anon key is also a valid JWT, so the
// function asks Supabase Auth who the token belongs to instead of relying on
// the platform's verify_jwt. The recipient must be one of that venue's own
// customers, the venue name and reply-to address come from the database, and
// each venue has a daily cap. The Brevo API key stays a server secret.
//
// Deploy: npx supabase functions deploy send-rejection-email
import {
  buildHtml, clean, cors, EMAIL_RE, isVenueCustomer, json, sendBrevo, serviceClient,
  underDailyCap, venueFromRequest, venueProfile,
} from "../_shared/common.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let o: Record<string, unknown>;
  try { o = await req.json(); } catch { return json({ error: "bad_json" }, 400); }

  const to = clean(o.to, 80);
  if (!EMAIL_RE.test(to)) return json({ error: "invalid_recipient" }, 400);

  const sb = serviceClient();
  if (!sb) return json({ error: "server_not_configured" }, 500);

  const venue = await venueFromRequest(sb, req);
  if (!venue) return json({ error: "unauthorized" }, 401);
  if (!(await isVenueCustomer(sb, venue.id, venue.email, to))) return json({ error: "unknown_recipient" }, 403);
  if (!(await underDailyCap(sb, venue.id, "rejected"))) return json({ error: "daily_cap" }, 429);

  const v = await venueProfile(sb, venue.id);
  const venueName = v.exists ? v.name : (clean(venue.venueName, 60) || "Courtside");
  const ref = clean(o.ref, 24);
  const html = buildHtml({
    venueName,
    heading: "Booking unavailable",
    color: "#ef4444",
    intro: `Hi ${clean(o.customerName, 60) || "there"}, unfortunately the venue could not accommodate your request for the slot below. Please contact them to arrange another time.`,
    rows: [
      ["Court", clean(o.court, 40)],
      ["Date", clean(o.date, 40)],
      ["Time", [clean(o.start, 10), clean(o.end, 10)].filter(Boolean).join(" – ")],
      ["Reference", ref ? (ref.startsWith("#") ? ref : "#" + ref) : ""],
    ],
    footer: "Questions? Reply to this email or message the venue directly.",
    venuePhone: v.phone,
    venueAddress: v.address,
  });

  const sent = await sendBrevo({
    to,
    toName: clean(o.customerName, 60),
    fromName: venueName,
    replyTo: venue.email,
    subject: `Booking unavailable — ${venueName}`,
    html,
  });
  if (!sent.ok) return json({ error: "send_failed", status: sent.status }, 502);
  await sb.from("email_log").insert({ sender_id: venue.id, venue_id: venue.id, kind: "rejected", recipient: to });
  return json({ sent: true });
});
