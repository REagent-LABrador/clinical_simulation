/**
 * interpretability.ts — the shared LABrador interpretability contract
 * (schemas/interpretability.schema.json) for this module, built
 * deterministically from the authoritative engine result.
 *
 * NOTHING here is recomputed: every value is mapped from
 * RecruitabilityResult — including its `model` block of exposed
 * intermediates — and from the verbatim org input echo. The builder only
 * formats, links, and labels. It has no network, no clock, no randomness:
 * the same (result, input) pair always yields byte-identical output.
 */
import pkg from "../../package.json" with { type: "json" };
import {
  COMPETITION_SHARE,
  DEFAULT_REQUIRED_N,
  DEFAULT_SITES,
  DROPOUT_INFLATION,
  ELIGIBILITY_MODEL,
  ELIGIBILITY_SAMPLES,
  FALLBACK_VELOCITY,
  GOOD_MONTHS,
  HORIZON_COMPETITION_PAGE_SIZE,
  INFEASIBLE_MONTHS,
  MAX_SITES,
  NARROWING_FLOOR,
  POWERING_CONSTANT,
  PRECEDENT_PAGE_SIZE,
  type RecruitabilityResult,
  SEARCH_PAGE_SIZE,
  WATERFALL_SCALE,
} from "./recruitability.ts";

/** Version of the shared interpretability contract this builder emits. */
export const INTERPRETABILITY_SCHEMA_VERSION = "1.0.0";

/**
 * Above this many concurrent competitors the linear competition penalty is
 * outside anything the backtest calibrated (~190 was the observed extreme);
 * the run self-flags and the month count reads as a design-failure signal.
 */
const COMPETITION_CALIBRATION_LIMIT = 100;

export type Feasibility =
  | "FEASIBLE"
  | "FEASIBLE_WITH_RISK"
  | "INFEASIBLE_TRIAL_DESIGN";

type HeadlineBasis = "OBSERVED" | "INFERRED" | "MODELED" | "SYNTHETIC";
type Grade = "HIGH" | "MODERATE" | "LOW" | "UNSUPPORTED";

/** The org-dialect verbatim input echo (snake_case), as emitted in `input`. */
export type OrgEchoedInput = {
  as_of_date: string | null;
  asset: { modality: string; name: string; sponsor?: string };
  biomarker_population: {
    assay_available: boolean;
    marker: string;
    prevalence_in_disease: number;
  };
  disease: { name: string; subtype?: string };
  endpoint: { expected_effect_size?: number; name: string; type: string };
  evidence: {
    claim: string;
    direction: "supports" | "contradicts" | "no_effect";
    source: string;
    source_type: "trial" | "publication" | "database" | "simulation";
    strength: number;
  }[];
  id: string;
  mechanism: string;
  mechanism_hypothesis: string | null;
  target: { direction: string; symbol: string; uniprot_accession?: string };
  tissue: string | null;
  uncertainty: number | null;
};

export type InterpretabilityMetric = {
  assumption_ids: string[];
  direction: "positive" | "negative" | "neutral" | "mixed" | "unknown";
  display: string;
  evidence_ids: string[];
  id: string;
  label: string;
  meaning: string;
  unit: string;
  value: number | null;
};

type ValuedRef = {
  path: string;
  unit: string | null;
  value: number | string | boolean | null;
};

export type InterpretabilityStep = {
  assumption_ids: string[];
  evidence_ids: string[];
  formula: string | null;
  id: string;
  inputs: ValuedRef[];
  label: string;
  method: string;
  result: { unit: string | null; value: number | string | boolean | null };
};

export type InterpretabilityEvidence = {
  claim: string;
  grade: Grade;
  id: string;
  locator: string | null;
  quote: string | null;
  source_id: string;
  source_type:
    | "trial"
    | "publication"
    | "database"
    | "registry"
    | "simulation"
    | "other";
  source_url: string | null;
  synthetic: boolean;
};

export type InterpretabilityAssumption = {
  basis: string;
  id: string;
  path: string;
  synthetic: boolean;
  unit: string | null;
  value: number | string | boolean | null;
};

export type InterpretabilityLimitation = {
  code: string;
  field_path: string | null;
  message: string;
  severity: "INFO" | "WARNING" | "ERROR";
};

export type Interpretability = {
  assumptions: InterpretabilityAssumption[];
  counterfactuals: { change: string; meaning: string; result: string }[];
  evidence: InterpretabilityEvidence[];
  extensions: Record<string, unknown>;
  headline: {
    basis: HeadlineBasis[];
    plain_language: string;
    result: Feasibility;
    status:
      | "SUPPORTED"
      | "QUALIFIED"
      | "INCONCLUSIVE"
      | "FAILED"
      | "NOT_APPLICABLE";
    title: string;
  };
  limitations: InterpretabilityLimitation[];
  lineage: {
    input_paths: string[];
    output_path: string;
    transformation: string;
  }[];
  metrics: InterpretabilityMetric[];
  schema_version: string;
  steps: InterpretabilityStep[];
  uncertainty: {
    draws: number | null;
    intervals: {
      central: number;
      confidence_level: number | null;
      high: number;
      low: number;
      metric_id: string;
      unit: string;
    }[];
    limitations: string[];
    method: string;
    seed: number | string | null;
  };
};

/**
 * The stable feasibility verdict, bucketed from the SAME thresholds that
 * define `score` (1 at ≤ GOOD_MONTHS, 0 at ≥ INFEASIBLE_MONTHS): this is a
 * relabeling of an existing computed value, never a second model.
 */
export function feasibilityFromMonths(months: number): Feasibility {
  if (months <= GOOD_MONTHS) {
    return "FEASIBLE";
  }
  if (months >= INFEASIBLE_MONTHS) {
    return "INFEASIBLE_TRIAL_DESIGN";
  }
  return "FEASIBLE_WITH_RISK";
}

const fmt = (n: number): string =>
  Number.isInteger(n) ? String(n) : n.toFixed(2);

const DOI_SOURCE = /^doi:\s*(.+)$/i;
const NCT_SOURCE = /^(NCT\d+)$/i;
const PMID_SOURCE = /^pmid:?\s*(\d+)$/i;
const URL_SOURCE = /^https?:\/\//;
const NON_ID_CHARS = /[^A-Za-z0-9]+/g;
const EDGE_UNDERSCORES = /^_+|_+$/g;

/** Mechanical URL derivation from a real identifier; null when unknown. */
function sourceUrl(source: string): string | null {
  const doi = DOI_SOURCE.exec(source);
  if (doi?.[1]) {
    return `https://doi.org/${doi[1]}`;
  }
  const nct = NCT_SOURCE.exec(source);
  if (nct?.[1]) {
    return `https://clinicaltrials.gov/study/${nct[1].toUpperCase()}`;
  }
  const pmid = PMID_SOURCE.exec(source);
  if (pmid?.[1]) {
    return `https://pubmed.ncbi.nlm.nih.gov/${pmid[1]}/`;
  }
  return URL_SOURCE.test(source) ? source : null;
}

