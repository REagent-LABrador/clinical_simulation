/**
 * Regression tests for the interpretability builder: deterministic mapping
 * from the authoritative engine result (no recomputation), stable feasibility
 * bucketing on the engine's own 18/48-month thresholds, null-not-zero for
 * unknowns, heuristic-not-probability labeling, and reference integrity.
 *
 * Engine results here are fixtures modeled on the committed real-run examples
 * (schemas/examples/*.result.json); no network, no key.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { echoInput, fromOrgRequest, toOrgOutput } from "./boundary.ts";
import {
  buildInterpretability,
  feasibilityFromMonths,
} from "./interpretability.ts";
import { interpretabilityViolations } from "./interpretability-invariants.ts";
import type { RecruitabilityResult } from "./recruitability.ts";

const schemasDir = join(import.meta.dir, "../../schemas");
const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

const interpretabilitySchema = readJson(
  join(schemasDir, "interpretability.schema.json")
);
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateInterpretability = ajv.compile(interpretabilitySchema);

const dupiRequest = readJson(
  join(schemasDir, "examples", "dupi-eoe-2018-hindcast.request.json")
);
const irak4Request = readJson(
  join(schemasDir, "examples", "irak4-ra-sourced.request.json")
);

function orgInput(request: Record<string, unknown>) {
  const req = fromOrgRequest(request);
  return echoInput(req.thesis, req.asOf);
}

/** Engine result mirroring the committed dupi-eoe 2018 hindcast (comfortable). */
function dupiResult(): RecruitabilityResult {
  return {
    asOf: "2018-01-01",
    counterfactual: undefined,
    eligibility: {
      citedTrials: ["NCT02227836", "NCT02353078", "NCT00895817"],
      drivers: [
        "exclusion of conditions associated with esophageal eosinophilia",
        "requirement for persistent symptoms after PPI trial",
      ],
      multiplier: 0.6,
      reasoning:
        "Comorbid eosinophilic conditions, PPI-response requirements and age restrictions exclude roughly 40% of biomarker-positive patients.",
    },
    evidence: {
      competingTrials: 20,
      precedentTrials: ["NCT02227836", "NCT00961233", "NCT02038894"],
    },
    failedPrecedents: [
      {
        nctId: "NCT01458418",
        whyStopped:
          "Inability to complete enrollment due to difficulty in finding subjects",
      },
    ],
    model: {
      baseVelocity: 0.8,
      competitionPenalty: 1 / (1 + 0.08 * 20),
      completedRegisteredTotal: 39,
      effectiveVelocity: 0.8 * 0.51 * (1 / (1 + 0.08 * 20)),
      eligibilityBasis: "llm_median",
      highVelocity: 1.6,
      lowVelocity: 0.35,
      narrowing: 0.51,
      narrowingFloorApplied: false,
      phase3FloorApplied: true,
      phase3PrecedentCount: 5,
      precedentCount: 39,
      requiredNBase: 65,
      requiredNBasis: "effect_size_formula",
      velocityBasis: "precedent",
      velocityRangeBasis: "interquartile",
      velocitySampleCount: 39,
    },
    phase3MedianN: 88,
    poweringBasis:
      "phase-3 precedent median (5 trials) floors the effect size d=0.8 estimate of 65",
    precedentMedianN: 30,
    requiredN: 88,
    score: 1,
    screensPerEnrollee: 2,
    simulatedMonthsRange: [8, 35],
    simulatedMonthsToEnroll: 15,
    sites: 40,
    sitesBasis: "precedent",
    waterfallDelta: 12,
    why: "88 patients at 40 sites; precedent velocity 0.80 pt/site/mo across 39 completed trials.",
  };
}

