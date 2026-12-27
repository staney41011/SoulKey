# P268 NVIDIA pilot implementation and preflight gates
The P268-only native route uses English Final, relevant glossary snapshot,
NVIDIA streaming worker, signed one-use job claim, and existing Modal full
semantic QA. No real P268 course or paid provider request was made in testing.
P267 and other periods keep the existing route. Edge TTS stays untouched.

## Required readiness before actual P268
- Verify current active registered period is 268, with actual course/language list.
- Verify production account/model price/remaining quota against the actual
  authorized NVIDIA service (do not infer this from key entitlement).
- Script Properties: SOULKEY_NVIDIA_P268_BILLING_V1 must contain a fresh verified
  account-specific record: period "P268", entitlement "production_verified",
  nonsecret evidence_ref, checked_at_ms, valid_until_ms (verification <24h old),
  remaining_microusd, owner_authorized_microusd, models keyed by exact model ID
  each with input_microusd_per_token, output_microusd_per_token, context_tokens.
  The worker will not dispatch absent this bounded record. Reserve is the
  conservative input UTF-8 bytes plus margin and exact max output tokens,
  accumulated in SOULKEY_NVIDIA_P268_LEDGER_V1, never refunded automatically.
  Account usage and pricing must be checked before enabling; the declared
  design ceiling is US$6, not implied or unlimited spend permission.
- Signed native_sheets_action=nvidia_p268_enable, native_sheets_task=P268.
  Current mode defaults to pending; enable only after the current-period
  billing gate succeeds. A claim is consumed before calling the provider.
  Missing response/expired receipt requires reconciliation, not blind retry.
- Signed nvidia_p268_status reports mode and current lease only, no course content.
- Signed nvidia_p268_rollback, native_sheets_task=P268; only no-active-job
  rollback. Keep approved lanes; archive and clear only matching receipt-owned
  unapproved lane cells, old native LanguageApp/QA flow resumes. No TTS changes.

## Tests
Run node bridge/apps-script/test_nvidia_p268.js and
python translation-system/tests/test_nvidia_p268_worker.py. Synthetic data only.
A passed structural check is not semantic acceptance; full existing Modal QA
must approve all segments, and C fallback is disallowed in P268.
Tested locale normalization includes localized digit/decimal grouping via
existing checks plus explicit Thai Buddhist-era month/date equivalence. Other
uncertain date expressions remain blocked or require semantic review.
No formal quality claim for untested actual courses.

## Capacity evidence and separate semantic QA prerequisite (2026-12-27)
Existing synthetic 70-segment, 3,493-word run [52058199398](https://github.com/staney41011/SoulKey/actions/runs/52058199398), examined from the saved job logs without further API requests, used the same output ceilings as the four whole-article pilot lanes:

| Language | Output cap | Completion tokens reported | Result |
| --- | ---: | ---: | --- |
| Spanish | 10,000 | 5,648 | 70/70, stop |
| Thai | 14,000 | 10,237 | 70/70, stop |
| Indonesian | 10,000 | Not returned | 70/70, stop |
| Vietnamese | 12,000 | Not returned | 70/70, stop |
| Khmer (whole-article test only) | 20,000 | Not returned | length limit, zero accepted rows |

These are matching output caps, not proof that the actual worker, real course
lengths, glossary overhead, or all content distributions will fit. Thai used
73% of its cap; Indonesian/Vietnamese provider token usage was absent from
the saved logs. Before enabling, estimate actual English Final length and
provider context/output limits, account for the full bounded reservation plus
possible exact-ID recovery batches, and avoid a whole-article attempt if the
budget or length will not fit. Review exact runtime request settings and any
batch fallback before dispatch; truncated invalid JSON is not partial
accepted output. Recovery must use verified missing IDs without blindly
resubmitting or spending beyond the approved reserve.

The existing dispatcher also requires Modal semantic QA readiness before
dispatching NVIDIA. Confirm it separately from NVIDIA's exact authorized
endpoint, model IDs, pricing and balance. Previous P267 extra-charge approval
and temporary QA bypass were period-specific, not carried forward. No new
runtime change, provider call, or P267 data change was made in this evidence
review.
