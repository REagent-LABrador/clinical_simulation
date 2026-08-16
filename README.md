# Clinical Simulation — trial-recruitment forecaster

Given an indication thesis (asset + target + disease + biomarker population +
endpoint), this engine answers one question: **could this trial actually be
enrolled, and how long would it take?** — with every input traceable to a real
ClinicalTrials.gov record. Many drug programs die not because the science is
wrong but because nobody can recruit the patients; this simulates that risk
before money is spent.

## The model (explainable in 30 seconds)

```
months = requiredN / (sites × velocity × max(prevalence × eligibility, 0.10) × 1/(1 + 0.08 × competitors))
```

| Term | Where it comes from |
|---|---|
| **velocity** | Median patients/site/*enrolling*-month across completed interventional precedent trials in the disease (ClinicalTrials.gov API v2, free, no key). Each precedent's registry window is corrected for its own primary-endpoint follow-up. |
| **prevalence × eligibility** | The biomarker's share of the disease population × the fraction passing inclusion/exclusion. Eligibility is estimated by Claude reading the *actual I/E prose* of precedent trials (median of 3 reads); the narrowing penalty is floored at 10% (sites pre-screen for rare markers), with the true cost surfaced as `screensPerEnrollee`. |
| **competitors** | Interventional trials actively recruiting the same population (era-correct in retrospective runs). Known limit: the penalty is uncalibrated for extremely crowded indications (~190 concurrent trials) and flags itself when it dominates. |
| **requiredN** | Textbook two-arm powering, floored by the indication's phase-3 precedent median — history says registrational programs don't run smaller. |
| **sites** | 75th percentile of site counts among precedents that enrolled at the required scale, clamped [40, 250]. |

When a design is too slow, a **counterfactual search** (bisection over the
months-vs-prevalence curve) reports the smallest biomarker relaxation that
reaches ≤18 months or <48 months — or states concretely that no relaxation
works and what the binding constraint is.

## Quickstart

Requires [Bun](https://bun.sh). Claude-backed commands need `ANTHROPIC_API_KEY`.

```bash
bun install
cp .env.example .env   # add ANTHROPIC_API_KEY

bun run typecheck && bun run check   # no key needed

# Every bundled thesis fixture against current registry evidence
bun run demo

# One fixture; optionally with a historical evidence horizon
bun run demo dupi-eoe
bun run demo dupi-eoe 2018-01-01

# Backtest: predictions vs. what completed trials actually did (no key needed)
bun run backtest
bun run backtest NCT03633617 NCT04394351
bun run backtest --condition "Eosinophilic Esophagitis" 10
```

## Validation

- **Leak-free retrospective:** with the evidence horizon rolled back to
  2018-01-01 (registration dates, completion dates, competition era, and
  failed-precedent citations all horizon-filtered), the model scores
  dupilumab-in-eosinophilic-esophagitis **100/100** — a drug approved for
  that indication in **2022**. The one open channel is documented: the
  model-based eligibility read cannot have its knowledge sealed to 2018.
- **Backtest harness:** predicted enrolling-months vs. reality for completed
  trials, with per-trial leak-free horizons. It has honestly *rejected* one
  proposed model improvement (√-dilution site scaling) when fresh data showed
  it helps one disease and harms another; the variants remain as labeled
  EXPERIMENT columns.
- **The registry agrees on the failure mode:** real trials in the fixture
  indication were terminated for *"inability to complete enrollment due to
  difficulty in finding subjects"* (NCT01458418) and *"lack of recruitment"*
  (NCT02881372) — precisely what this engine predicts.

## Files

```
managed/trial-recruitment-forecaster/
  thesis.ts          IndicationThesis — the input contract (zod)
  ctgov.ts           ClinicalTrials.gov API v2 client (asOf horizons, endpoint-window parsing)
  recruitability.ts  the engine (model above + counterfactual search)
  demo.ts            runnable demo over the fixtures
  backtest.ts        validation harness
  fixtures/          4 theses, one per failure mode, each with a whyInSet rationale
  NEXT.md            living state-of-play: model, results, ranked limitations
lib/                 minimal runtime (Anthropic client + credential hygiene)
```

## Honesty requirement

Every number this engine emits is **simulated**, and the field names say so
(`simulatedMonthsToEnroll`, `simulatedMonthsRange`). Provenance fields
(`poweringBasis`, `sitesBasis`, `why`) state where each factor came from.
This output looks authoritative and is therefore easy to misread as
validated — keep the labels in any UI built on top of it.

## Provenance

Extracted from the [LABrador](https://github.com/Abhishekjani2509/LABrador)
hackathon workspace (GO Hackathon, Track A), where this engine is station 5 of
a seven-station pipeline and where its cross-node adapters, glassbox tracing,
and full development history live. Canonical pipeline development continues
there; this repository is the standalone clinical-simulation component.

MIT — see [LICENSE](./LICENSE).
