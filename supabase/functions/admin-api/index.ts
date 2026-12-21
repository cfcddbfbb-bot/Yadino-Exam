// YADINO admin API — first safe server implementation
// Requires server-side secrets: ADMIN_USER_ID, ADMIN_SESSION_SECRET,
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Never expose these to the browser.
const corsHeaders = {
  "Access-Control-Allow-Origin": "https://cfcddbfbb-bot.github.io",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function encodeBase64Url(bytes: Uint8Array): string {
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
  return encodeBase64Url(new Uint8Array(signature));
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [aa, bb] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(aa);
  const y = new Uint8Array(bb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function verifyAdminToken(token: string, secret: string, adminId: string) {
  if (token.length > 4096) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadPart, signature] = parts;
  const expected = await hmac(secret, payloadPart);
  if (!await constantTimeEqual(signature, expected)) return false;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(payloadPart)));
  } catch {
    return false;
  }
  const now = Math.floor(Date.now() / 1000);
  return payload.sub === adminId && payload.role === "admin"
    && Number.isInteger(payload.exp) && Number(payload.exp) > now
    && Number.isInteger(payload.iat) && Number(payload.iat) <= now + 30;
}

async function countRows(baseUrl: string, serviceKey: string, table: string) {
  const response = await fetch(`${baseUrl}/rest/v1/${table}?select=id`, {
    method: "HEAD",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      Prefer: "count=exact",
    },
  });
  if (!response.ok) throw new Error(`Database query failed for ${table}`);
  const range = response.headers.get("content-range") || "";
  const total = range.split("/")[1];
  return total && total !== "*" ? Number(total) : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);

  const origin = req.headers.get("origin");
  if (origin && origin !== "https://cfcddbfbb-bot.github.io") return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);

  try {
    const adminId = Deno.env.get("ADMIN_USER_ID");
    const sessionSecret = Deno.env.get("ADMIN_SESSION_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!adminId || !sessionSecret || !supabaseUrl || !serviceKey) {
      return json({ error: "SERVER_CONFIGURATION_ERROR" }, 500);
    }

    const authorization = req.headers.get("authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token || !await verifyAdminToken(token, sessionSecret, adminId)) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body.action !== "string") return json({ error: "INVALID_REQUEST" }, 400);

    if (body.action === "overview") {
      const tables = ["exams", "attempts", "certificates", "exam_violations"];
      const counts = await Promise.all(tables.map(async (table) => [table, await countRows(supabaseUrl, serviceKey, table)] as const));
      return json({ success: true, counts: Object.fromEntries(counts) });
    }

    if (body.action === "list_exams") {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/exams?select=id,title,description,pass_score,max_attempts,starts_at,ends_at,is_active,created_at&order=created_at.desc`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!response.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      const exams = await response.json();
      return json({ success: true, exams });
    }

    return json({ error: "ACTION_NOT_IMPLEMENTED" }, 501);
  } catch {
    return json({ error: "INTERNAL_SERVER_ERROR" }, 500);
  }
});
