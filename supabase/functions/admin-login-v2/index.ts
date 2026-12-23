const corsHeaders = {
  "Access-Control-Allow-Origin": "https://cfcddbfbb-bot.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

async function readJsonBody(req: Request): Promise<any> {
  const contentType = req.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) throw new Error("INVALID_CONTENT_TYPE");
  const declaredLength = Number(req.headers.get("content-length") || "0");
  const maxBytes = 262144;
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new Error("BODY_TOO_LARGE");
  const reader = req.body?.getReader();
  if (!reader) throw new Error("INVALID_JSON");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("BODY_TOO_LARGE");
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Error("INVALID_JSON"); }
}

function requestBodyError(req: Request, error: unknown) {
  const code = error instanceof Error ? error.message : "";
  const status = code === "BODY_TOO_LARGE" ? 413 : code === "INVALID_CONTENT_TYPE" ? 415 : 400;
  const message = status === 413 ? "REQUEST_TOO_LARGE" : status === 415 ? "JSON_REQUIRED" : "INVALID_JSON";
  return json({ error: message }, status);
}


function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, ...securityHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return base64url(new Uint8Array(signature));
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

async function verifyTurnstile(token: unknown, expectedAction: string, ip: string): Promise<"ok"|"invalid"|"not_configured"> {
  const secret = Deno.env.get("TURNSTILE_SECRET_KEY") || Deno.env.get("CLOUDFLARE_TURNSTILE_SECRET_KEY");
  if (!secret) return "not_configured";
  if (typeof token !== "string" || token.length < 10 || token.length > 4096) return "invalid";
  const form = new FormData(); form.set("secret", secret); form.set("response", token);
  // remoteip is intentionally omitted: intermediary networks may expose a proxy IP. Turnstile validates the token, hostname, and action without this optional field.
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {method:"POST",body:form});
    const result = await response.json().catch(() => ({}));
    const checks = {
      http_ok: response.ok,
      success: result.success === true,
      hostname_match: result.hostname === "cfcddbfbb-bot.github.io",
      action_match: result.action === expectedAction,
      error_codes: Array.isArray(result["error-codes"]) ? result["error-codes"].slice(0, 8) : [],
      received_hostname: typeof result.hostname === "string" ? result.hostname : null,
      received_action: typeof result.action === "string" ? result.action : null,
    };
    if (response.ok && checks.success && checks.hostname_match && checks.action_match) return "ok";
    // Diagnostic only: never log the secret, response token, IP address, or full request.
    console.warn("TURNSTILE_VERIFY_REJECTED", JSON.stringify(checks));
    return "invalid";
  } catch (error) {
    console.warn("TURNSTILE_VERIFY_REQUEST_FAILED", error instanceof Error ? error.name : "unknown");
    return "invalid";
  }
}

