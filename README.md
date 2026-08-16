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


## Input → Processing → Output (the JSON contract)

**Input — an `IndicationThesis` JSON** (schema: `thesis.ts`; examples: `fixtures/theses.json`).
The bundled arthritis case `irak4-ra-sourced` is the first fixture with **sourced
epidemiology**: its `prevalenceInDisease: 0.62` is the seropositive fraction of
incident RA from a population-based US cohort (doi:10.1002/acr.80009) — the full
cited record pack (prevalence, incidence, seropositive and MTX-IR fractions,
with every DOI and definitional trap) lives in `fixtures/epi/rheumatoid-arthritis.json`.

```jsonc
// org dialect (snake_case) — schemas/input.schema.json; the boundary also
// accepts the internal camelCase shape (thesis.ts) and translates.
{
  "id": "irak4-ra-sourced",
  "asset":   { "name": "IRAK4 inhibitor (small molecule)", "modality": "small_molecule" },
  "target":  { "symbol": "IRAK4", "direction": "inhibit", "uniprot_accession": "Q9NWZ3" },
  "disease": { "name": "rheumatoid arthritis" },
  "biomarker_population": {
    "marker": "seropositive RA (RF and/or anti-CCP positive)",
    "prevalence_in_disease": 0.62,      // SOURCED: doi:10.1002/acr.80009
    "assay_available": true
  },
  "endpoint": { "name": "ACR20 response at week 12", "type": "binary", "expected_effect_size": 0.35 },
  "mechanism": "…", "evidence": [ /* cited rows */ ], "uncertainty": 0.45,
  "as_of_date": null                    // evidence horizon for hindcasting
}
```

**Processing** — `bun run simulate <fixture-id | thesis.json> [--as-of YYYY-MM-DD] [--out file]`
pulls live ClinicalTrials.gov precedent for the disease, computes the model
above (velocity → narrowing → eligibility via a Claude read of real I/E prose →
competition → powering), and runs the counterfactual search.

Machine-readable contracts (org convention, JSON Schema 2020-12, cross-checked
against the committed fixtures and a real run): [`schemas/input.schema.json`](./schemas/input.schema.json)
and [`schemas/output.schema.json`](./schemas/output.schema.json), with the live
example instance in `schemas/examples/`.

**Output — a `RecruitabilityResult` JSON** on stdout (type: `recruitability.ts`).
Real output from the bundled arthritis request (live run, 2026-08-16 — committed at `schemas/examples/`):

```jsonc
// org dialect — schemas/output.schema.json: all 18 keys always present
// (null when unretrieved), the request echoed verbatim in `input`.
{
  "input": { "id": "irak4-ra-sourced", "as_of_date": null, "…": "verbatim echo" },
  "simulated_months_to_enroll": 455,       // named simulated on purpose
  "simulated_months_range": [93, 1173],
  "score": 0,                               // 0..1 recruitability — NOT probability of approval
  "required_n": 340,  "sites": 85,  "sites_basis": "precedent",
  "powering_basis": "effect size d=0.35",
  "screens_per_enrollee": 4,
  "eligibility": { "multiplier": 0.4, "cited_trials": ["NCT01061736", "…"], "drivers": ["…"] },
  "evidence": { "competing_trials": 189, "precedent_trials": ["NCT01061736", "…"] },
  "failed_precedents": [ { "nct_id": "NCT02390700", "why_stopped": "Business decision based on lack of enrollment…" } ],
  "counterfactual": { "achieves": "none", "change": "No biomarker relaxation works…" },
  "phase3_median_n": null, "precedent_median_n": 120, "waterfall_delta": -12,
  "as_of_date": null, "why": "…every factor with its stated basis…"
}
```

That verdict is the model being honest, not broken: rheumatoid arthritis is an
extremely crowded indication (189 concurrently recruiting trials here), where
the linear competition penalty is a known, self-flagged model limit (see
NEXT.md) — and the registry's own record agrees with the failure mode (a real
RA trial above stopped for "lack of enrollment").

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
