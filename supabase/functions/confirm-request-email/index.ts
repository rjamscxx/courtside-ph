// confirm-request-email — emails the customer a "request received" note right
// after they submit a booking from the venue's public page (/book?v=venueId).
//
// Called anonymously, so it trusts nothing from the caller except two ids.
// Recipient, venue name and booking details are read from the database, each
// request is emailed at most once and only in its first 15 minutes, and each
// venue has a daily cap. That stops anyone from using it to send mail to
// arbitrary addresses.
//
// Deploy: npx supabase functions deploy confirm-request-email --no-verify-jwt
import { buildHtml, clean, cors, ID_RE, json, sendBrevo, serviceClient, underDailyCap, UUID_RE, venueProfile } from "../_shared/common.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const venueId = String(body.venue_id || "").trim();
  const bookingId = String(body.booking_id || "").trim();
  if (!UUID_RE.test(venueId) || !ID_RE.test(bookingId)) return json({ error: "bad_request" }, 400);

  const sb = serviceClient();
  if (!sb) return json({ error: "server_not_configured" }, 500);

  // Claim the email atomically: only the first call within 15 minutes wins.
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: claimed } = await sb
    .from("public_pending_bookings")
    .update({ confirm_emailed_at: new Date().toISOString() })
    .eq("id", bookingId)
    .eq("venue_id", venueId)
    .is("confirm_emailed_at", null)
    .not("customer_email", "is", null)
    .gte("created_at", since)
    .select("id, court, date, start_time, end_time, customer_name, customer_email, group_id")
    .maybeSingle();
  if (!claimed) return json({ skipped: true });

  if (!(await underDailyCap(sb, venueId, "request_received"))) return json({ skipped: "daily_cap" });

  // Show the whole request: all ranges that share its group.
  let start = claimed.start_time as string, end = claimed.end_time as string;
  if (claimed.group_id) {
    const { data: group } = await sb
      .from("public_pending_bookings")
      .select("start_time, end_time")
      .eq("venue_id", venueId)
      .eq("group_id", claimed.group_id);
    for (const g of group ?? []) {
      if (g.start_time < start) start = g.start_time;
      if (g.end_time > end) end = g.end_time;
    }
  }

  const v = await venueProfile(sb, venueId);
  const ref = String(claimed.group_id || claimed.id).slice(-8).toUpperCase();
  const html = buildHtml({
    venueName: v.name,
    heading: "Request received",
    color: "#f97316",
    intro: `Hi ${clean(claimed.customer_name, 60) || "there"}, we got your booking request. The venue will review it and confirm shortly.`,
    rows: [
      ["Court", v.courtName(claimed.court)],
      ["Date", clean(claimed.date, 10)],
      ["Time", `${clean(start, 5)} – ${clean(end, 5)}`],
      ["Reference", "#" + ref],
    ],
    footer: "Keep your reference number handy. Questions? Message the venue directly.",
    venuePhone: v.phone,
    venueAddress: v.address,
  });

  const sent = await sendBrevo({
    to: claimed.customer_email as string,
    toName: claimed.customer_name as string,
    fromName: v.name,
    subject: `Request received — ${v.name}`,
    html,
  });
  if (!sent.ok) return json({ error: "send_failed", status: sent.status }, 502);
  await sb.from("email_log").insert({ venue_id: venueId, kind: "request_received", recipient: claimed.customer_email });
  return json({ sent: true });
});