/** Engine result mirroring the committed irak4-ra kill (infeasible). */
function irak4Result(): RecruitabilityResult {
  return {
    asOf: undefined,
    counterfactual: {
      achieves: "none",
      change:
        "No biomarker relaxation works: even all-comers (100%) predicts 282 months at 85 sites. The binding constraints are elsewhere — N=340 against 189 competing trials.",
      simulatedMonthsAfter: 282,
    },
    eligibility: {
      citedTrials: ["NCT01061736", "NCT00810836"],
      drivers: [
        "active disease thresholds exclude low-activity seropositive patients",
        "prior biologic exposure exclusions",
      ],
      multiplier: 0.35,
      reasoning:
        "Strict active-disease thresholds and background-therapy requirements screen out a majority of seropositive patients.",
    },
    evidence: {
      competingTrials: 189,
      precedentTrials: ["NCT01061736", "NCT00810836", "NCT01416493"],
    },
    failedPrecedents: [
      {
        nctId: "NCT02390700",
        whyStopped: "Business decision based on lack of enrollment",
      },
    ],
    model: {
      baseVelocity: 0.65,
      competitionPenalty: 1 / (1 + 0.08 * 189),
      completedRegisteredTotal: 2268,
      effectiveVelocity: 0.65 * 0.217 * (1 / (1 + 0.08 * 189)),
      eligibilityBasis: "llm_median",
      highVelocity: 2.5,
      lowVelocity: 0.25,
      narrowing: 0.217,
      narrowingFloorApplied: false,
      phase3FloorApplied: false,
      phase3PrecedentCount: 42,
      precedentCount: 196,
      requiredNBase: 340,
      requiredNBasis: "effect_size_formula",
      velocityBasis: "precedent",
      velocityRangeBasis: "interquartile",
      velocitySampleCount: 196,
    },
    phase3MedianN: 269,
    poweringBasis: "effect size d=0.35",
    precedentMedianN: 98.5,
    requiredN: 340,
    score: 0,
    screensPerEnrollee: 5,
    simulatedMonthsRange: [93, 1172],
    simulatedMonthsToEnroll: 455,
    sites: 85,
    sitesBasis: "precedent",
    waterfallDelta: -12,
    why: "340 patients at 85 sites; 189 interventional trials competing.",
  };
}

const dupiInterp = () =>
  buildInterpretability(dupiResult(), orgInput(dupiRequest));
const irak4Interp = () =>
  buildInterpretability(irak4Result(), orgInput(irak4Request));

describe("feasibility bucketing (mirrors the engine's 18/48-month thresholds)", () => {
  test("maps months to the stable result vocabulary", () => {
    expect(feasibilityFromMonths(15)).toBe("FEASIBLE");
    expect(feasibilityFromMonths(18)).toBe("FEASIBLE");
    expect(feasibilityFromMonths(19)).toBe("FEASIBLE_WITH_RISK");
    expect(feasibilityFromMonths(30)).toBe("FEASIBLE_WITH_RISK");
    expect(feasibilityFromMonths(47)).toBe("FEASIBLE_WITH_RISK");
    expect(feasibilityFromMonths(48)).toBe("INFEASIBLE_TRIAL_DESIGN");
    expect(feasibilityFromMonths(455)).toBe("INFEASIBLE_TRIAL_DESIGN");
  });
});

describe("org output boundary", () => {
  test("successful output contains interpretability among all 19 keys", () => {
    const payload = toOrgOutput(dupiResult(), orgInput(dupiRequest));
    expect(Object.keys(payload).sort()).toEqual([
      "as_of_date",
      "counterfactual",
      "eligibility",
      "evidence",
      "failed_precedents",
      "input",
      "interpretability",
      "phase3_median_n",
      "powering_basis",
      "precedent_median_n",
      "required_n",
      "score",
      "screens_per_enrollee",
      "simulated_months_range",
      "simulated_months_to_enroll",
      "sites",
      "sites_basis",
      "waterfall_delta",
      "why",
    ]);
  });

  test("domain-abstaining (infeasible) output also carries interpretability", () => {
    const payload = toOrgOutput(irak4Result(), orgInput(irak4Request));
    const block = payload.interpretability;
    expect(block.headline.result).toBe("INFEASIBLE_TRIAL_DESIGN");
  });

  test("existing output fields are preserved verbatim", () => {
    const payload = toOrgOutput(irak4Result(), orgInput(irak4Request));
    expect(payload.simulated_months_to_enroll).toBe(455);
    expect(payload.score).toBe(0);
    expect(payload.powering_basis).toBe("effect size d=0.35");
    expect(payload.counterfactual).toEqual({
      achieves: "none",
      change: irak4Result().counterfactual?.change ?? "",
      simulated_months_after: 282,
    });
  });
});

describe("builder output conforms to the shared contract", () => {
  for (const [name, build] of [
    ["dupi-eoe (feasible)", dupiInterp],
    ["irak4-ra (infeasible)", irak4Interp],
  ] as const) {
    test(`${name}: validates against interpretability.schema.json`, () => {
      const block = build();
      const ok = validateInterpretability(block);
      expect(ok, JSON.stringify(validateInterpretability.errors, null, 2)).toBe(
        true
      );
    });

    test(`${name}: IDs unique, references resolve, units present, strict JSON`, () => {
      expect(interpretabilityViolations(build())).toEqual([]);
    });

    test(`${name}: deterministic (same input, byte-identical output)`, () => {
      expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
    });
  }
});

