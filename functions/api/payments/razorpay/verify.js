import { json, hmacHex, constantTimeEqual, requiredEnv, readJson, basicAuth } from "../../_shared.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB || !requiredEnv(env, ["RAZORPAY_KEY_SECRET", "RAZORPAY_KEY_ID"])) {
    return json({ error: "Payment verification is not configured." }, 503);
  }
  const parsed = await readJson(request, 8_192);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.data;
  const orderId = typeof body?.razorpay_order_id === "string" ? body.razorpay_order_id : "";
  const paymentId = typeof body?.razorpay_payment_id === "string" ? body.razorpay_payment_id : "";
  const signature = typeof body?.razorpay_signature === "string" ? body.razorpay_signature : "";
  if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !/^pay_[A-Za-z0-9]+$/.test(paymentId) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return json({ error: "Missing or invalid payment fields." }, 400);
  }

  const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`);
  if (!constantTimeEqual(signature.toLowerCase(), expected)) return json({ error: "Invalid payment signature." }, 401);

  const stored = await env.DB.prepare(
    "SELECT id, amount_minor, currency, payment_status FROM orders WHERE provider_order_id = ?"
  ).bind(orderId).first();
  if (!stored) return json({ error: "Order not found." }, 404);
  if (stored.payment_status === "paid" || stored.payment_status === "fulfilled") {
    return json({ verified: true, paymentStatus: stored.payment_status });
  }

  let response;
  try {
    response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { authorization: basicAuth(env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET) }
    });
  } catch {
    return json({ error: "Could not contact payment provider. Please retry verification." }, 502);
  }
  if (!response.ok) return json({ error: "Could not verify payment with provider." }, 502);
  let payment;
  try { payment = await response.json(); }
  catch { return json({ error: "Payment provider returned an invalid response." }, 502); }

  if (payment.order_id !== orderId || payment.amount !== stored.amount_minor ||
      payment.currency !== stored.currency || payment.id !== paymentId) {
    return json({ error: "Payment does not match this order." }, 409);
  }
  if (payment.status !== "captured" || payment.captured !== true) {
    return json({ verified: false, paymentStatus: payment.status === "authorized" ? "processing" : payment.status || "unknown" }, 202);
  }

  try {
    await env.DB.prepare(`
      UPDATE orders SET payment_status = 'paid', provider_payment_id = ?, paid_at = ?
      WHERE id = ? AND payment_status = 'pending_payment'
    `).bind(paymentId, new Date().toISOString(), stored.id).run();
  } catch {
    return json({ error: "Payment was confirmed, but order status could not be saved. Please contact support." }, 503);
  }
  const updated = await env.DB.prepare("SELECT payment_status FROM orders WHERE id = ?").bind(stored.id).first();
  if (!updated || !["paid", "fulfilled"].includes(updated.payment_status)) {
    return json({ error: "Payment status needs support review." }, 503);
  }
  return json({ verified: true, paymentStatus: updated.payment_status });
}
