# YADINO exam availability window

## Admin behavior
- The admin sets a local start date/time and end date/time in the exam form.
- The selected values are interpreted in the admin device's IANA time zone, shown beside the schedule controls.
- The browser converts those local date/time values to ISO-8601 UTC instants before sending them to the server.
- The API stores the instants in the existing `starts_at` and `ends_at` `timestamptz` columns.
- Availability is a half-open interval: `starts_at <= now < ends_at`.
- At the exact end instant (for example 15:00:00), new attempts are rejected. The admin UI must also treat the exam as finished at that instant.
- The per-attempt duration remains a separate limit; an attempt's effective end is the earlier of its duration deadline and the exam-wide `ends_at`.

## Example
If the admin device time zone is `Asia/Tehran` and the admin chooses Saturday 12:00 through 15:00, the API receives the corresponding UTC instants. All users are checked against those same instants, regardless of their device clocks or time zones.

## Server-side release requirement
The current public SQL function `verify_and_consume_access_code` is an older implementation: its definition refers to `start_at`/`end_at` and an attempts layout that does not match the reviewed current schema. Do not treat the browser check as security enforcement. Before student access is released, replace this flow as part of the reviewed participant-identity migration and enforce the half-open interval on the server using `exams.starts_at` and `exams.ends_at`. Reject when `now() < starts_at` or `now() >= ends_at`. No database migration or function replacement is executed by this documentation change.
