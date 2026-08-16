# RA evaluation set — durable ground truth for the recruitment forecaster

A frozen panel of real rheumatoid-arthritis trials pulled from
ClinicalTrials.gov, used to smoke-test and validate this module. The artifact
is `cases.json`; it does not change when the live registry does — that is the
point.

## What's in the panel

- **12 prediction cases** — completed interventional RA trials (≥100 patients,
  ≥5 sites, usable dates; largest-first). Ground truth per case: actual
  enrollment, sites, dates, and the endpoint-window-corrected *enrolling
  months* the prediction is compared against. Two are **known misses**, kept
  deliberately with their reasons recorded in-file (an SC-vs-IV switch study
  that enrolled established patients ~5x faster than de-novo enrollment, and
  a case where the documented crowding/scale model limits dominate).
- **6 failure cases** — RA trials the registry says died of enrollment
  ("lack of enrollment", "difficulty with recruitment", …): the exact failure
  mode this module exists to predict.
- **1 documented exclusion** — a trial the harness structurally cannot
  predict (no precedents predate its start); excluded with the reason stated,
  never silently.

## Run it

```bash
bun run eval:ra           # assert against stamped baselines; exit 1 on failure
bun run eval:ra --stamp   # re-stamp baselines (deliberate act, not routine)
```

Network required (live CT.gov); no API key. Checks:

| Check | Meaning |
|---|---|
| P1 | every frozen case yields a finite prediction — no skips, no NaN |
| P2 | prediction within factor 5 of the trial's actual enrolling months (waived for known misses, which are still reported) |
| P3 | prediction within 2x of the **stamped baseline ratio** — the regression guard: catches silent model drift while tolerating registry movement |
| F1 | the registry still states an enrollment-related stop reason for each failure case |
| F2 | the module's terminated/withdrawn sweep still surfaces each failure case |

## Updating the panel

`bun evals/rheumatoid-arthritis/build.ts` regenerates `cases.json` from the
live registry under the documented selection criteria, then
`bun run eval:ra --stamp` re-stamps baselines. Both are deliberate,
reviewable acts — commit the diff and say why in the message. Exclusions and
known-misses live in `build.ts` as code with reasons; a removal without a
reason is a lie the next reader inherits.

Current status at freeze (2026-08-16): **37/37 checks pass.**
