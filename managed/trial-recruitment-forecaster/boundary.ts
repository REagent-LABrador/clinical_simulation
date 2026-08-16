/**
 * boundary.ts — org-dialect translation for the station boundary.
 *
 * Extracted from simulate.ts so the contract tests can drive it directly:
 * request (snake_case org dialect or internal camelCase) → internal thesis,
 * engine result (camelCase) → org output (snake_case, all 19 top-level keys
 * present, `input` echoed verbatim, `interpretability` built from the
 * authoritative result on EVERY successful or domain-abstaining run).
 */
import {
  buildInterpretability,
  type Interpretability,
  type OrgEchoedInput,
} from "./interpretability.ts";
import type { RecruitabilityResult } from "./recruitability.ts";

export type { OrgEchoedInput } from "./interpretability.ts";

const CAMEL_BOUNDARY = /(?<=[a-z0-9])([A-Z])/g;
const SNAKE_KEY = /_([a-z0-9])/g;

const toSnakeKey = (k: string): string =>
  k.replace(CAMEL_BOUNDARY, (m) => `_${m.toLowerCase()}`);
const toCamelKey = (k: string): string =>
  k.replace(SNAKE_KEY, (_, c: string) => c.toUpperCase());

function mapKeys(value: unknown, fn: (k: string) => string): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => mapKeys(v, fn));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[fn(k)] = mapKeys(v, fn);
    }
    return out;
  }
  return value;
}

/** Org request (snake_case, as_of_date) → internal thesis + horizon. */
export function fromOrgRequest(request: Record<string, unknown>): {
  thesis: Record<string, unknown>;
  asOf: string | undefined;
} {
  const isSnake = "biomarker_population" in request;
  const converted = isSnake
    ? (mapKeys(request, toCamelKey) as Record<string, unknown>)
    : { ...request };
  // The org field is as_of_date; generic conversion yields asOfDate.
  const asOf = (converted.asOfDate ?? converted.asOf) as string | undefined;
  const { asOfDate: _a, asOf: _b, ...thesis } = converted;
  return { asOf: asOf ?? undefined, thesis };
}

/** Verbatim echo, org rule: unsupplied optionals arrive as null. */
export function echoInput(
  thesisBody: Record<string, unknown>,
  horizon: string | undefined
): OrgEchoedInput {
  const snake = mapKeys(thesisBody, toSnakeKey) as Record<string, unknown>;
  return {
    as_of_date: horizon ?? null,
    asset: snake.asset,
    biomarker_population: snake.biomarker_population,
    disease: snake.disease,
    endpoint: snake.endpoint,
    evidence: snake.evidence ?? [],
    id: snake.id,
    mechanism: snake.mechanism,
    mechanism_hypothesis: snake.mechanism_hypothesis ?? null,
    target: snake.target,
    tissue: snake.tissue ?? null,
    uncertainty: snake.uncertainty ?? null,
  } as OrgEchoedInput;
}

/** Engine result (camelCase, optionals omitted) → org output (all keys, null). */
export function toOrgOutput(
  engineResult: RecruitabilityResult,
  input: OrgEchoedInput
): Record<string, unknown> & { interpretability: Interpretability } {
  const snake = mapKeys(engineResult, toSnakeKey) as Record<string, unknown>;
  return {
    as_of_date: snake.as_of ?? null,
    counterfactual: snake.counterfactual ?? null,
    eligibility: snake.eligibility,
    evidence: snake.evidence,
    failed_precedents: snake.failed_precedents,
    input,
    interpretability: buildInterpretability(engineResult, input),
    phase3_median_n: snake.phase3_median_n ?? null,
    powering_basis: snake.powering_basis,
    precedent_median_n: snake.precedent_median_n ?? null,
    required_n: snake.required_n,
    score: snake.score,
    screens_per_enrollee: snake.screens_per_enrollee,
    simulated_months_range: snake.simulated_months_range,
    simulated_months_to_enroll: snake.simulated_months_to_enroll,
    sites: snake.sites,
    sites_basis: snake.sites_basis,
    waterfall_delta: snake.waterfall_delta,
    why: snake.why,
  };
}
