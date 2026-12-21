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