/**
 * Documented recoding of the thesis's 0–1 evidence strength (0 = anecdote,
 * 1 = randomised human outcome data) onto the contract's grade vocabulary.
 */
function gradeFromStrength(strength: number): Grade {
  if (strength >= 0.7) {
    return "HIGH";
  }
  if (strength >= 0.4) {
    return "MODERATE";
  }
  return "LOW";
}

function sanitizeIdPart(raw: string): string {
  const cleaned = raw.replace(NON_ID_CHARS, "_").replace(EDGE_UNDERSCORES, "");
  return cleaned.length > 0 ? cleaned : "unnamed";
}

const ctgovUrl = (nctId: string): string =>
  `https://clinicaltrials.gov/study/${nctId}`;

function buildEvidence(
  result: RecruitabilityResult,
  input: OrgEchoedInput
): InterpretabilityEvidence[] {
  const { model } = result;
  const disease = input.disease.name;
  const asOf = input.as_of_date;

  const precedent = result.evidence.precedentTrials.map((nctId) => ({
    claim: `Completed interventional precedent trial in ${disease}; part of the pool anchoring observed enrollment velocity, precedent N, and site counts.`,
    grade: "MODERATE" as const,
    id: `evidence.precedent.${nctId}`,
    locator:
      "registry fields: enrollment, locations, start/primary-completion dates",
    quote: null,
    source_id: nctId,
    source_type: "trial" as const,
    source_url: ctgovUrl(nctId),
    synthetic: false,
  }));

  const criteria = result.eligibility.citedTrials.map((nctId) => ({
    claim: `Published inclusion/exclusion criteria for a real ${disease} trial; the eligibility pass-rate estimate rests on this prose.`,
    grade: "MODERATE" as const,
    id: `evidence.criteria.${nctId}`,
    locator: "registry field: eligibilityCriteria",
    quote: null,
    source_id: nctId,
    source_type: "trial" as const,
    source_url: ctgovUrl(nctId),
    synthetic: false,
  }));

  const failed = result.failedPrecedents.map((f) => ({
    claim: `Terminated/withdrawn trial in ${disease}; the registry states why it stopped.`,
    grade: "HIGH" as const,
    id: `evidence.failed.${f.nctId}`,
    locator: "registry field: whyStopped",
    quote: f.whyStopped,
    source_id: f.nctId,
    source_type: "trial" as const,
    source_url: ctgovUrl(f.nctId),
    synthetic: false,
  }));

  const sampledNote =
    model.completedRegisteredTotal > model.precedentCount
      ? ` (page sampled from ${model.completedRegisteredTotal} registered)`
      : "";
  const completedSearch: InterpretabilityEvidence = {
    claim: `${model.precedentCount} completed interventional precedent trials in ${disease}${sampledNote} back the velocity, N, and site anchors.`,
    grade: "MODERATE",
    id: "evidence.registry.completed_search",
    locator: null,
    quote: null,
    source_id: `clinicaltrials.gov/api/v2 query.cond="${disease}" status=COMPLETED pageSize=${PRECEDENT_PAGE_SIZE}${asOf ? ` firstPosted<=${asOf}` : ""}`,
    source_type: "registry",
    source_url: null,
    synthetic: false,
  };
  const competingQuery = asOf
    ? `clinicaltrials.gov/api/v2 query.cond="${disease}" firstPosted<=${asOf} pageSize=${HORIZON_COMPETITION_PAGE_SIZE}, interventional and started<=${asOf}<primary completion`
    : `clinicaltrials.gov/api/v2 query.cond="${disease}" status=RECRUITING pageSize=${SEARCH_PAGE_SIZE}, interventional only`;
  const competingSearch: InterpretabilityEvidence = {
    claim: `~${result.evidence.competingTrials} interventional trials actively recruiting ${disease}${asOf ? " at the evidence horizon" : ""} (page-scaled registry count) compete for the same patients.`,
    grade: "MODERATE",
    id: "evidence.registry.competing_search",
    locator: null,
    quote: null,
    source_id: competingQuery,
    source_type: "registry",
    source_url: null,
    synthetic: false,
  };

  const thesis: InterpretabilityEvidence[] = [];
  const usedIds = new Set<string>();
  for (const item of input.evidence) {
    const base = `evidence.thesis.${sanitizeIdPart(item.source)}`;
    let id = base;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${base}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    let prefix = "";
    if (item.direction === "contradicts") {
      prefix = "Contradicting evidence: ";
    } else if (item.direction === "no_effect") {
      prefix = "Null result: ";
    }
    thesis.push({
      claim: `${prefix}${item.claim}`,
      grade: gradeFromStrength(item.strength),
      id,
      locator: null,
      quote: null,
      source_id: item.source,
      source_type: item.source_type,
      source_url: sourceUrl(item.source),
      synthetic: false,
    });
  }

  return [
    completedSearch,
    competingSearch,
    ...precedent,
    ...criteria,
    ...failed,
    ...thesis,
  ];
}