describe("headline", () => {
  test("feasible run: FEASIBLE, SUPPORTED, observed+inferred+modeled basis", () => {
    const h = dupiInterp().headline;
    expect(h.result).toBe("FEASIBLE");
    expect(h.status).toBe("SUPPORTED");
    expect(h.basis).toEqual(["OBSERVED", "INFERRED", "MODELED"]);
    expect(h.plain_language.length).toBeGreaterThan(0);
  });

  test("infeasible run: INFEASIBLE_TRIAL_DESIGN with supported basis", () => {
    const h = irak4Interp().headline;
    expect(h.result).toBe("INFEASIBLE_TRIAL_DESIGN");
    expect(h.status).toBe("SUPPORTED");
  });

  test("borderline run: FEASIBLE_WITH_RISK and QUALIFIED", () => {
    const result = dupiResult();
    result.simulatedMonthsToEnroll = 30;
    result.score = 0.6;
    const h = buildInterpretability(result, orgInput(dupiRequest)).headline;
    expect(h.result).toBe("FEASIBLE_WITH_RISK");
    expect(h.status).toBe("QUALIFIED");
  });
});

describe("metrics", () => {
  test("every numeric metric carries a unit", () => {
    for (const metric of dupiInterp().metrics) {
      expect(metric.unit.length).toBeGreaterThan(0);
    }
  });

  test("months metric is negative-direction with month units", () => {
    const metric = dupiInterp().metrics.find(
      (m) => m.id === "metric.simulated_months_to_enroll"
    );
    expect(metric?.value).toBe(15);
    expect(metric?.unit).toBe("months");
    expect(metric?.direction).toBe("negative");
  });

  test("score metric is labeled heuristic, never a probability", () => {
    const metric = dupiInterp().metrics.find(
      (m) => m.id === "metric.recruitability_score"
    );
    expect(metric?.unit).toBe("score");
    expect(metric?.meaning.toLowerCase()).toContain("heuristic");
    expect(metric?.meaning.toLowerCase()).toContain("not a probability");
  });

  test("unknown values stay null (never 0) and produce a limitation", () => {
    const result = dupiResult();
    result.phase3MedianN = undefined;
    result.precedentMedianN = undefined;
    result.model.phase3PrecedentCount = 0;
    result.model.phase3FloorApplied = false;
    const block = buildInterpretability(result, orgInput(dupiRequest));

    const phase3 = block.metrics.find((m) => m.id === "metric.phase3_median_n");
    const precedent = block.metrics.find(
      (m) => m.id === "metric.precedent_median_n"
    );
    expect(phase3?.value).toBeNull();
    expect(precedent?.value).toBeNull();
    expect(
      block.limitations.some((l) => l.field_path === "output.phase3_median_n")
    ).toBe(true);
    expect(
      block.limitations.some(
        (l) => l.field_path === "output.precedent_median_n"
      )
    ).toBe(true);
    expect(interpretabilityViolations(block)).toEqual([]);
  });
});

describe("steps", () => {
  test("emits the required derivation steps in execution order", () => {
    const ids = dupiInterp().steps.map((s) => s.id);
    const required = [
      "step.eligibility",
      "step.screening_burden",
      "step.sample_size",
      "step.powering",
      "step.site_count",
      "step.enrollment_duration",
    ];
    for (const id of required) {
      expect(ids).toContain(id);
    }
    const positions = required.map((id) => ids.indexOf(id));
    expect(
      positions.every((p, i) => i === 0 || p > (positions[i - 1] ?? -1))
    ).toBe(true);
  });

  test("enrollment duration step exposes the closed-form formula and inputs", () => {
    const step = dupiInterp().steps.find(
      (s) => s.id === "step.enrollment_duration"
    );
    expect(step?.formula).toContain("required_n");
    expect(step?.result.value).toBe(15);
    expect(step?.result.unit).toBe("months");
    expect(step?.inputs.length).toBeGreaterThan(0);
  });
});

describe("assumptions and constants", () => {
  test("all model constants and thresholds are emitted with units", () => {
    const byId = new Map(dupiInterp().assumptions.map((a) => [a.id, a]));
    const expected: [string, number][] = [
      ["assumption.competition_share", 0.08],
      ["assumption.narrowing_floor", 0.1],
      ["assumption.good_months", 18],
      ["assumption.infeasible_months", 48],
      ["assumption.dropout_inflation", 1.3],
      ["assumption.default_sites", 40],
      ["assumption.max_sites", 250],
      ["assumption.fallback_velocity", 0.5],
    ];
    for (const [id, value] of expected) {
      const assumption = byId.get(id);
      expect(assumption?.value).toBe(value);
      expect(assumption?.unit ?? "").not.toBe("");
    }
  });

  test("prevalence and eligibility multiplier are declared assumptions", () => {
    const byId = new Map(dupiInterp().assumptions.map((a) => [a.id, a]));
    expect(byId.get("assumption.prevalence_in_disease")?.value).toBe(0.85);
    expect(byId.get("assumption.eligibility_multiplier")?.value).toBe(0.6);
    expect(byId.get("assumption.eligibility_multiplier")?.synthetic).toBe(
      false
    );
  });
});

