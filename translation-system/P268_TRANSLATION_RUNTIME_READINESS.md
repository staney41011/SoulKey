# P268 NVIDIA pilot implementation and preflight gates
The P268-only native route uses English Final, relevant glossary snapshot,
NVIDIA streaming worker, signed one-use job claim, and existing Modal full
semantic QA. No real P268 course or paid provider request was made in testing.
P267 and other periods keep the existing route. Edge TTS stays untouched.

## Required readiness before actual P268
- Verify current active registered period is 268, with actual course/language list.
- Verify production account/model price/remaining quota against the actual
  authorized NVIDIA service (do not infer this from key entitlement).
- Owner-confirmed standing production permission for the exact P268 NVIDIA
  route is retained independently of the billing record (2026-12-27 confirmed;
  2027-01-02 owner explicitly requested no repeated API qualification).
  SOULKEY_NVIDIA_P268_ENTITLEMENT_STATE may be set to a non-confirmed state
  for an actual revocation/credential change. It is not permission for unbounded charges.
- SOULKEY_NVIDIA_P268_BILLING_V1 must contain verified account-specific
  provider evidence: period "P268", nonsecret evidence_ref, checked_at_ms,
  remaining_microusd, owner_authorized_microusd, and models keyed by exact
  model ID with input_microusd_per_token, output_microusd_per_token,
  context_tokens. V2 adds schema: 2, the exact production endpoint, and
  pricing_evidence_ref. Legacy production_verified billing records retain
  their original valid_until_ms. The verification timestamp no longer creates
  an artificial 24-hour expiry; use the provider plan's actual validity end.
  For a genuinely non-expiring provider plan, V2 can use valid_until_ms: null,
  validity: "until_provider_change", and provider_bound_cap_verified: true
  only with evidence of a provider-enforced bounded exposure. Do not invent
  pricing, credit balance, expiry, or a verified provider cap.
  Explicit auth/payment denial invalidates that billing evidence; HTTP 429
  is separately recorded as rate or quota, not assumed to mean exhausted
  balance. Missing evidence does not require repeating API model tests.
  Reserved input UTF-8 bytes plus margin and exact max output tokens
  accumulate in SOULKEY_NVIDIA_P268_LEDGER_V1 and are never refunded
  automatically. A queued job binds the verified plan and reserved total;
  if either changes before claim, stop for reconciliation without a provider call. Keep actual account pricing and spend authorization
  separate; US$6 is a design ceiling, not implied unlimited spend permission.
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

The workflow SoulKey P268 NVIDIA read-only readiness uses the existing signed
status action and reports only non-secret readiness flags. It never calls the
model provider, changes a switch, or transfers lesson content.

## Owner-authorized request-bounded temporary P268 start (2027-01-02)
The owner explicitly instructed use of NVIDIA despite the missing account
billing evidence. Signed start uses a separate, exact three-lesson request
ledger (80 calls, 3 MB input bytes, 900k max output tokens, 12 calls/lane),
expires 2027-01-04 00:00 Taipei, and stops on provider failures. It never
claims a monetary reserve or a known price. The request worker requires
this exact reservation kind and source scope. No broader authorization,
formal approval bypass, or added Modal spending. Actual verified account
pricing, if later available, uses the separate normal monetary guard.