function buildAssumptions(
  result: RecruitabilityResult,
  input: OrgEchoedInput
): InterpretabilityAssumption[] {
  const { model } = result;
  const disease = input.disease.name;
  const { marker } = input.biomarker_population;
  const d = input.endpoint.expected_effect_size;

  const assumptions: InterpretabilityAssumption[] = [
    {
      basis: `Share of ${disease} patients carrying "${marker}" — supplied by the thesis and echoed verbatim, never inferred by this module${input.evidence.length > 0 ? "; thesis-supplied evidence entries are linked from the narrowing step" : ""}.`,
      id: "assumption.prevalence_in_disease",
      path: "input.biomarker_population.prevalence_in_disease",
      synthetic: false,
      unit: "fraction",
      value: input.biomarker_population.prevalence_in_disease,
    },
    {
      basis: `${result.eligibility.reasoning} ${
        model.eligibilityBasis === "llm_median"
          ? `Median of ${ELIGIBILITY_SAMPLES} language-model reads of real precedent I/E prose — a judgement, not arithmetic; treat as ASSUMED-grade.`
          : "Assumed neutral default — no language-model judgement was available."
      }`,
      id: "assumption.eligibility_multiplier",
      path: "output.eligibility.multiplier",
      synthetic: model.eligibilityBasis === "assumed_neutral",
      unit: "fraction",
      value: result.eligibility.multiplier,
    },
  ];
  if (d !== undefined) {
    assumptions.push({
      basis:
        "Thesis-predicted standardized effect size for the primary endpoint; drives the two-arm powering formula.",
      id: "assumption.effect_size",
      path: "input.endpoint.expected_effect_size",
      synthetic: false,
      unit: "Cohen's d",
      value: d,
    });
  }
  if (result.sitesBasis === "input") {
    assumptions.push({
      basis: "Caller-supplied site count; precedent was not consulted.",
      id: "assumption.sites_input",
      path: "output.sites",
      synthetic: false,
      unit: "sites",
      value: result.sites,
    });
  }

  assumptions.push(
    {
      basis:
        "Each concurrently recruiting competitor takes this share of the patient pool: penalty = 1 / (1 + share × competitors).",
      id: "assumption.competition_share",
      path: "model.constants.competition_share",
      synthetic: false,
      unit: "fraction",
      value: COMPETITION_SHARE,
    },
    {
      basis:
        "Below this, sites pre-screen for the marker instead of waiting on clinic flow, so velocity narrowing saturates; the residual low-prevalence cost is reported as screens per enrollee, never hidden.",
      id: "assumption.narrowing_floor",
      path: "model.constants.narrowing_floor",
      synthetic: false,
      unit: "fraction",
      value: NARROWING_FLOOR,
    },
    {
      basis:
        "At or under this many simulated months a design enrols comfortably (score 1, FEASIBLE).",
      id: "assumption.good_months",
      path: "model.constants.good_months",
      synthetic: false,
      unit: "months",
      value: GOOD_MONTHS,
    },
    {
      basis:
        "At or beyond this many simulated months a sponsor treats enrolment as infeasible (score 0, INFEASIBLE_TRIAL_DESIGN).",
      id: "assumption.infeasible_months",
      path: "model.constants.infeasible_months",
      synthetic: false,
      unit: "months",
      value: INFEASIBLE_MONTHS,
    },
    {
      basis:
        "Real trials over-enrol against dropout and non-evaluable patients; the powering formula inflates N by this factor.",
      id: "assumption.dropout_inflation",
      path: "model.constants.dropout_inflation",
      synthetic: false,
      unit: "ratio",
      value: DROPOUT_INFLATION,
    },
    {
      basis:
        "Textbook two-arm approximation n per arm ≈ 16/d² at 80% power, alpha 0.05 two-sided.",
      id: "assumption.powering_constant",
      path: "model.constants.powering_constant",
      synthetic: false,
      unit: "dimensionless",
      value: POWERING_CONSTANT,
    },
    {
      basis:
        "Required-N fallback when the thesis has no effect size and precedents carry no enrolment counts.",
      id: "assumption.default_required_n",
      path: "model.constants.default_required_n",
      synthetic: false,
      unit: "patients",
      value: DEFAULT_REQUIRED_N,
    },
    {
      basis:
        "Programme-minimum site count: used when precedent is too thin, and as the lower clamp on the precedent-derived estimate — precedent can raise the site count, never talk a sponsor below the minimum.",
      id: "assumption.default_sites",
      path: "model.constants.default_sites",
      synthetic: false,
      unit: "sites",
      value: DEFAULT_SITES,
    },
    {
      basis: "Upper clamp on the precedent-derived site count.",
      id: "assumption.max_sites",
      path: "model.constants.max_sites",
      synthetic: false,
      unit: "sites",
      value: MAX_SITES,
    },
    {
      basis: `Enrolment velocity assumed when no precedent velocity is computable. ${
        model.velocityBasis === "fallback"
          ? "APPLIED in this run — see the VELOCITY_FALLBACK_APPLIED limitation."
          : "Not applied in this run (precedent velocity was available)."
      }`,
      id: "assumption.fallback_velocity",
      path: "model.constants.fallback_velocity",
      synthetic: false,
      unit: "patients/site-month",
      value: FALLBACK_VELOCITY,
    },
    {
      basis:
        "Language-model reads per eligibility assessment; the median multiplier is used to pin sampling drift.",
      id: "assumption.eligibility_samples",
      path: "model.constants.eligibility_samples",
      synthetic: false,
      unit: "samples",
      value: ELIGIBILITY_SAMPLES,
    },
    {
      basis:
        "Registry page size for recruiting/stopped searches; counts are page-scaled by total/page so crowded indications are not undercounted.",
      id: "assumption.search_page_size",
      path: "model.constants.search_page_size",
      synthetic: false,
      unit: "trials",
      value: SEARCH_PAGE_SIZE,
    },
    {
      basis:
        "Registry page size for the completed-precedent pool (a single page of 50 produced measurably unstable velocities).",
      id: "assumption.precedent_page_size",
      path: "model.constants.precedent_page_size",
      synthetic: false,
      unit: "trials",
      value: PRECEDENT_PAGE_SIZE,
    },
    {
      basis: `waterfall_delta = round((score − 0.5) × ${WATERFALL_SCALE}): up to ±${WATERFALL_SCALE / 2} points around a neutral 0.5 score.`,
      id: "assumption.waterfall_scale",
      path: "model.constants.waterfall_scale",
      synthetic: false,
      unit: "points",
      value: WATERFALL_SCALE,
    }
  );
  return assumptions;
}

