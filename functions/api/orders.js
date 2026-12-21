import { json, validateOrder, requiredEnv, readJson, basicAuth } from "./_shared.js";

export async function onRequestPost({ request, env }) {
  if (!requiredEnv(env, ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "HOMOFY_PRICE_INR_PAISE"]) || !env.DB) {
    return json({ error: "Checkout is not configured yet." }, 503);
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return json({ error: "Content-Type must be application/json." }, 415);
  }
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const order = validateOrder(parsed.data);
  if (!order) return json({ error: "Please check the card and personalization details." }, 400);

  const amount = Number(env.HOMOFY_PRICE_INR_PAISE);
  if (!Number.isSafeInteger(amount) || amount < 100) {
    return json({ error: "Server price configuration is invalid." }, 503);
  }

  const id = crypto.randomUUID();
  const receipt = `hfy_${id.replaceAll("-", "").slice(0, 24)}`;
  const createdAt = new Date().toISOString();
  let providerResponse;
  try {
    providerResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        authorization: basicAuth(env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET),
        "content-type": "application/json"
      },
      body: JSON.stringify({
        amount, currency: "INR", receipt,
        notes: { homofy_order_id: id, design_id: order.designId }
      })
    });
  } catch {
    return json({ error: "Payment provider is temporarily unavailable." }, 502);
  }
  if (!providerResponse.ok) return json({ error: "Payment provider could not create the order." }, 502);

  let providerOrder;
  try { providerOrder = await providerResponse.json(); }
  catch { return json({ error: "Payment provider returned an invalid response." }, 502); }
  if (!providerOrder?.id || providerOrder.amount !== amount || providerOrder.currency !== "INR") {
    return json({ error: "Payment provider returned an unexpected order." }, 502);
  }

  try {
    await env.DB.prepare(`
      INSERT INTO orders
      (id, customer_email, design_id, recipient, sender, message, currency,
       amount_minor, provider, provider_order_id, payment_status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'INR', ?, 'razorpay', ?, 'pending_payment', ?)
    `).bind(
      id, order.email, order.designId, order.recipient, order.sender,
      order.message, amount, providerOrder.id, createdAt
    ).run();
  } catch {
    // The Razorpay order is intentionally not exposed to the browser unless it is persisted.
    return json({ error: "Could not save the order. Please retry; no payment was started." }, 503);
  }

  return json({
    orderId: id,
    providerOrderId: providerOrder.id,
    amount,
    currency: "INR",
    keyId: env.RAZORPAY_KEY_ID,
    status: "pending_payment"
  }, 201);
}
