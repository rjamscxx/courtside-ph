// send-booking-push — sends a Web Push notification to a venue owner when a
// customer submits a booking request from the public page.
//
// Called anonymously, so it trusts only the two ids. The notification text is
// built from the stored request (never from the caller), and each request can
// trigger at most one push, within 15 minutes of being submitted.
//
// Secrets: VAPID_PRIVATE_KEY (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are built in)
// Deploy: npx supabase functions deploy send-booking-push --no-verify-jwt
import webpush from "npm:web-push@3";
import { clean, cors, ID_RE, json, serviceClient, UUID_RE, venueProfile } from "../_shared/common.ts";

const VAPID_PUBLIC_KEY =
  "BCdkgH9qPy7C0EXXupG1DX21j99FrE44nLhAtKd0jGwoL7Ab6Xb_LK3M-Mv4MkLAzrCG0aGXQ8yILXlM4y3dGmk";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:rjamscxx@gmail.com";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const venueId = String(body.venue_id || "").trim();
  const bookingId = String(body.booking_id || "").trim();
  if (!UUID_RE.test(venueId) || !ID_RE.test(bookingId)) return json({ error: "bad_request" }, 400);

  const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY");
  const sb = serviceClient();
  if (!VAPID_PRIVATE || !sb) return json({ error: "server_not_configured" }, 500);

  // Claim the push atomically: one push per request, only while it's fresh.
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: bk } = await sb
    .from("public_pending_bookings")
    .update({ push_sent_at: new Date().toISOString() })
    .eq("id", bookingId)
    .eq("venue_id", venueId)
    .is("push_sent_at", null)
    .gte("created_at", since)
    .select("id, court, date, start_time, customer_name")
    .maybeSingle();
  if (!bk) return json({ skipped: true });

  const { data: subs } = await sb
    .from("push_subscriptions")
    .select("endpoint, subscription")
    .eq("user_id", venueId);
  if (!subs || subs.length === 0) return json({ sent: 0 });

  const v = await venueProfile(sb, venueId);
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE);
  const payload = JSON.stringify({
    title: "New booking request",
    body: [clean(bk.customer_name, 40), v.courtName(bk.court), `${clean(bk.date, 10)} ${clean(bk.start_time, 5)}`]
      .filter(Boolean).join(" · "),
    tag: bookingId,
  });

  let sent = 0;
  const dead: string[] = [];
  await Promise.all(subs.map(async (row) => {
    try {
      await webpush.sendNotification(row.subscription as webpush.PushSubscription, payload);
      sent++;
    } catch (err: unknown) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 410 || status === 404) dead.push(row.endpoint);
    }
  }));
  if (dead.length) await sb.from("push_subscriptions").delete().in("endpoint", dead);
  return json({ sent, expired: dead.length });
});
