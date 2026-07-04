// send-booking-push — sends a Web Push notification to a venue owner
// when a customer submits a remote booking request.
//
// Called anonymously by the public booking page after insert into
// public_pending_bookings. Verifies the booking exists first to
// prevent abuse. No JWT required (verify_jwt = false).
//
// Secrets: VAPID_PRIVATE_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Set via: npx supabase secrets set VAPID_PRIVATE_KEY=...

import webpush from "npm:web-push@3";
import { createClient } from "npm:@supabase/supabase-js@2";

const VAPID_PUBLIC_KEY =
  "BCdkgH9qPy7C0EXXupG1DX21j99FrE44nLhAtKd0jGwoL7Ab6Xb_LK3M-Mv4MkLAzrCG0aGXQ8yILXlM4y3dGmk";
const VAPID_SUBJECT = "mailto:rjamscxx@gmail.com";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }

  const venueId = (body.venue_id || "").trim();
  const bookingId = (body.booking_id || "").trim();
  if (!venueId || !bookingId) return json({ error: "venue_id and booking_id required" }, 400);

  const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY");
  const SB_URL = Deno.env.get("SUPABASE_URL");
  const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!VAPID_PRIVATE || !SB_URL || !SB_SERVICE) {
    return json({ error: "server_not_configured" }, 500);
  }

  const sb = createClient(SB_URL, SB_SERVICE);

  // Verify the booking actually exists to prevent push spam
  const { data: bk } = await sb
    .from("public_pending_bookings")
    .select("id")
    .eq("venue_id", venueId)
    .eq("id", bookingId)
    .single();

  if (!bk) return json({ skipped: "booking_not_found" }, 200);

  // Look up push subscriptions for this venue
  const { data: subs } = await sb
    .from("push_subscriptions")
    .select("endpoint, subscription")
    .eq("user_id", venueId);

  if (!subs || subs.length === 0) return json({ sent: 0 });

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE);

  const payload = JSON.stringify({
    title: body.title || "New booking request",
    body: body.body || "A customer submitted a booking request.",
    tag: bookingId,
  });

  let sent = 0;
  const deadEndpoints: string[] = [];

  await Promise.all(
    subs.map(async (row) => {
      try {
        await webpush.sendNotification(row.subscription as webpush.PushSubscription, payload);
        sent++;
      } catch (err: unknown) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 410 || status === 404) {
          deadEndpoints.push(row.endpoint);
        }
      }
    })
  );

  // Clean up expired subscriptions
  if (deadEndpoints.length > 0) {
    await sb
      .from("push_subscriptions")
      .delete()
      .in("endpoint", deadEndpoints);
  }

  return json({ sent, expired: deadEndpoints.length });
});
