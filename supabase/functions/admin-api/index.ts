// YADINO admin API — HMAC session validation foundation.
// Supabase gateway JWT verification remains enabled. The separate HMAC session
// is carried in X-Yadino-Admin-Session, never in Authorization.
const corsHeaders = {
  "Access-Control-Allow-Origin": "https://cfcddbfbb-bot.github.io",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info, x-yadino-admin-session",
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
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return encodeBase64Url(new Uint8Array(signature));
}
async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [aa, bb] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(aa), y = new Uint8Array(bb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
async function verifyAdminToken(token: string, secret: string, adminId: string) {
  if (token.length > 4096) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadPart, signature] = parts;
  if (!await constantTimeEqual(signature, await hmac(secret, payloadPart))) return false;
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(payloadPart))); }
  catch { return false; }
  const now = Math.floor(Date.now() / 1000);
  return payload.sub === adminId && payload.role === "admin"
    && Number.isInteger(payload.exp) && Number(payload.exp) > now
    && Number.isInteger(payload.iat) && Number(payload.iat) <= now + 30;
}
async function countRows(baseUrl: string, serviceKey: string, table: string) {
  const response = await fetch(`${baseUrl}/rest/v1/${table}?select=id`, {
    method: "HEAD",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Prefer: "count=exact" },
  });
  if (!response.ok) throw new Error("Database count failed");
  const total = (response.headers.get("content-range") || "").split("/")[1];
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
    if (!adminId || !sessionSecret || !supabaseUrl || !serviceKey)
      return json({ error: "SERVER_CONFIGURATION_ERROR" }, 500);

    const token = req.headers.get("x-yadino-admin-session") || "";
    if (!token || !await verifyAdminToken(token, sessionSecret, adminId))
      return json({ error: "UNAUTHORIZED" }, 401);

    const body = await req.json().catch(() => null);
    if (!body || typeof body.action !== "string") return json({ error: "INVALID_REQUEST" }, 400);

    // Per-session admin API throttling; the raw session token is never stored.
    const sessionRateBytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(sessionSecret + "|" + token),
    );
    const sessionRateHash = Array.from(new Uint8Array(sessionRateBytes))
      .map(x => x.toString(16).padStart(2, "0")).join("");
    const rateResponse = await fetch(supabaseUrl + "/rest/v1/rpc/yadino_check_student_api_rate", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify({ p_ip_hash: sessionRateHash, p_action_name: "admin_" + body.action }),
    });
    const rateAllowed = await rateResponse.json().catch(() => false);
    if (!rateResponse.ok || rateAllowed !== true) {
      return new Response(JSON.stringify({ error: "API_RATE_LIMITED", retry_after_seconds: 60 }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": "60" },
      });
    }

    if (body.action === "overview") {
      const tables = ["exams", "yadino_student_accounts", "yadino_student_attempts", "yadino_issued_certificates", "exam_violations"];
      const pairs = await Promise.all(tables.map(async table =>
        [table, await countRows(supabaseUrl, serviceKey, table)] as const));
      return json({ success: true, counts: Object.fromEntries(pairs) });
    }
    if (body.action === "list_students") {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/yadino_student_accounts?select=id,student_code,full_name,created_at&order=created_at.desc&limit=500`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Prefer: "count=exact" } },
      );
      if (!response.ok) return json({ error: "STUDENT_LIST_FAILED" }, 502);
      const students = await response.json();
      const count = await countRows(supabaseUrl, serviceKey, "yadino_student_accounts");
      return json({ success: true, students, count });
    }
    if (body.action === "delete_student") {
      const studentId = typeof body.student_id === "string" ? body.student_id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(studentId))
        return json({ error: "INVALID_STUDENT_ID" }, 400);
      const lookup = await fetch(
        `${supabaseUrl}/rest/v1/yadino_student_accounts?id=eq.${encodeURIComponent(studentId)}&select=id,student_code,full_name`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!lookup.ok) return json({ error: "STUDENT_LOOKUP_FAILED" }, 502);
      const rows = await lookup.json();
      if (!rows.length) return json({ error: "STUDENT_NOT_FOUND" }, 404);
      // Preserve participant, attempt, answer, and certificate history. Detach the
      // participant from the login account first; account sessions cascade on delete.
      const detached = await fetch(
        `${supabaseUrl}/rest/v1/yadino_participants?account_id=eq.${encodeURIComponent(studentId)}`,
        { method: "PATCH", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ account_id: null }) },
      );
      if (!detached.ok) return json({ error: "STUDENT_UNLINK_FAILED" }, 502);
      const detachedRows = await detached.json().catch(() => []);
      const detachedIds = Array.isArray(detachedRows) ? detachedRows.map((row: any) => row.id).filter((id: unknown) =>
        typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) : [];
      const removed = await fetch(
        `${supabaseUrl}/rest/v1/yadino_student_accounts?id=eq.${encodeURIComponent(studentId)}`,
        { method: "DELETE", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Prefer: "return=representation" } },
      );
      if (!removed.ok) {
        if (detachedIds.length) {
          await fetch(`${supabaseUrl}/rest/v1/yadino_participants?id=in.(${detachedIds.join(",")})`, {
            method: "PATCH", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ account_id: studentId }),
          }).catch(() => undefined);
        }
        return json({ error: "STUDENT_DELETE_FAILED" }, 502);
      }
      const deletedRows = await removed.json().catch(() => []);
      if (!deletedRows.length) return json({ error: "STUDENT_NOT_FOUND" }, 404);
      await fetch(`${supabaseUrl}/rest/v1/admin_audit_logs`, {
        method: "POST", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ admin_id: adminId, action: "delete_student_account", entity_type: "student_account", entity_id: studentId, details: { student_code: rows[0].student_code } }),
      }).catch(() => undefined);
      return json({ success: true, student_code: rows[0].student_code });
    }
    if (body.action === "list_results") {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/yadino_student_attempts?select=id,exam_id,participant_id,status,score,passed,started_at,submitted_at,violation_count&order=started_at.desc&limit=500`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!response.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      const attempts = await response.json();
      const participantIds = [...new Set(attempts.map((x: any) => x.participant_id))];
      const examIds = [...new Set(attempts.map((x: any) => x.exam_id))];
      const attemptIds = attempts.map((x: any) => x.id);
      const fetchRows = async (table: string, filter: string, select: string) => {
        if (!filter || filter.endsWith("in.()")) return [];
        const r = await fetch(`${supabaseUrl}/rest/v1/${table}?${filter}&select=${select}`, {
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        });
        if (!r.ok) throw new Error("DATABASE_QUERY_FAILED");
        return await r.json();
      };
      const [participants, exams, certificates, violations] = await Promise.all([
        fetchRows("yadino_participants", `id=in.(${participantIds.join(",")})`, "id,full_name"),
        fetchRows("exams", `id=in.(${examIds.join(",")})`, "id,title,course_name"),
        fetchRows("yadino_issued_certificates", `attempt_id=in.(${attemptIds.join(",")})`, "id,attempt_id,certificate_number,status,public_token,issued_at"),
        fetchRows("yadino_student_violations", `attempt_id=in.(${attemptIds.join(",")})`, "attempt_id,violation_type,penalty_seconds,created_at"),
      ]);
      const pMap = new Map(participants.map((x: any) => [x.id, x]));
      const eMap = new Map(exams.map((x: any) => [x.id, x]));
      const cMap = new Map(certificates.map((x: any) => [x.attempt_id, x]));
      const vMap = new Map<string, any[]>();
      for (const item of violations) {
        const list = vMap.get(item.attempt_id) || [];
        list.push(item);
        vMap.set(item.attempt_id, list);
      }
      return json({ success: true, results: attempts.map((x: any) => ({
        ...x, student_name: pMap.get(x.participant_id)?.full_name || "—",
        exam_title: eMap.get(x.exam_id)?.title || "—",
        course_name: eMap.get(x.exam_id)?.course_name || eMap.get(x.exam_id)?.title || "—",
        certificate: cMap.get(x.id) || null,
        violations: vMap.get(x.id) || [],
      })) });
    }
    if (body.action === "revoke_certificate") {
      const certificateId = typeof body.certificate_id === "string" ? body.certificate_id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(certificateId))
        return json({ error: "INVALID_CERTIFICATE_ID" }, 400);
      const response = await fetch(
        `${supabaseUrl}/rest/v1/yadino_issued_certificates?id=eq.${encodeURIComponent(certificateId)}&status=eq.valid`,
        { method: "PATCH", headers: {
          apikey: serviceKey, Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json", Prefer: "return=representation",
        }, body: JSON.stringify({ status: "revoked", revoked_at: new Date().toISOString() }) },
      );
      if (!response.ok) return json({ error: "CERTIFICATE_UPDATE_FAILED" }, 502);
      const rows = await response.json();
      if (!rows.length) return json({ error: "CERTIFICATE_NOT_FOUND_OR_ALREADY_REVOKED" }, 404);
      return json({ success: true, certificate: rows[0] });
    }
    if (body.action === "list_exams") {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/exams?select=id,title,description,course_name,duration_minutes,pass_score,max_attempts,starts_at,ends_at,is_active,archived_at,created_at&order=created_at.desc`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!response.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      return json({ success: true, exams: await response.json() });
    }
    if (body.action === "create_access_codes") {
      const examId = typeof body.exam_id === "string" ? body.exam_id : "";
      const codes = Array.isArray(body.codes) ? body.codes : [];
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(examId)
        || codes.length < 1 || codes.length > 100) return json({ error: "INVALID_CODE_REQUEST" }, 400);
      const cleanCodes = codes.map((item: any) => ({
        code_hash: typeof item?.hash === "string" ? item.hash.toLowerCase() : "",
        code_prefix: typeof item?.prefix === "string" ? item.prefix.slice(0, 12) : "",
        status: "unused",
      }));
      if (cleanCodes.some((item: any) => !/^[0-9a-f]{64}$/.test(item.code_hash) || !item.code_prefix))
        return json({ error: "INVALID_CODE_DATA" }, 400);
      const examResponse = await fetch(
        `${supabaseUrl}/rest/v1/exams?id=eq.${encodeURIComponent(examId)}&is_active=eq.true&archived_at=is.null&select=id`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!examResponse.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      if (!(await examResponse.json()).length) return json({ error: "EXAM_NOT_AVAILABLE" }, 404);
      const response = await fetch(`${supabaseUrl}/rest/v1/exam_access_codes`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(cleanCodes.map((item: any) => ({ ...item, exam_id: examId }))),
      });
      if (!response.ok) return json({ error: "DATABASE_WRITE_FAILED" }, 502);
      const rows = await response.json();
      return json({ success: true, created: rows.length }, 201);
    }
    if (body.action === "archive_exam") {
      const examId = typeof body.exam_id === "string" ? body.exam_id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(examId))
        return json({ error: "INVALID_EXAM_ID" }, 400);
      const response = await fetch(
        `${supabaseUrl}/rest/v1/exams?id=eq.${encodeURIComponent(examId)}&archived_at=is.null`,
        {
          method: "PATCH",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({ is_active: false, archived_at: new Date().toISOString() }),
        },
      );
      if (!response.ok) return json({ error: "DATABASE_WRITE_FAILED" }, 502);
      const rows = await response.json();
      if (!rows.length) return json({ error: "EXAM_NOT_FOUND_OR_ALREADY_ARCHIVED" }, 404);
      return json({ success: true, exam: rows[0] });
    }
    if (body.action === "list_questions") {
      const examId = typeof body.exam_id === "string" ? body.exam_id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(examId))
        return json({ error: "INVALID_EXAM_ID" }, 400);
      const response = await fetch(
        `${supabaseUrl}/rest/v1/questions?exam_id=eq.${encodeURIComponent(examId)}&select=id,exam_id,question_text,options,correct_option,sort_order&order=sort_order.asc`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!response.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      return json({ success: true, questions: await response.json() });
    }
    if (body.action === "delete_question") {
      const questionId = typeof body.question_id === "string" ? body.question_id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(questionId))
        return json({ error: "INVALID_QUESTION_ID" }, 400);
      const lookup = await fetch(`${supabaseUrl}/rest/v1/questions?id=eq.${encodeURIComponent(questionId)}&select=id,exam_id`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!lookup.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      const found = await lookup.json();
      if (!found.length) return json({ error: "QUESTION_NOT_FOUND" }, 404);
      const attempts = await fetch(`${supabaseUrl}/rest/v1/yadino_student_attempts?exam_id=eq.${found[0].exam_id}&select=id&limit=1`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!attempts.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      if ((await attempts.json()).length) return json({ error: "QUESTION_LOCKED_BY_ATTEMPTS" }, 409);
      const removed = await fetch(`${supabaseUrl}/rest/v1/questions?id=eq.${encodeURIComponent(questionId)}`, {
        method: "DELETE", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!removed.ok) return json({ error: "DATABASE_DELETE_FAILED" }, 502);
      return json({ success: true });
    }
    if (body.action === "create_question") {
      const examId = typeof body.exam_id === "string" ? body.exam_id : "";
      const questionText = typeof body.question_text === "string" ? body.question_text.trim() : "";
      const options = Array.isArray(body.options) ? body.options : [];
      const correctOption = Number(body.correct_option);
      const sortOrder = Number.isInteger(body.sort_order) ? body.sort_order : 0;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(examId)
        || !questionText || questionText.length > 5000
        || options.length < 2 || options.length > 6
        || options.some((option: unknown) => typeof option !== "string" || !option.trim() || option.length > 500)
        || !Number.isInteger(correctOption) || correctOption < 0 || correctOption >= options.length
        || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) {
        return json({ error: "INVALID_QUESTION_DATA" }, 400);
      }
      const examResponse = await fetch(
        `${supabaseUrl}/rest/v1/exams?id=eq.${encodeURIComponent(examId)}&is_active=eq.true&archived_at=is.null&select=id`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      if (!examResponse.ok) return json({ error: "DATABASE_QUERY_FAILED" }, 502);
      if (!(await examResponse.json()).length) return json({ error: "EXAM_NOT_AVAILABLE" }, 404);
      const response = await fetch(`${supabaseUrl}/rest/v1/questions`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          exam_id: examId,
          question_text: questionText,
          options: options.map((option: string) => option.trim()),
          correct_option: correctOption,
          sort_order: sortOrder,
        }),
      });
      if (!response.ok) return json({ error: "DATABASE_WRITE_FAILED" }, 502);
      const rows = await response.json();
      return json({ success: true, question: rows[0] ?? null }, 201);
    }
    if (body.action === "create_exam") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const courseName = typeof body.course_name === "string" ? body.course_name.trim() : "";
      const description = typeof body.description === "string" ? body.description.trim() : "";
      const duration = Number(body.duration_minutes);
      const passScore = Number(body.pass_score);
      const maxAttempts = Number(body.max_attempts);
      const startsAt = typeof body.starts_at === "string" ? body.starts_at : "";
      const endsAt = typeof body.ends_at === "string" ? body.ends_at : "";
      const startMs = Date.parse(startsAt), endMs = Date.parse(endsAt);
      if (!title || title.length > 180 || !courseName || courseName.length > 180
        || description.length > 2000 || !Number.isInteger(duration) || duration < 1 || duration > 600
        || !Number.isInteger(passScore) || passScore < 1 || passScore > 100
        || !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20
        || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        return json({ error: "INVALID_EXAM_DATA" }, 400);
      }
      const response = await fetch(`${supabaseUrl}/rest/v1/exams`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          title, course_name: courseName, description, duration_minutes: duration,
          pass_score: passScore, max_attempts: maxAttempts,
          starts_at: new Date(startMs).toISOString(), ends_at: new Date(endMs).toISOString(),
          is_active: true,
        }),
      });
      if (!response.ok) return json({ error: "DATABASE_WRITE_FAILED" }, 502);
      const rows = await response.json();
      return json({ success: true, exam: rows[0] ?? null }, 201);
    }
    return json({ error: "ACTION_NOT_IMPLEMENTED" }, 501);
  } catch {
    return json({ error: "INTERNAL_SERVER_ERROR" }, 500);
  }
});
