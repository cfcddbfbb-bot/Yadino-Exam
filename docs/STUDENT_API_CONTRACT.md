# YADINO student API contract (implementation specification)

Status: specification only; not deployed and not connected to production data.

## Identity model required before implementation
The current database binds attempts and certificates to `auth.users`. The requested student flow has no email/account, so implementation must first add a dedicated participant entity and migrate ownership references in a reviewed migration. Do not fake a Supabase user ID or accept a participant ID supplied by the browser as proof of identity.

Suggested participant record:
- `id`: UUID primary key.
- `full_name`: normalized display name.
- `created_at`: timestamp.

Suggested attempt-session fields:
- `session_token_hash`: SHA-256 or stronger keyed digest of a high-entropy random token.
- `session_expires_at`: timestamp.
- `participant_id`: FK to participant.

Raw access codes and raw session tokens must be shown only once and never logged. Rate-limit code guesses and return generic errors that do not reveal whether a code exists.

## Endpoints

### POST `student/consume-code`
Input: `{ exam_id, full_name, access_code }`.
Server checks: normalized name, code hash, unused/revoked status, exam active flag, start/end window, attempt cap. Consume the code atomically and create one attempt. Return an opaque session token, expiry, attempt ID, exam metadata, and questions without correct answers.

### GET `student/attempt`
Authorization: attempt session token. Return only the matching participant's attempt state and safe question payload. Reject expired, revoked, or mismatched sessions.

### POST `student/submit`
Authorization: attempt session token. Input is a complete map of question IDs to option indexes. Validate that every required question is answered exactly once, every question belongs to this exam, each option index is in range, the attempt is open, and the server-side deadline has not passed. Score using database-held correct answers. Use a transaction and idempotency protection so retries cannot issue duplicate certificates.

### POST `student/violation`
Authorization: attempt session token. Accept only the allow-listed browser event types. Require a bounded idempotency key and enforce rate limits. Treat events as client-reported signals, not conclusive proof of misconduct.

### GET `certificate/verify`
Input: public certificate token. Return only minimal verification data: validity, certificate number, course title, student display name, and issue date. Never expose internal user IDs, attempt IDs, or private logs.

## Error behavior
Use stable machine-readable codes: `INVALID_CODE`, `CODE_USED`, `EXAM_NOT_OPEN`, `EXAM_CLOSED`, `ATTEMPT_LIMIT`, `SESSION_EXPIRED`, `ATTEMPT_CLOSED`, `INVALID_ANSWERS`, `ALREADY_SUBMITTED`, `CERTIFICATE_NOT_FOUND`.

## Mandatory tests
- Simultaneous redemption of the same code creates at most one attempt.
- Expired/revoked/used codes cannot be redeemed.
- A student cannot read or submit another attempt using a guessed UUID.
- Correct answers never appear in student responses before submission.
- Incomplete, duplicate, foreign-exam, and out-of-range answers are rejected.
- Deadline and duration are enforced by server time, not browser time.
- Duplicate submissions do not duplicate certificates.
- Expired/revoked session tokens cannot access an attempt.
- Violation event replay is idempotent and rate-limited.

## Release rule
Do not wire the current frontend to these routes until the participant schema, transactional RPCs, RLS/grants, and Edge Function authorization are implemented and tested together.