function buildMetrics(
  result: RecruitabilityResult,
  ids: {
    criteriaIds: string[];
    precedentIds: string[];
  }
): InterpretabilityMetric[] {
  const { model } = result;
  const { criteriaIds, precedentIds } = ids;
  const months = result.simulatedMonthsToEnroll;

  let requiredNEvidence: string[] = [];
  if (model.phase3FloorApplied || model.requiredNBasis === "precedent_median") {
    requiredNEvidence = ["evidence.registry.completed_search", ...precedentIds];
  }
  const requiredNAssumptions: Record<
    RecruitabilityResult["model"]["requiredNBasis"],
    string[]
  > = {
    default: ["assumption.default_required_n"],
    effect_size_formula: [
      "assumption.effect_size",
      "assumption.powering_constant",
      "assumption.dropout_inflation",
    ],
    precedent_median: [],
  };

  let sitesEvidence: string[] = [];
  let sitesAssumptions = ["assumption.default_sites", "assumption.max_sites"];
  if (result.sitesBasis === "precedent") {
    sitesEvidence = ["evidence.registry.completed_search", ...precedentIds];
  } else if (result.sitesBasis === "default") {
    sitesAssumptions = ["assumption.default_sites"];
  } else {
    sitesAssumptions = ["assumption.sites_input"];
  }

  const velocityIsPrecedent = model.velocityBasis === "precedent";

  return [
    {
      assumption_ids: [
        "assumption.prevalence_in_disease",
        "assumption.eligibility_multiplier",
        "assumption.competition_share",
        "assumption.narrowing_floor",
      ],
      direction: "negative",
      display: `${months} months (simulated)`,
      evidence_ids: [
        "evidence.registry.completed_search",
        "evidence.registry.competing_search",
        ...precedentIds,
      ],
      id: "metric.simulated_months_to_enroll",
      label: "Simulated months to enroll",
      meaning: `Modeled months to enroll ${result.requiredN} patients at ${result.sites} sites. SIMULATED — a model output, never an observed enrolment; and enrollment duration is not automatically equivalent to launch delay.`,
      unit: "months",
      value: months,
    },
    {
      assumption_ids: [
        "assumption.good_months",
        "assumption.infeasible_months",
      ],
      direction: "positive",
      display: `${result.score.toFixed(2)} of 1 (heuristic)`,
      evidence_ids: [],
      id: "metric.recruitability_score",
      label: "Recruitability score (heuristic)",
      meaning: `Heuristic operational-recruitability index: 1 at ≤${GOOD_MONTHS} simulated months, 0 at ≥${INFEASIBLE_MONTHS}, linear between. It is not a probability of any event — reading it as probability of approval is a category error.`,
      unit: "score",
      value: result.score,
    },
    {
      assumption_ids: requiredNAssumptions[model.requiredNBasis],
      direction: "negative",
      display: `${result.requiredN} patients`,
      evidence_ids: requiredNEvidence,
      id: "metric.required_n",
      label: "Required N",
      meaning: `Patients to enroll. Derivation: ${result.poweringBasis}.`,
      unit: "patients",
      value: result.requiredN,
    },
    {
      assumption_ids: sitesAssumptions,
      direction: "neutral",
      display: `${result.sites} sites`,
      evidence_ids: sitesEvidence,
      id: "metric.sites",
      label: "Sites",
      meaning: `Site count used by the simulation (basis: ${result.sitesBasis}).`,
      unit: "sites",
      value: result.sites,
    },
    {
      assumption_ids: [
        "assumption.prevalence_in_disease",
        "assumption.eligibility_multiplier",
      ],
      direction: "negative",
      display: `~${result.screensPerEnrollee} screened per enrollee`,
      evidence_ids: criteriaIds,
      id: "metric.screens_per_enrollee",
      label: "Screening burden",
      meaning:
        "Disease patients screened per enrolled patient, 1/(prevalence × eligibility). The active-screening floor keeps months finite at low prevalence; this is where that cost actually lands.",
      unit: "patients/enrollee",
      value: result.screensPerEnrollee,
    },
    {
      assumption_ids: velocityIsPrecedent
        ? []
        : ["assumption.fallback_velocity"],
      direction: "positive",
      display: `${fmt(model.baseVelocity)} patients/site/enrolling-month`,
      evidence_ids: velocityIsPrecedent
        ? ["evidence.registry.completed_search", ...precedentIds]
        : [],
      id: "metric.precedent_velocity",
      label: "Precedent enrollment velocity",
      meaning: velocityIsPrecedent
        ? `Median observed enrolment velocity across ${model.velocitySampleCount} completed precedent trials, with each registry window corrected for the trial's own endpoint follow-up.`
        : "FALLBACK velocity — no usable precedent velocity could be computed for this condition.",
      unit: "patients/site-month",
      value: model.baseVelocity,
    },
    {
      assumption_ids: [
        "assumption.search_page_size",
        "assumption.competition_share",
      ],
      direction: "negative",
      display: `~${result.evidence.competingTrials} competing trials`,
      evidence_ids: ["evidence.registry.competing_search"],
      id: "metric.competing_trials",
      label: "Competing recruiting trials",
      meaning:
        "Interventional trials actively consenting the same population; each takes an equal share of enrolment velocity in the model.",
      unit: "trials",
      value: result.evidence.competingTrials,
    },
    {
      assumption_ids: [],
      direction: "neutral",
      display:
        result.precedentMedianN === undefined
          ? "not available"
          : `${fmt(result.precedentMedianN)} patients`,
      evidence_ids:
        result.precedentMedianN === undefined
          ? []
          : ["evidence.registry.completed_search", ...precedentIds],
      id: "metric.precedent_median_n",
      label: "Precedent median N",
      meaning:
        "Median enrolment of comparable completed trials — the reality check printed beside required_n. Null when no precedent carries counts.",
      unit: "patients",
      value: result.precedentMedianN ?? null,
    },
    {
      assumption_ids: [],
      direction: "neutral",
      display:
        result.phase3MedianN === undefined
          ? "not available"
          : `${fmt(result.phase3MedianN)} patients`,
      evidence_ids:
        result.phase3MedianN === undefined
          ? []
          : ["evidence.registry.completed_search", ...precedentIds],
      id: "metric.phase3_median_n",
      label: "Phase-3 precedent median N",
      meaning:
        "Median N of phase-3 precedents — the registrational-reality anchor that can floor required_n. Null when none exist.",
      unit: "patients",
      value: result.phase3MedianN ?? null,
    },
    {
      assumption_ids: [
        "assumption.waterfall_scale",
        "assumption.good_months",
        "assumption.infeasible_months",
      ],
      direction: "positive",
      display: `${result.waterfallDelta >= 0 ? "+" : ""}${result.waterfallDelta} points`,
      evidence_ids: [],
      id: "metric.waterfall_delta",
      label: "Waterfall contribution",
      meaning:
        "Signed contribution to the thesis's evidence waterfall, derived from the heuristic score. Not a probability and not an approval-odds adjustment.",
      unit: "points",
      value: result.waterfallDelta,
    },
  ];
}

function poweringSteps(
  result: RecruitabilityResult,
  input: OrgEchoedInput,
  precedentIds: string[]
): InterpretabilityStep[] {
  const { model } = result;
  const d = input.endpoint.expected_effect_size;

  let sampleSize: InterpretabilityStep;
  if (model.requiredNBasis === "effect_size_formula") {
    sampleSize = {
      assumption_ids: [
        "assumption.effect_size",
        "assumption.powering_constant",
        "assumption.dropout_inflation",
      ],
      evidence_ids: [],
      formula: `ceil((${POWERING_CONSTANT} / d²) × 2 × ${DROPOUT_INFLATION})`,
      id: "step.sample_size",
      inputs: [
        {
          path: "input.endpoint.expected_effect_size",
          unit: "Cohen's d",
          value: d ?? null,
        },
      ],
      label: "Base sample size",
      method:
        "textbook two-arm powering from the predicted effect size (80% power, alpha 0.05 two-sided), inflated for dropout",
      result: { unit: "patients", value: model.requiredNBase },
    };
  } else if (model.requiredNBasis === "precedent_median") {
    sampleSize = {
      assumption_ids: [],
      evidence_ids: ["evidence.registry.completed_search", ...precedentIds],
      formula: "ceil(precedent_median_n)",
      id: "step.sample_size",
      inputs: [
        {
          path: "output.precedent_median_n",
          unit: "patients",
          value: result.precedentMedianN ?? null,
        },
      ],
      label: "Base sample size",
      method: "precedent median enrolment (thesis carries no effect size)",
      result: { unit: "patients", value: model.requiredNBase },
    };
  } else {
    sampleSize = {
      assumption_ids: ["assumption.default_required_n"],
      evidence_ids: [],
      formula: null,
      id: "step.sample_size",
      inputs: [],
      label: "Base sample size",
      method:
        "fixed fallback (no effect size in the thesis and no precedent enrolment counts)",
      result: { unit: "patients", value: model.requiredNBase },
    };
  }

  let poweringMethod = `phase-3 precedent floor not applicable (${model.phase3PrecedentCount} phase-3 precedents; 3 or more are required for a median to mean anything)`;
  if (model.phase3FloorApplied) {
    poweringMethod = `phase-3 precedent median (${model.phase3PrecedentCount} trials) floors the base estimate — history says programmes at this indication's registrational stage did not run smaller`;
  } else if (model.phase3PrecedentCount >= 3) {
    poweringMethod =
      "phase-3 precedent floor checked and not binding; the base estimate stands";
  }
  const powering: InterpretabilityStep = {
    assumption_ids: [],
    evidence_ids: model.phase3FloorApplied
      ? ["evidence.registry.completed_search", ...precedentIds]
      : [],
    formula: "max(base_n, ceil(phase3_median_n)) when ≥3 phase-3 precedents",
    id: "step.powering",
    inputs: [
      {
        path: "model.required_n_base",
        unit: "patients",
        value: model.requiredNBase,
      },
      {
        path: "output.phase3_median_n",
        unit: "patients",
        value: result.phase3MedianN ?? null,
      },
      {
        path: "model.phase3_precedent_count",
        unit: "trials",
        value: model.phase3PrecedentCount,
      },
    ],
    label: "Required N (registrational floor)",
    method: poweringMethod,
    result: { unit: "patients", value: result.requiredN },
  };
  return [sampleSize, powering];
}

