const ALLOWED_DESIGNS = new Set([
  "birthday-bloom", "birthday-cake", "birthday-sunshine",
  "anniversary-you", "anniversary-forever", "christmas-greetings",
  "christmas-home", "new-year-spark", "new-year-golden"
]);

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

export function cleanText(value, max) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v && v.length <= max ? v : null;
}

export function validateOrder(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const designId = cleanText(body.designId, 80);
  const recipient = cleanText(body.personalization?.recipient, 36);
  const sender = cleanText(body.personalization?.sender, 36);
  const message = cleanText(body.personalization?.message, 140);
  const email = cleanText(body.email, 254);
  if (!ALLOWED_DESIGNS.has(designId) || !recipient || !sender || !message ||
      !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { designId, recipient, sender, message, email: email.toLowerCase() };
}

export async function readJson(request, maxBytes = 16_384) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) return { error: "Request is too large.", status: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) return { error: "Request is too large.", status: 413 };
  try { return { data: JSON.parse(raw) }; }
  catch { return { error: "Invalid JSON.", status: 400 }; }
}

export async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function requiredEnv(env, names) {
  return names.every(name => typeof env[name] === "string" && env[name].length > 0);
}

export function basicAuth(keyId, keySecret) {
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}
