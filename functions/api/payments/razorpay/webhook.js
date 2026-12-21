import { json, hmacHex, constantTimeEqual, requiredEnv } from "../../_shared.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB || !requiredEnv(env, ["RAZORPAY_WEBHOOK_SECRET"])) {
    return json({ error: "Webhook is not configured." }, 503);
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 262_144) return json({ error: "Webhook payload is too large." }, 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 262_144) return json({ error: "Webhook payload is too large." }, 413);
  const received = request.headers.get("x-razorpay-signature") || "";
  if (!/^[a-f0-9]{64}$/i.test(received)) return json({ error: "Invalid signature." }, 401);
  const expected = await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, raw);
  if (!constantTimeEqual(received.toLowerCase(), expected)) return json({ error: "Invalid signature." }, 401);

  let event;
  try { event = JSON.parse(raw); }
  catch { return json({ error: "Invalid payload." }, 400); }
  const eventId = request.headers.get("x-razorpay-event-id");
  if (!eventId || eventId.length > 256) return json({ error: "Missing event ID." }, 400);
  const eventType = typeof event.event === "string" ? event.event : "unknown";

  // For captured events, verify the matching order and amount before atomically recording the event.
  if (eventType === "payment.captured") {
    const payment = event?.payload?.payment?.entity;
    if (!payment?.order_id || !payment?.id || payment.status !== "captured" || payment.captured !== true) {
      return json({ error: "Invalid captured-payment event." }, 400);
    }
    const order = await env.DB.prepare(
      "SELECT id, amount_minor, currency, payment_status FROM orders WHERE provider_order_id = ?"
    ).bind(payment.order_id).first();
    if (!order || payment.amount !== order.amount_minor || payment.currency !== order.currency) {
      // Non-2xx asks Razorpay to retry rather than silently losing an unmatched captured payment.
      return json({ error: "Captured payment does not match a stored order." }, 500);
    }
    try {
      // A unique processing timestamp lets the second statement run only when this
      // request inserted the event. Duplicate deliveries cannot re-process it.
      const processedAt = new Date().toISOString();
      const results = await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO processed_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
          .bind(eventId, eventType, processedAt),
        env.DB.prepare(`
          UPDATE orders SET payment_status = 'paid', provider_payment_id = ?, paid_at = COALESCE(paid_at, ?)
          WHERE id = ? AND payment_status = 'pending_payment'
            AND EXISTS (
              SELECT 1 FROM processed_webhook_events
              WHERE event_id = ? AND processed_at = ?
            )
        `).bind(payment.id, processedAt, order.id, eventId, processedAt)
      ]);
      return json({ received: true, duplicate: (results?.[0]?.meta?.changes || 0) === 0 });
    } catch {
      return json({ error: "Could not persist webhook event." }, 500);
    }
  }

  // Record other authenticated events once; they do not grant download access.
  try {
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO processed_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?)"
    ).bind(eventId, eventType, new Date().toISOString()).run();
    return json({ received: true, duplicate: (result?.meta?.changes || 0) === 0 });
  } catch {
    return json({ error: "Could not persist webhook event." }, 500);
  }
}