function siteCountStep(
  result: RecruitabilityResult,
  precedentIds: string[]
): InterpretabilityStep {
  const base = {
    id: "step.site_count",
    label: "Site count",
    result: { unit: "sites", value: result.sites },
  };
  if (result.sitesBasis === "precedent") {
    return {
      ...base,
      assumption_ids: ["assumption.default_sites", "assumption.max_sites"],
      evidence_ids: ["evidence.registry.completed_search", ...precedentIds],
      formula: `clamp(round(p75(at-scale precedent site counts)), ${DEFAULT_SITES}, ${MAX_SITES})`,
      inputs: [
        {
          path: "output.required_n",
          unit: "patients",
          value: result.requiredN,
        },
      ],
      method:
        "75th percentile of site counts among precedents that enrolled ≥ required_n/2 (a sponsor sizes like the upper quartile of at-scale trials), clamped to the programme range",
    };
  }
  if (result.sitesBasis === "default") {
    return {
      ...base,
      assumption_ids: ["assumption.default_sites"],
      evidence_ids: [],
      formula: null,
      inputs: [],
      method:
        "programme-minimum default (fewer than 4 at-scale precedents with site counts)",
    };
  }
  return {
    ...base,
    assumption_ids: ["assumption.sites_input"],
    evidence_ids: [],
    formula: null,
    inputs: [],
    method: "caller-supplied site count",
  };
}

