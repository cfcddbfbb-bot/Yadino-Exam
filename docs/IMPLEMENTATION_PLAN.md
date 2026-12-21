# YADINO implementation plan

## Product requirements
- Persian RTL, mobile-first student interface.
- Student access: full name and one-time exam code; no student email or password.
- Admin: secure private session, create/edit/archive exams, manage questions and codes, inspect results and certificates.
- Exams: start/end window, duration, attempt cap, automatic scoring. Availability uses a half-open interval (`starts_at <= now < ends_at`), with admin-entered local time converted to UTC and enforced server-side.
- Certificates: downloadable PDF and public verification token/QR.

## Architecture decisions
1. Student identities are independent of `auth.users`; the new student flow uses separate participant/session/attempt/answer/certificate tables. Legacy tables and records remain untouched.
2. Access codes are random, single-use, stored as hashes, and scoped to one exam.
3. Each attempt receives a cryptographically random session token; only its hash is stored. Every student API call validates token, expiry, attempt ownership, and exam timing.
4. All scoring and certificate issuance happen server-side. Never send correct answers to the browser before submission.
5. Admin operations run only through a server endpoint that validates the HMAC admin session and checks authorization for every action.
6. RLS stays enabled. New student tables are service-role-only; direct anon/authenticated access is not granted.
7. Archive exams rather than hard-delete them; preserve audit records.

## API contract
- Student start: full name + raw code + exam ID -> attempt ID, opaque session token, expiry, safe question payload.
- Student submit: session token + answer map -> score, pass status, certificate result.
- Student violation: session token + allow-listed event + idempotency key -> accepted/rejected.
- Certificate verify: public token or certificate number -> minimal validity and course/name/date fields.
- Admin API: HMAC admin token + action payload -> action-specific result; every action independently authorized.

## Validation tests
- Unknown, revoked, expired, and already-used access codes.
- Exam not active, before start, after end, and duration timeout.
- Maximum attempt count and duplicate submission.
- Missing/extra/invalid answer IDs and option indexes.
- Expired, replayed, or wrong-attempt session token.
- Forged/replayed violation event IDs.
- Unauthenticated and non-admin calls to every admin action.
- Certificate issuance exactly once and revoked certificate verification.
- XSS payloads in titles, descriptions, names, and questions.

## Current implementation status (2026-12-21)
- The new student tables are separate from legacy auth-linked attempts and certificates; legacy records are not imported, deleted, or modified.
- `student-api` v6 is deployed. Code consumption, attempt/session creation, scoring, answer storage, and certificate issuance use transactional database RPCs.
- Student answers may be partial; unanswered questions count as incorrect. The browser timer closes at the configured deadline; the submit RPC allows a 15-second transport grace for the final request.
- A database trigger locks the question set after the first attempt begins, preventing later insert/update/delete operations from changing scoring.
- Anti-cheat events (visibility change, blur, page hide) are submitted through the student session API, stored idempotently in `yadino_student_violations`, and update server-side violation/penalty totals. Penalties affect the server-enforced deadline and events are rejected after expiry.
- Certificate lookup accepts either the public UUID token or the human-readable certificate number.
- `admin-api` v12 is deployed. It includes exam creation/list/archive, access-code generation, question management, result listing, violation details, and certificate revocation. Gateway JWT verification remains enabled and each action also checks the HMAC session.
- SQL transaction tests passed for partial/empty submissions, question-set locking, violation idempotency, penalty application, and deadline rejection.
- The admin login rate-limit table and RPC are service-role-only. A rollback-only test confirmed that the sixth request for the same valid 64-character IP hash is denied with a 900-second retry window.
- `admin-login-v2` v8 is now deployed with the rate-limit RPC wired before credential verification. It hashes the Cloudflare client IP with the server session secret; the endpoint fails closed with HTTP 503 if rate limiting is unavailable and returns HTTP 429 plus Retry-After when blocked. **Live HTTP lockout/recovery behavior has not yet been exercised**, to avoid generating failed-login attempts against the owner's real login route.
- Frontend JavaScript syntax check passed. No browser end-to-end test has been completed.
- New student tables have RLS enabled and no direct `anon` table read privileges. Security Advisor INFO findings for RLS-enabled tables without policies are consistent with the service-role-only data path; a project-wide leaked-password-protection warning remains unrelated to the custom student login.

## Remaining release blockers
- Perform a controlled live test of admin login rate limiting and recovery without risking the owner's access; verify the deployed function logs and expected 429/Retry-After behavior.
- Run browser-based end-to-end tests for admin login, exam creation, code generation, student login, timed submission, certificate print/QR, verification by both identifiers, and certificate revocation.
- Confirm the actual hosting URL and ensure the site is deployed from the reviewed branch before merging.
- Complete a final review of admin audit logging and certificate PDF presentation.
- Do not merge the draft pull request or publish the site until these checks pass.