describe("evidence", () => {
  test("precedent NCT ids become evidence with registry URLs", () => {
    const block = dupiInterp();
    const precedent = block.evidence.find(
      (e) => e.id === "evidence.precedent.NCT02227836"
    );
    expect(precedent?.source_url).toBe(
      "https://clinicaltrials.gov/study/NCT02227836"
    );
    expect(precedent?.source_type).toBe("trial");
    expect(precedent?.synthetic).toBe(false);
  });

  test("failed precedents are preserved with the registry reason as quote", () => {
    const failed = dupiInterp().evidence.find(
      (e) => e.id === "evidence.failed.NCT01458418"
    );
    expect(failed?.quote).toBe(
      "Inability to complete enrollment due to difficulty in finding subjects"
    );
  });

  test("thesis-supplied evidence is mapped with derived DOI URL and graded from strength", () => {
    const thesisEvidence = irak4Interp().evidence.find((e) =>
      e.id.startsWith("evidence.thesis.")
    );
    expect(thesisEvidence?.source_id).toBe("doi:10.1002/acr.80009");
    expect(thesisEvidence?.source_url).toBe(
      "https://doi.org/10.1002/acr.80009"
    );
    expect(thesisEvidence?.grade).toBe("HIGH");
  });

  test("eligibility metrics/steps link to the cited criteria trials", () => {
    const block = dupiInterp();
    const step = block.steps.find((s) => s.id === "step.eligibility");
    expect(step?.evidence_ids).toContain("evidence.criteria.NCT02227836");
  });
});

describe("uncertainty", () => {
  test("range is labeled a velocity-percentile scenario band, not a CI", () => {
    const u = dupiInterp().uncertainty;
    expect(u.method.toLowerCase()).toContain("scenario");
    expect(u.intervals).toHaveLength(1);
    const [interval] = u.intervals;
    expect(interval?.metric_id).toBe("metric.simulated_months_to_enroll");
    expect(interval?.low).toBe(8);
    expect(interval?.central).toBe(15);
    expect(interval?.high).toBe(35);
    expect(interval?.confidence_level).toBeNull();
    expect(u.seed).toBeNull();
    expect(u.draws).toBeNull();
    expect(u.limitations.length).toBeGreaterThan(0);
  });
});

describe("limitations and abstention structure", () => {
  test("simulated-not-observed, launch-delay and heuristic-score caveats always present", () => {
    const codes = dupiInterp().limitations.map((l) => l.code);
    expect(codes).toContain("SIMULATED_NOT_OBSERVED");
    expect(codes).toContain("ENROLLMENT_DURATION_NOT_LAUNCH_DELAY");
    expect(codes).toContain("SCORE_IS_HEURISTIC");
    expect(codes).toContain("ELIGIBILITY_IS_LLM_JUDGMENT");
  });

  test("fallbacks are flagged and mark the run SYNTHETIC + QUALIFIED", () => {
    const result = dupiResult();
    result.model.velocityBasis = "fallback";
    result.model.baseVelocity = 0.5;
    result.model.eligibilityBasis = "assumed_neutral";
    result.eligibility.multiplier = 0.5;
    result.eligibility.reasoning =
      "All eligibility samples failed; assumed neutral.";
    const block = buildInterpretability(result, orgInput(dupiRequest));
    const codes = block.limitations.map((l) => l.code);
    expect(codes).toContain("VELOCITY_FALLBACK_APPLIED");
    expect(codes).toContain("ELIGIBILITY_ASSUMED_NEUTRAL");
    expect(block.headline.basis).toContain("SYNTHETIC");
    expect(block.headline.status).toBe("QUALIFIED");
    const eligibility = block.assumptions.find(
      (a) => a.id === "assumption.eligibility_multiplier"
    );
    expect(eligibility?.synthetic).toBe(true);
    expect(interpretabilityViolations(block)).toEqual([]);
  });

  test("crowded-indication competition penalty self-flags as uncalibrated", () => {
    const codes = irak4Interp().limitations.map((l) => l.code);
    expect(codes).toContain("COMPETITION_PENALTY_UNCALIBRATED");
  });
});

describe("counterfactuals", () => {
  test("engine counterfactual is preserved verbatim", () => {
    const block = irak4Interp();
    expect(block.counterfactuals).toHaveLength(1);
    expect(block.counterfactuals[0]?.change).toBe(
      irak4Result().counterfactual?.change ?? ""
    );
    expect(block.counterfactuals[0]?.result).toContain("282");
  });

  test("comfortable design: empty counterfactuals plus explaining limitation", () => {
    const block = dupiInterp();
    expect(block.counterfactuals).toEqual([]);
    expect(
      block.limitations.some((l) => l.code === "COUNTERFACTUAL_NOT_APPLICABLE")
    ).toBe(true);
  });
});