function buildSteps(
  result: RecruitabilityResult,
  input: OrgEchoedInput,
  ids: {
    criteriaIds: string[];
    failedIds: string[];
    precedentIds: string[];
    thesisIds: string[];
  }
): InterpretabilityStep[] {
  const { model } = result;
  const months = result.simulatedMonthsToEnroll;
  const prevalence = input.biomarker_population.prevalence_in_disease;
  const { multiplier } = result.eligibility;
  const { criteriaIds, failedIds, precedentIds, thesisIds } = ids;

  const steps: InterpretabilityStep[] = [
    {
      assumption_ids: ["assumption.precedent_page_size"],
      evidence_ids: ["evidence.registry.completed_search", ...precedentIds],
      formula: null,
      id: "step.precedent_pool",
      inputs: [
        { path: "input.disease.name", unit: null, value: input.disease.name },
        { path: "input.as_of_date", unit: null, value: input.as_of_date },
      ],
      label: "Gather completed precedent trials",
      method:
        "ClinicalTrials.gov API v2 search: completed interventional trials in the condition, horizon-filtered when as_of_date is set",
      result: { unit: "trials", value: model.precedentCount },
    },
    {
      assumption_ids:
        model.velocityBasis === "fallback"
          ? ["assumption.fallback_velocity"]
          : [],
      evidence_ids:
        model.velocityBasis === "precedent"
          ? ["evidence.registry.completed_search", ...precedentIds]
          : [],
      formula:
        model.velocityBasis === "precedent"
          ? "median(enrollment / sites / enrolling_months) over usable precedents"
          : null,
      id: "step.velocity",
      inputs: [
        {
          path: "model.velocity_sample_count",
          unit: "trials",
          value: model.velocitySampleCount,
        },
      ],
      label: "Observed enrollment velocity",
      method:
        model.velocityBasis === "precedent"
          ? "median patients/site/enrolling-month across usable precedents, each registry window corrected for its own endpoint follow-up"
          : "fallback velocity (no usable precedent velocities)",
      result: { unit: "patients/site-month", value: model.baseVelocity },
    },
    {
      assumption_ids: ["assumption.eligibility_samples"],
      evidence_ids: criteriaIds,
      formula: null,
      id: "step.eligibility",
      inputs: [
        {
          path: "input.biomarker_population.marker",
          unit: null,
          value: input.biomarker_population.marker,
        },
        {
          path: "output.eligibility.cited_trials",
          unit: "trials",
          value: result.eligibility.citedTrials.length,
        },
      ],
      label: "Eligibility pass rate",
      method:
        model.eligibilityBasis === "llm_median"
          ? `median of ${ELIGIBILITY_SAMPLES} ${ELIGIBILITY_MODEL} reads of real precedent inclusion/exclusion prose — the one judgement step; drivers and reasoning are preserved verbatim in output.eligibility`
          : "assumed neutral (no precedent I/E criteria available, or all language-model reads failed)",
      result: { unit: "fraction", value: multiplier },
    },
    {
      assumption_ids: [
        "assumption.prevalence_in_disease",
        "assumption.eligibility_multiplier",
        "assumption.narrowing_floor",
      ],
      evidence_ids: thesisIds,
      formula: `max(prevalence × eligibility_multiplier, ${NARROWING_FLOOR})`,
      id: "step.narrowing",
      inputs: [
        {
          path: "input.biomarker_population.prevalence_in_disease",
          unit: "fraction",
          value: prevalence,
        },
        {
          path: "output.eligibility.multiplier",
          unit: "fraction",
          value: multiplier,
        },
      ],
      label: "Biomarker + eligibility narrowing",
      method:
        "floored product: below the floor, sites pre-screen for the marker rather than wait on clinic flow",
      result: { unit: "fraction", value: model.narrowing },
    },
    {
      assumption_ids: [
        "assumption.prevalence_in_disease",
        "assumption.eligibility_multiplier",
      ],
      evidence_ids: criteriaIds,
      formula: "round(1 / max(prevalence × eligibility_multiplier, 0.0001))",
      id: "step.screening_burden",
      inputs: [
        {
          path: "input.biomarker_population.prevalence_in_disease",
          unit: "fraction",
          value: prevalence,
        },
        {
          path: "output.eligibility.multiplier",
          unit: "fraction",
          value: multiplier,
        },
      ],
      label: "Screening burden",
      method:
        "unfloored inverse of the narrowing product — where the low-prevalence cost lands when the velocity floor applies",
      result: {
        unit: "patients/enrollee",
        value: result.screensPerEnrollee,
      },
    },
    {
      assumption_ids: [
        "assumption.competition_share",
        "assumption.search_page_size",
      ],
      evidence_ids: ["evidence.registry.competing_search"],
      formula: `1 / (1 + ${COMPETITION_SHARE} × competing_trials)`,
      id: "step.competition",
      inputs: [
        {
          path: "output.evidence.competing_trials",
          unit: "trials",
          value: result.evidence.competingTrials,
        },
      ],
      label: "Competition penalty",
      method:
        "each concurrently recruiting interventional trial takes an equal share of the patient pool",
      result: { unit: "fraction", value: model.competitionPenalty },
    },
    ...poweringSteps(result, input, precedentIds),
    siteCountStep(result, precedentIds),
    {
      assumption_ids: [],
      evidence_ids: [],
      formula: "base_velocity × narrowing × competition_penalty",
      id: "step.effective_velocity",
      inputs: [
        {
          path: "model.base_velocity",
          unit: "patients/site-month",
          value: model.baseVelocity,
        },
        { path: "model.narrowing", unit: "fraction", value: model.narrowing },
        {
          path: "model.competition_penalty",
          unit: "fraction",
          value: model.competitionPenalty,
        },
      ],
      label: "Effective per-site velocity",
      method: "product of the velocity, narrowing, and competition terms",
      result: {
        unit: "patients/site-month",
        value: model.effectiveVelocity,
      },
    },
    {
      assumption_ids: [],
      evidence_ids: [],
      formula: "ceil(required_n / (sites × effective_velocity))",
      id: "step.enrollment_duration",
      inputs: [
        {
          path: "output.required_n",
          unit: "patients",
          value: result.requiredN,
        },
        { path: "output.sites", unit: "sites", value: result.sites },
        {
          path: "model.effective_velocity",
          unit: "patients/site-month",
          value: model.effectiveVelocity,
        },
      ],
      label: "Simulated enrolment duration",
      method: "closed-form flow model",
      result: { unit: "months", value: months },
    },
    {
      assumption_ids: [
        "assumption.good_months",
        "assumption.infeasible_months",
      ],
      evidence_ids: [],
      formula: `1 − (months − ${GOOD_MONTHS}) / (${INFEASIBLE_MONTHS} − ${GOOD_MONTHS}), clamped to [0, 1]`,
      id: "step.score",
      inputs: [
        {
          path: "output.simulated_months_to_enroll",
          unit: "months",
          value: months,
        },
      ],
      label: "Recruitability score (heuristic)",
      method: "linear ramp between the comfort and infeasibility thresholds",
      result: { unit: "score", value: result.score },
    },
    {
      assumption_ids: [
        "assumption.good_months",
        "assumption.infeasible_months",
      ],
      evidence_ids: failedIds,
      formula: `months ≤ ${GOOD_MONTHS} → FEASIBLE; ${GOOD_MONTHS} < months < ${INFEASIBLE_MONTHS} → FEASIBLE_WITH_RISK; months ≥ ${INFEASIBLE_MONTHS} → INFEASIBLE_TRIAL_DESIGN`,
      id: "step.feasibility",
      inputs: [
        {
          path: "output.simulated_months_to_enroll",
          unit: "months",
          value: months,
        },
      ],
      label: "Feasibility verdict",
      method:
        "threshold bucketing of the simulated months (the same thresholds that define the score); registry-stated trial failures in the indication are attached as context evidence",
      result: {
        unit: null,
        value: feasibilityFromMonths(months),
      },
    },
  ];

  if (result.counterfactual) {
    steps.push({
      assumption_ids: [
        "assumption.prevalence_in_disease",
        "assumption.good_months",
        "assumption.infeasible_months",
      ],
      evidence_ids: [],
      formula: null,
      id: "step.counterfactual",
      inputs: [
        {
          path: "input.biomarker_population.prevalence_in_disease",
          unit: "fraction",
          value: prevalence,
        },
        {
          path: "output.simulated_months_to_enroll",
          unit: "months",
          value: months,
        },
      ],
      label: "Counterfactual rescue search",
      method:
        "bisection over the months-vs-prevalence curve for the smallest biomarker relaxation reaching the good/feasible thresholds — the only lever the thesis itself controls",
      result: {
        unit: "months",
        value: result.counterfactual.simulatedMonthsAfter,
      },
    });
  }

  steps.push({
    assumption_ids: ["assumption.waterfall_scale"],
    evidence_ids: [],
    formula: `round((score − 0.5) × ${WATERFALL_SCALE})`,
    id: "step.waterfall_delta",
    inputs: [{ path: "output.score", unit: "score", value: result.score }],
    label: "Waterfall contribution",
    method: "linear recentering of the heuristic score",
    result: { unit: "points", value: result.waterfallDelta },
  });

  return steps;
}