function randomHex(bytes = 12): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes))).map(x => x.toString(16).padStart(2, "0")).join("");
}
async function rpc(url: string, key: string, name: string, body: unknown) {
  return await fetch(url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...corsHeaders, ...securityHeaders } });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  const origin = req.headers.get("origin");
  if (origin && origin !== "https://cfcddbfbb-bot.github.io") return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const adminId = Deno.env.get("ADMIN_USER_ID");
    const adminCode = Deno.env.get("ADMIN_LOGIN_SECRET");
    const sessionSecret = Deno.env.get("ADMIN_SESSION_SECRET");
    if (!supabaseUrl || !serviceKey || !adminId || !adminCode || !sessionSecret) {
      return json({ error: "SERVER_CONFIGURATION_ERROR" }, 500);
    }

    let body: any;
    try { body = await readJsonBody(req); } catch (error) { return requestBodyError(req, error); }
    const action = typeof body.action === "string" ? body.action : "login";
    const clientIp = req.headers.get("cf-connecting-ip") || "unknown";
    const ipBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sessionSecret + "|" + clientIp));
    const ipHash = Array.from(new Uint8Array(ipBytes)).map(x => x.toString(16).padStart(2, "0")).join("");

    if (action === "challenge") {
      const limited = await rpc(supabaseUrl, serviceKey, "yadino_check_student_api_rate", {
        p_ip_hash: ipHash, p_action_name: "admin_puzzle",
      });
      const limitAllowed = await limited.json().catch(() => false);
      if (!limited.ok) return json({ error: "PUZZLE_RATE_LIMIT_UNAVAILABLE" }, 503);
      if (limitAllowed !== true) return json({ error: "PUZZLE_RATE_LIMITED" }, 429);

      const symbols = ["◆", "●", "▲", "■", "★", "✚", "⬟", "⬢", "✿", "✦"];
      const target = symbols[crypto.getRandomValues(new Uint8Array(1))[0] % symbols.length];
      const decoys = symbols.filter(s => s !== target);
      const chosen = new Set<string>([target]);
      while (chosen.size < 6) chosen.add(decoys[crypto.getRandomValues(new Uint8Array(1))[0] % decoys.length]);
      const options = Array.from(chosen).map(symbol => ({ id: randomHex(8), symbol }));
      for (let i = options.length - 1; i > 0; i--) {
        const j = crypto.getRandomValues(new Uint8Array(1))[0] % (i + 1);
        [options[i], options[j]] = [options[j], options[i]];
      }
      const answer = options.find(o => o.symbol === target)!;
      const insert = await fetch(supabaseUrl + "/rest/v1/yadino_admin_puzzle_challenges", {
        method: "POST",
        headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({ answer_option: "pow-v1", expires_at: new Date(Date.now() + 120000).toISOString() }),
      });
      const rows = await insert.json().catch(() => []);
      if (!insert.ok || !Array.isArray(rows) || !rows[0]?.id) return json({ error: "PUZZLE_CREATE_FAILED" }, 503);
      await fetch(supabaseUrl + "/rest/v1/yadino_admin_puzzle_challenges?expires_at=lt." + encodeURIComponent(new Date(Date.now() - 86400000).toISOString()), {
        method: "DELETE",
        headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey },
      }).catch(() => {});
      return json({ success: true, challengeId: rows[0].id, difficulty: 3, expiresIn: 120 });
    }

    if (action !== "login") return json({ error: "INVALID_ACTION" }, 400);
    const captcha = await verifyTurnstile(body.turnstileToken, "admin_login", clientIp);
    if (captcha === "not_configured") return json({ error: "CAPTCHA_NOT_CONFIGURED" }, 503);
    if (captcha !== "ok") return json({ error: "CAPTCHA_INVALID" }, 403);
    const rateResponse = await rpc(supabaseUrl, serviceKey, "yadino_admin_login_rate_limit", { p_ip_hash: ipHash });
    const rate = await rateResponse.json().catch(() => ({}));
    if (!rateResponse.ok) return json({ error: "LOGIN_RATE_LIMIT_UNAVAILABLE" }, 503);
    if (rate.allowed !== true) {
      const retry = Math.max(1, Number(rate.retry_after_seconds) || 900);
      return new Response(JSON.stringify({ error: "TOO_MANY_LOGIN_ATTEMPTS", retry_after_seconds: retry }), {
        status: 429, headers: { ...corsHeaders, ...securityHeaders, "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": String(retry) },
      });
    }

    const id = typeof body.id === "string" ? body.id : "";
    const code = typeof body.code === "string" ? body.code : "";
    if (!id || !code || id.length > 100 || code.length > 200) return json({ error: "INVALID_CREDENTIALS" }, 400);
    const [validId, validCode] = await Promise.all([equal(id, adminId), equal(code, adminCode)]);
    if (!validId || !validCode) return json({ error: "INVALID_CREDENTIALS" }, 401);

    // Check only after credentials match; only the 5-character SHA-1 prefix
    // leaves YADINO. The full password and suffix are never sent to HIBP.
    const breach = await checkPwnedPassword(code);
    if (breach === "pwned") return json({ error: "ADMIN_PASSWORD_PWNED" }, 403);
    if (breach === "unavailable") return json({ error: "PASSWORD_CHECK_UNAVAILABLE" }, 503);

    const now = Math.floor(Date.now() / 1000);
    const payload = { sub: adminId, role: "admin", iat: now, exp: now + 86400 };
    const encodedPayload = base64url(new TextEncoder().encode(JSON.stringify(payload)));
    const token = encodedPayload + "." + await hmac(sessionSecret, encodedPayload);
    const tokenHashBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = Array.from(new Uint8Array(tokenHashBytes)).map(x => x.toString(16).padStart(2, "0")).join("");
    const sessionInsert = await fetch(supabaseUrl + "/rest/v1/yadino_admin_sessions", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ token_hash: tokenHash, expires_at: new Date((now + 86400) * 1000).toISOString() }),
    });
    if (!sessionInsert.ok) {
      console.error("ADMIN_SESSION_CREATE_FAILED", sessionInsert.status);
      return json({ error: "SESSION_CREATE_FAILED" }, 503);
    }
    // Best-effort housekeeping: remove sessions that can no longer pass the
    // expiry check. Cleanup failure must not invalidate a successfully created
    // session; it is logged without exposing tokens or credentials.
    const cleanup = await fetch(
      supabaseUrl + "/rest/v1/yadino_admin_sessions?expires_at=lt." + encodeURIComponent(new Date().toISOString()),
      { method: "DELETE", headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey } },
    ).catch(() => null);
    if (!cleanup?.ok) console.warn("ADMIN_SESSION_CLEANUP_FAILED", cleanup?.status ?? "network");
    return json({ success: true, token, expiresIn: 86400 });
  } catch {
    return json({ error: "INTERNAL_SERVER_ERROR" }, 500);
  }
});