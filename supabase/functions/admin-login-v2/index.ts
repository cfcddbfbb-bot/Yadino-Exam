const corsHeaders = {
  "Access-Control-Allow-Origin": "https://cfcddbfbb-bot.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return base64url(new Uint8Array(signature));
}

async function checkPwnedPassword(password: string): Promise<"safe" | "pwned" | "unavailable"> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password)));
  const hex = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  const prefix = hex.slice(0, 5);
  const suffix = hex.slice(5);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch("https://api.pwnedpasswords.com/range/" + prefix, {
      method: "GET",
      headers: { "Add-Padding": "true", "User-Agent": "YADINO-Admin-Password-Security" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return "unavailable";
    const body = await response.text();
    for (const line of body.split(/\\r?\\n/)) {
      const [candidate, countText] = line.trim().split(":");
      if (candidate?.toUpperCase() === suffix && Number(countText) > 0) return "pwned";
    }
    return "safe";
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timeout);
  }
}

async function equal(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const aa = new Uint8Array(x), bb = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  const origin = req.headers.get("origin");
  if (origin && origin !== "https://cfcddbfbb-bot.github.io") return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);

  try {
    const adminId = Deno.env.get("ADMIN_USER_ID");
    const adminCode = Deno.env.get("ADMIN_LOGIN_SECRET");
    const sessionSecret = Deno.env.get("ADMIN_SESSION_SECRET");
    if (!adminId || !adminCode || !sessionSecret) return json({ error: "SERVER_CONFIGURATION_ERROR" }, 500);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "SERVER_CONFIGURATION_ERROR" }, 500);
    const clientIp = req.headers.get("cf-connecting-ip") || "unknown";
    const ipBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sessionSecret + "|" + clientIp));
    const ipHash = Array.from(new Uint8Array(ipBytes)).map(x => x.toString(16).padStart(2, "0")).join("");
    const rateResponse = await fetch(supabaseUrl + "/rest/v1/rpc/yadino_admin_login_rate_limit", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify({ p_ip_hash: ipHash }),
    });
    const rate = await rateResponse.json().catch(() => ({}));
    if (!rateResponse.ok) return json({ error: "LOGIN_RATE_LIMIT_UNAVAILABLE" }, 503);
    if (rate.allowed !== true) {
      const retry = Math.max(1, Number(rate.retry_after_seconds) || 900);
      return new Response(JSON.stringify({ error: "TOO_MANY_LOGIN_ATTEMPTS", retry_after_seconds: retry }), {
        status: 429, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": String(retry) },
      });
    }

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.toLowerCase().startsWith("application/json")) return json({ error: "JSON_REQUIRED" }, 415);
    const declaredLength = Number(req.headers.get("content-length") || "0");
    if (Number.isFinite(declaredLength) && declaredLength > 16384) return json({ error: "REQUEST_TOO_LARGE" }, 413);
    const reader = req.body?.getReader();
    if (!reader) return json({ error: "INVALID_JSON" }, 400);
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 16384) {
        await reader.cancel();
        return json({ error: "REQUEST_TOO_LARGE" }, 413);
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    let body: any;
    try { body = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { return json({ error: "INVALID_JSON" }, 400); }
    const id = typeof body?.id === "string" ? body.id : "";
    const code = typeof body?.code === "string" ? body.code : "";
    if (!id || !code || id.length > 100 || code.length > 200) return json({ error: "INVALID_CREDENTIALS" }, 400);

    const [validId, validCode] = await Promise.all([equal(id, adminId), equal(code, adminCode)]);
    if (!validId || !validCode) return json({ error: "INVALID_CREDENTIALS" }, 401);

    const breach = await checkPwnedPassword(code);
    if (breach === "pwned") return json({ error: "ADMIN_PASSWORD_PWNED" }, 403);
    if (breach === "unavailable") return json({ error: "PASSWORD_CHECK_UNAVAILABLE" }, 503);

    const now = Math.floor(Date.now() / 1000);
    const payload = { sub: adminId, role: "admin", iat: now, exp: now + 900 };
    const encodedPayload = base64url(new TextEncoder().encode(JSON.stringify(payload)));
    const token = encodedPayload + "." + await hmac(sessionSecret, encodedPayload);
    return json({ success: true, token, expiresIn: 900 });
  } catch {
    return json({ error: "INTERNAL_SERVER_ERROR" }, 500);
  }
});
