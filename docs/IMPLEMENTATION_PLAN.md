# YADINO implementation plan

## Product requirements
- Persian RTL, mobile-first student interface.
- Student access: full name and one-time exam code; no student email or password.
- Admin: secure private session, create/edit/archive exams, manage questions and codes, inspect results and certificates.
- Exams: start/end window, duration, attempt cap, automatic scoring. Availability uses a half-open interval (`starts_at <= now < ends_at`), with admin-entered local time converted to UTC and enforced server-side.
- Certificates: downloadable PDF and public verification token/QR.

## Architecture decisions
1. Student identities must be independent of `auth.users`; the existing `attempts.user_id` and `certificates.user_id` foreign keys must be redesigned in a reviewed migration.
2. Access codes are random, single-use, stored as hashes, and scoped to one exam.
3. Each attempt receives a cryptographically random session token; only its hash is stored. Every student API call validates token, expiry, attempt ownership, and exam timing.
4. All scoring and certificate issuance happen server-side. Never send correct answers to the browser before submission.
5. Admin operations run only through a server endpoint that validates the HMAC admin session and checks authorization for every action.
6. RLS stays enabled. Policies and function grants must be least-privilege and reviewed before exposing endpoints.
7. Archive exams rather than hard-delete them; preserve audit records.

## API contract draft
- `student_consume_code`: full name + raw code + exam ID -> attempt ID, opaque session token, expiry, safe question payload.
- `student_get_attempt`: session token -> current attempt state and safe questions.
- `student_submit_attempt`: session token + complete answer map -> score, pass status, certificate result.
- `student_record_violation`: session token + allow-listed event + idempotency key -> accepted/rejected.
- `certificate_verify`: public token -> minimal validity and course/name/date fields.
- `admin_api`: HMAC admin token + action payload -> action-specific result; every action independently authorized and audited.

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

## Release gate
No production deployment until the identity/FK migration, function grants, RLS policies, admin token validation, and end-to-end tests are reviewed and pass. Do not modify the legacy Supabase project or delete its records as part of this rebuild.


## Current implementation status (2026-12-21)
- The new student tables are separate from legacy auth-linked attempts and certificates; legacy records are not imported or deleted.
- `student-api` v5 uses `yadino_start_attempt` and `yadino_submit_attempt` database RPCs. Code consumption, attempt/session creation, scoring, answer storage, and certificate issuance are transactional.
- Student answers may be partial; unanswered questions count as incorrect. The browser timer closes at the configured deadline; the submit RPC allows a 15-second transport grace for the final request.
- A database trigger locks the question set after the first attempt begins, preventing later insert/update/delete operations from changing scoring.
- Anti-cheat events (visibility change, blur, page hide) are submitted through the student session API, stored idempotently in `yadino_student_violations`, and update server-side violation/penalty totals. Penalties affect the server-enforced deadline and events are rejected after expiry.
- Certificate lookup accepts either the public UUID token or the human-readable certificate number.
- `admin-api` v11 includes exam creation/list/archive, access-code generation, question management, result listing, and certificate revocation. Admin gateway JWT verification remains enabled and each action also checks the HMAC session.
- The admin UI and student API source pass a JavaScript syntax check; SQL transaction tests passed for normal submission and partial/empty submission, and the question-set lock was verified.
- New student tables have RLS enabled and no direct `anon` table read privileges. Security Advisor still reports INFO findings for RLS-enabled tables without policies (intentional for the service-role-only data path), plus a project-wide leaked-password-protection warning unrelated to this custom student login.

## Remaining release blockers
- Run browser-based end-to-end tests for admin login, exam creation, code generation, student login, timed submission, certificate print/QR, verification by both identifiers, and certificate revocation.
- Confirm the actual hosting URL and ensure the GitHub Pages site is deployed from the reviewed branch before merging.
- Review admin API rate limiting and login abuse controls; CORS is not an authentication mechanism.
- Complete a final review of admin audit logging and certificate PDF presentation.
- Do not merge the draft pull request or publish the site until these checks pass.