function buildLimitations(
  result: RecruitabilityResult,
  input: OrgEchoedInput
): InterpretabilityLimitation[] {
  const { model } = result;
  const months = result.simulatedMonthsToEnroll;
  const asOf = input.as_of_date;

  const limitations: InterpretabilityLimitation[] = [
    {
      code: "SIMULATED_NOT_OBSERVED",
      field_path: "output.simulated_months_to_enroll",
      message:
        "Every number in this result is SIMULATED — a model output, never an observed enrolment. The field names say so on purpose; keep the label in any UI.",
      severity: "INFO",
    },
    {
      code: "ENROLLMENT_DURATION_NOT_LAUNCH_DELAY",
      field_path: "output.simulated_months_to_enroll",
      message:
        "Enrollment duration is not automatically equivalent to launch delay. Consumers pricing programs must derive delay (months beyond their own plan) from their baseline; these months are a recruitment forecast, not a program schedule.",
      severity: "INFO",
    },
    {
      code: "SCORE_IS_HEURISTIC",
      field_path: "output.score",
      message: `score is a heuristic operational-recruitability index (linear between the ${GOOD_MONTHS}- and ${INFEASIBLE_MONTHS}-month thresholds). It is NOT a probability, and mapping it — or waterfall_delta — to probability of approval is a category error.`,
      severity: "INFO",
    },
  ];

  if (model.eligibilityBasis === "llm_median") {
    limitations.push({
      code: "ELIGIBILITY_IS_LLM_JUDGMENT",
      field_path: "output.eligibility.multiplier",
      message: `The eligibility multiplier is a language-model judgement over real precedent I/E prose (median of ${ELIGIBILITY_SAMPLES} reads) — treat it as ASSUMED-grade, not measured. The cited NCT ids are checkable on clinicaltrials.gov.`,
      severity: "WARNING",
    });
    if (asOf) {
      limitations.push({
        code: "ELIGIBILITY_HORIZON_UNSEALED",
        field_path: "output.eligibility.multiplier",
        message: `The ${asOf} evidence horizon filters every registry input, but the language model reading the I/E prose cannot have its knowledge sealed to ${asOf} — this is the one open channel in retrospective runs.`,
        severity: "WARNING",
      });
    }
  } else {
    limitations.push({
      code: "ELIGIBILITY_ASSUMED_NEUTRAL",
      field_path: "output.eligibility.multiplier",
      message:
        "No language-model eligibility judgement was available (no precedent I/E criteria, or all reads failed); a neutral 0.5 pass rate was assumed.",
      severity: "WARNING",
    });
  }

  if (model.velocityBasis === "fallback") {
    limitations.push({
      code: "VELOCITY_FALLBACK_APPLIED",
      field_path: "output.simulated_months_to_enroll",
      message: `No usable precedent velocity could be computed; the fallback ${FALLBACK_VELOCITY} patients/site-month was assumed.`,
      severity: "WARNING",
    });
  }
  if (model.velocityRangeBasis === "heuristic") {
    limitations.push({
      code: "VELOCITY_RANGE_HEURISTIC",
      field_path: "output.simulated_months_range",
      message:
        "Fewer than 4 precedent velocity samples: the range bounds use heuristic ×0.5 / ×2 velocity scenarios instead of observed interquartile velocities.",
      severity: "WARNING",
    });
  }
  if (model.narrowingFloorApplied) {
    limitations.push({
      code: "NARROWING_FLOOR_APPLIED",
      field_path: "output.screens_per_enrollee",
      message: `Flow-model narrowing (prevalence × eligibility) sits below the ${NARROWING_FLOOR} active-screening floor, so the floor applies: the low-prevalence cost lands as ~${result.screensPerEnrollee} patients screened per enrollee, not as infinite months.`,
      severity: "INFO",
    });
  }
  if (result.evidence.competingTrials >= COMPETITION_CALIBRATION_LIMIT) {
    limitations.push({
      code: "COMPETITION_PENALTY_UNCALIBRATED",
      field_path: "output.evidence.competing_trials",
      message: `The linear competition penalty is uncalibrated for extremely crowded indications (~${result.evidence.competingTrials} concurrent trials here): treat the month count as a design-failure signal, not a schedule.`,
      severity: "WARNING",
    });
  }
  if (result.phase3MedianN === undefined) {
    limitations.push({
      code: "PHASE3_PRECEDENT_ABSENT",
      field_path: "output.phase3_median_n",
      message:
        "No phase-3 precedents with enrolment counts exist for this condition; the registrational floor could not be checked and the value is null (not zero).",
      severity: "INFO",
    });
  }
  if (result.precedentMedianN === undefined) {
    limitations.push({
      code: "PRECEDENT_N_ABSENT",
      field_path: "output.precedent_median_n",
      message:
        "No completed precedents carry enrolment counts; the reality-check median is null (not zero).",
      severity: "INFO",
    });
  }
  if (result.sitesBasis === "default") {
    limitations.push({
      code: "SITES_DEFAULT_FALLBACK",
      field_path: "output.sites",
      message: `Fewer than 4 at-scale precedents with site counts; the programme-minimum default of ${DEFAULT_SITES} sites was used.`,
      severity: "INFO",
    });
  }
  if (model.requiredNBasis === "default") {
    limitations.push({
      code: "REQUIRED_N_DEFAULT_FALLBACK",
      field_path: "output.required_n",
      message: `The thesis carries no effect size and precedents carry no enrolment counts; the fixed fallback of ${DEFAULT_REQUIRED_N} patients was used as the base estimate.`,
      severity: "WARNING",
    });
  }
  if (!result.counterfactual) {
    limitations.push({
      code: "COUNTERFACTUAL_NOT_APPLICABLE",
      field_path: "output.counterfactual",
      message:
        months <= GOOD_MONTHS
          ? `The design already enrols comfortably (≤${GOOD_MONTHS} simulated months); there is nothing to rescue, so no counterfactual was solved.`
          : "The engine returned no counterfactual for this run.",
      severity: "INFO",
    });
  }

  return limitations;
}

function buildLineage(
  result: RecruitabilityResult,
  input: OrgEchoedInput
): Interpretability["lineage"] {
  const monthsInputs = [
    "input.disease.name",
    "input.biomarker_population.prevalence_in_disease",
    ...(input.endpoint.expected_effect_size === undefined
      ? []
      : ["input.endpoint.expected_effect_size"]),
    "input.as_of_date",
  ];
  return [
    {
      input_paths: monthsInputs,
      output_path: "output.simulated_months_to_enroll",
      transformation: `required_n / (sites × base_velocity × max(prevalence × eligibility_multiplier, ${NARROWING_FLOOR}) × 1/(1 + ${COMPETITION_SHARE} × competing_trials)), rounded up — every factor derived from registry searches on the disease name (horizon-filtered when as_of_date is set)`,
    },
    {
      input_paths: [
        ...(input.endpoint.expected_effect_size === undefined
          ? []
          : ["input.endpoint.expected_effect_size"]),
        "input.disease.name",
      ],
      output_path: "output.required_n",
      transformation: `${result.poweringBasis} (see step.sample_size and step.powering)`,
    },
    {
      input_paths: [
        "input.disease.name",
        "input.biomarker_population.marker",
        "input.endpoint.name",
      ],
      output_path: "output.eligibility.multiplier",
      transformation:
        "language-model read of precedent inclusion/exclusion prose (median of 3 samples)",
    },
    {
      input_paths: ["input.disease.name", "input.as_of_date"],
      output_path: "output.evidence.competing_trials",
      transformation:
        "page-scaled registry count of interventional trials actively recruiting the condition",
    },
    {
      input_paths: ["input.disease.name"],
      output_path: "output.sites",
      transformation: `site count with basis "${result.sitesBasis}" (see step.site_count)`,
    },
    {
      input_paths: ["input.biomarker_population.prevalence_in_disease"],
      output_path: "output.screens_per_enrollee",
      transformation:
        "round(1 / max(prevalence × eligibility_multiplier, 0.0001))",
    },
    {
      input_paths: monthsInputs,
      output_path: "output.score",
      transformation: `linear ramp on simulated_months_to_enroll: 1 at ≤${GOOD_MONTHS} months to 0 at ≥${INFEASIBLE_MONTHS}`,
    },
    {
      input_paths: monthsInputs,
      output_path: "output.waterfall_delta",
      transformation: `round((score − 0.5) × ${WATERFALL_SCALE})`,
    },
    {
      input_paths: monthsInputs,
      output_path: "output.interpretability.headline.result",
      transformation: `threshold bucketing of simulated_months_to_enroll (≤${GOOD_MONTHS} FEASIBLE; <${INFEASIBLE_MONTHS} FEASIBLE_WITH_RISK; ≥${INFEASIBLE_MONTHS} INFEASIBLE_TRIAL_DESIGN)`,
    },
  ];
}

