// Shared helpers for the Courtside edge functions.
// Everything a customer or venue sees in an email is escaped and length-capped,
// and every send goes through checks so these functions can't be used as an
// open mail relay.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Max emails one venue can trigger per rolling 24 hours, per kind.
export const DAILY_CAP = 300;

/** Plain, single-line, length-capped text (also strips header-breaking characters). */
export const clean = (s: unknown, max = 80) =>
  String(s ?? "").replace(/[\r\n\t\u0000-\u001f]+/g, " ").trim().slice(0, max);

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
  );

export function serviceClient(): SupabaseClient | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Venue display name + contact details, read from the venue's own public config. */
export async function venueProfile(sb: SupabaseClient, venueId: string) {
  const { data } = await sb
    .from("venue_public_config")
    .select("courts, config")
    .eq("user_id", venueId)
    .maybeSingle();
  const cfg = (data?.config ?? {}) as Record<string, unknown>;
  const courts = (Array.isArray(data?.courts) ? data!.courts : []) as Array<Record<string, unknown>>;
  return {
    exists: !!data,
    name: clean(cfg.venueName || cfg.brandName || "Courtside", 60),
    phone: clean(cfg.contactPhone, 24),
    address: clean(cfg.address, 120),
    courtName: (id: string) => clean(courts.find((c) => c.id === id)?.name || id, 40),
  };
}

export type EmailBody = {
  venueName: string;
  heading: string;
  color: string;
  intro: string;
  rows: Array<[string, string]>;
  footer: string;
  venuePhone?: string;
  venueAddress?: string;
};

export function buildHtml(o: EmailBody) {
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 0;color:#8a8074;font-size:13px">${esc(k)}</td>` +
    `<td style="padding:6px 0;color:#f5f1ea;font-size:13px;font-weight:600;text-align:right">${esc(v)}</td></tr>`;
  const contact = [o.venueAddress, o.venuePhone].filter(Boolean).map((x) => esc(x)).join(" &middot; ");
  return [
    '<div style="background:#0a0908;padding:40px 20px;font-family:-apple-system,Segoe UI,sans-serif">',
    '<div style="max-width:460px;margin:0 auto;background:#17140f;border:1px solid #2a2419;border-radius:16px;padding:34px 30px">',
    `<div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#8a8074;margin-bottom:6px">${esc(o.venueName)}</div>`,
    `<h1 style="font-size:22px;color:${o.color};margin:0 0 6px">${esc(o.heading)}</h1>`,
    `<p style="font-size:14px;color:#c8bfb1;line-height:1.6;margin:0 0 22px">${esc(o.intro)}</p>`,
    '<table style="width:100%;border-collapse:collapse;border-top:1px solid #2a2419;border-bottom:1px solid #2a2419;margin-bottom:22px">',
    o.rows.filter(([, v]) => v).map(([k, v]) => row(k, v)).join(""),
    "</table>",
    `<p style="font-size:12px;color:#8a8074;line-height:1.6;margin:0">${esc(o.footer)}</p>`,
    contact ? `<p style="font-size:12px;color:#c8bfb1;line-height:1.6;margin:12px 0 0">${contact}</p>` : "",
    "</div>",
    `<p style="text-align:center;font-size:11px;color:#8a8074;margin-top:18px">${esc(o.venueName)} &middot; powered by Courtside</p>`,
    "</div>",
  ].join("");
}

/** Count sends for this venue + kind in the last 24h. */
export async function underDailyCap(sb: SupabaseClient, venueId: string, kind: string) {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await sb
    .from("email_log")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .eq("kind", kind)
    .gte("created_at", since);
  return (count ?? 0) < DAILY_CAP;
}

export async function sendBrevo(opts: {
  to: string;
  toName?: string;
  fromName: string;
  replyTo?: string;
  subject: string;
  html: string;
}): Promise<{ ok: true } | { ok: false; status: number; detail: string }> {
  const apiKey = Deno.env.get("BREVO_API_KEY");
  const sender = Deno.env.get("BREVO_SENDER") || "rjamscxx@gmail.com";
  if (!apiKey) return { ok: false, status: 500, detail: "brevo_not_configured" };
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": apiKey, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: clean(opts.fromName, 60) || "Courtside", email: sender },
      to: [{ email: opts.to, name: clean(opts.toName, 60) || undefined }],
      replyTo: { email: opts.replyTo && EMAIL_RE.test(opts.replyTo) ? opts.replyTo : sender },
      subject: clean(opts.subject, 120),
      htmlContent: opts.html,
    }),
  });
  if (r.status >= 200 && r.status < 300) return { ok: true };
  return { ok: false, status: r.status, detail: (await r.text()).slice(0, 200) };
}

/**
 * Resolve the signed-in venue from the Authorization header. The public anon key is
 * also a valid JWT, so the platform's verify_jwt alone does NOT prove a user is
 * signed in: we ask Supabase Auth who the token belongs to.
 */
export async function venueFromRequest(sb: SupabaseClient, req: Request) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: acct } = await sb
    .from("venue_accounts")
    .select("user_id, email, venue_name")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (!acct) return null;
  return { id: acct.user_id as string, email: (acct.email as string) || "", venueName: (acct.venue_name as string) || "" };
}

/** Is this address one of the venue's own customers (or the venue itself)? */
export async function isVenueCustomer(sb: SupabaseClient, venueId: string, venueEmail: string, to: string) {
  const addr = to.toLowerCase();
  const pat = addr.replace(/[\\%_]/g, (c) => "\\" + c); // exact match under ILIKE
  if (venueEmail && venueEmail.toLowerCase() === addr) return true;
  const { count: a } = await sb
    .from("public_pending_bookings")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .ilike("customer_email", pat);
  if ((a ?? 0) > 0) return true;
  const { count: b } = await sb
    .from("bookings")
    .select("booking_id", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .ilike("customer_email", pat);
  if ((b ?? 0) > 0) return true;
  // Bookings made on the venue's own device may not be projected yet: check the synced blob.
  const { data } = await sb.from("venue_state").select("state").eq("user_id", venueId).maybeSingle();
  const st = (data?.state ?? {}) as Record<string, unknown>;
  const lists = [st.pendingBookings, st.bookings].filter(Array.isArray) as Array<Array<Record<string, unknown>>>;
  return lists.some((l) => l.some((x) => String(x?.customerEmail || "").toLowerCase() === addr));
}