function buildHeadline(
  result: RecruitabilityResult,
  input: OrgEchoedInput
): Interpretability["headline"] {
  const { model } = result;
  const months = result.simulatedMonthsToEnroll;
  const feasibility = feasibilityFromMonths(months);
  const usedFallback =
    model.velocityBasis === "fallback" ||
    model.eligibilityBasis === "assumed_neutral";

  const basis: HeadlineBasis[] = ["OBSERVED"];
  if (model.eligibilityBasis === "llm_median") {
    basis.push("INFERRED");
  }
  basis.push("MODELED");
  if (usedFallback) {
    basis.push("SYNTHETIC");
  }

  const stem = `Enrolling ${result.requiredN} patients at ${result.sites} sites is simulated to take ${months} months`;
  let plainLanguage = `${stem} — within the ${GOOD_MONTHS}-month comfort threshold.`;
  if (feasibility === "FEASIBLE_WITH_RISK") {
    plainLanguage = `${stem} — feasible, but past the ${GOOD_MONTHS}-month comfort threshold and approaching the ${INFEASIBLE_MONTHS}-month infeasibility bar.`;
  } else if (feasibility === "INFEASIBLE_TRIAL_DESIGN") {
    let rescue = "";
    if (result.counterfactual) {
      rescue =
        result.counterfactual.achieves === "none"
          ? " and no biomarker relaxation rescues it"
          : "; the counterfactual names the smallest rescuing biomarker relaxation";
    }
    plainLanguage = `${stem} — at or beyond the ${INFEASIBLE_MONTHS}-month bar, so the trial is infeasible as designed${rescue}.`;
  }

  return {
    basis,
    plain_language: plainLanguage,
    result: feasibility,
    status:
      usedFallback || feasibility === "FEASIBLE_WITH_RISK"
        ? "QUALIFIED"
        : "SUPPORTED",
    title:
      `Trial recruitability — ${input.asset.name} in ${input.disease.name}`.slice(
        0,
        120
      ),
  };
}

/**
 * Build the module's interpretability block. Pure and deterministic: maps the
 * authoritative engine result and the verbatim input echo onto the shared
 * contract, with no recomputation of any scientific quantity.
 */
export function buildInterpretability(
  result: RecruitabilityResult,
  input: OrgEchoedInput
): Interpretability {
  const { model } = result;
  const evidence = buildEvidence(result, input);
  const precedentIds = result.evidence.precedentTrials.map(
    (nctId) => `evidence.precedent.${nctId}`
  );
  const criteriaIds = result.eligibility.citedTrials.map(
    (nctId) => `evidence.criteria.${nctId}`
  );
  const failedIds = result.failedPrecedents.map(
    (f) => `evidence.failed.${f.nctId}`
  );
  const thesisIds = evidence
    .filter((e) => e.id.startsWith("evidence.thesis."))
    .map((e) => e.id);

  const counterfactualMeaning: Record<
    NonNullable<RecruitabilityResult["counterfactual"]>["achieves"],
    string
  > = {
    feasible: `The smallest biomarker relaxation that rescues the design to under ${INFEASIBLE_MONTHS} simulated months (still not comfortable) — a rescue worth naming to the hypothesis stage.`,
    good: `The smallest biomarker relaxation that makes the design comfortably enrollable (≤${GOOD_MONTHS} simulated months) — the cheapest fix the thesis itself controls.`,
    none: "No biomarker relaxation reaches the threshold; the stated binding constraint (N, competition, or sites) is what must change to alter the verdict.",
  };

  return {
    assumptions: buildAssumptions(result, input),
    counterfactuals: result.counterfactual
      ? [
          {
            change: result.counterfactual.change,
            meaning: counterfactualMeaning[result.counterfactual.achieves],
            result: `Simulated enrolment becomes ${result.counterfactual.simulatedMonthsAfter} months (achieves: ${result.counterfactual.achieves}).`,
          },
        ]
      : [],
    evidence,
    extensions: {
      as_of_date: input.as_of_date,
      data_source: { mode: "live", registry: "clinicaltrials.gov API v2" },
      eligibility_drivers: result.eligibility.drivers,
      eligibility_llm: {
        aggregation: "median",
        model: ELIGIBILITY_MODEL,
        samples: ELIGIBILITY_SAMPLES,
        seed: null,
      },
      engine: { name: pkg.name, version: pkg.version },
      feasibility_thresholds: {
        good_months: GOOD_MONTHS,
        infeasible_months: INFEASIBLE_MONTHS,
      },
    },
    headline: buildHeadline(result, input),
    limitations: buildLimitations(result, input),
    lineage: buildLineage(result, input),
    metrics: buildMetrics(result, { criteriaIds, precedentIds }),
    schema_version: INTERPRETABILITY_SCHEMA_VERSION,
    steps: buildSteps(result, input, {
      criteriaIds,
      failedIds,
      precedentIds,
      thesisIds,
    }),
    uncertainty: {
      draws: null,
      intervals: [
        {
          central: result.simulatedMonthsToEnroll,
          confidence_level: null,
          high: result.simulatedMonthsRange[1],
          low: result.simulatedMonthsRange[0],
          metric_id: "metric.simulated_months_to_enroll",
          unit: "months",
        },
      ],
      limitations: [
        model.velocityRangeBasis === "interquartile"
          ? "The bounds vary ONLY the precedent velocity (fast = its 75th percentile, slow = its 25th). They are velocity scenarios — not percentiles of a predictive months distribution and not a confidence interval."
          : "Fewer than 4 precedent velocity samples: the bounds are heuristic ×0.5 / ×2 velocity scenarios — not observed percentiles and not a confidence interval.",
        "Eligibility-multiplier sampling variance, site-count choice, and competition-count error are not propagated into the range.",
        `The eligibility multiplier is the median of ${ELIGIBILITY_SAMPLES} unseeded language-model reads; repeat runs can differ slightly.`,
      ],
      method:
        model.velocityRangeBasis === "interquartile"
          ? "Scenario range over observed precedent-velocity percentiles: the low bound is months at the 75th-percentile (fast) velocity, the high bound at the 25th (slow). Scenario bounds, not a confidence interval."
          : "Scenario range over heuristic velocity multipliers (0.5× and 2× the base velocity; fewer than 4 precedent samples). Scenario bounds, not a confidence interval.",
      seed: null,
    },
  };
}
