/**
 * simulate.ts — the station boundary, speaking the organization dialect.
 *
 *   INPUT      an IndicationThesis request JSON — org dialect (snake_case,
 *              schemas/input.schema.json) or the internal camelCase shape
 *              (thesis.ts); the boundary detects and translates.
 *   PROCESSING assessRecruitability (recruitability.ts): live CT.gov
 *              precedent → velocity → narrowing → eligibility → competition
 *              → powering → months + score + counterfactual.
 *   OUTPUT     org dialect (schemas/output.schema.json): snake_case, the
 *              request echoed verbatim in `input`, all 18 top-level keys
 *              present (null when unretrieved). `--raw` emits the engine's
 *              internal camelCase RecruitabilityResult instead.
 *
 *   bun run simulate <fixture-id | request.json> [--as-of YYYY-MM-DD] [--out f] [--raw]
 *
 * The org's evidence-horizon field is `as_of_date` in the request body; the
 * `--as-of` flag overrides it. Needs ANTHROPIC_API_KEY and network.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import fixtures from "./fixtures/theses.json" with { type: "json" };
import { assessRecruitability } from "./recruitability.ts";
import { IndicationThesis } from "./thesis.ts";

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
function fromOrgRequest(request: Record<string, unknown>): {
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
function echoInput(
  thesisBody: Record<string, unknown>,
  horizon: string | undefined
) {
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
  };
}

/** Engine result (camelCase, optionals omitted) → org output (all keys, null). */
function toOrgOutput(
  engineResult: Record<string, unknown>,
  input: ReturnType<typeof echoInput>
): Record<string, unknown> {
  const snake = mapKeys(engineResult, toSnakeKey) as Record<string, unknown>;
  return {
    as_of_date: snake.as_of ?? null,
    counterfactual: snake.counterfactual ?? null,
    eligibility: snake.eligibility,
    evidence: snake.evidence,
    failed_precedents: snake.failed_precedents,
    input,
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

const args = process.argv.slice(2);
const flagValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const raw = args.includes("--raw");
const positional = args.filter(
  (a, i) =>
    !a.startsWith("--") && args[i - 1] !== "--as-of" && args[i - 1] !== "--out"
);
const [wanted] = positional;

if (!wanted) {
  process.stderr.write(
    `usage: bun run simulate <fixture-id | request.json> [--as-of YYYY-MM-DD] [--out file] [--raw]\nfixtures: ${fixtures.map((f) => f.thesis.id).join(", ")}\n`
  );
  process.exit(1);
}

const body = existsSync(wanted)
  ? (JSON.parse(readFileSync(wanted, "utf8")) as Record<string, unknown>)
  : (fixtures.find((f) => f.thesis.id === wanted)?.thesis as
      | Record<string, unknown>
      | undefined);
if (!body) {
  process.stderr.write(`no fixture or file named "${wanted}"\n`);
  process.exit(1);
}

const req = fromOrgRequest(body);
const asOf = flagValue("--as-of") ?? req.asOf;
const thesis = IndicationThesis.parse(req.thesis);
const result = (await assessRecruitability(thesis, {
  asOf,
})) as unknown as Record<string, unknown>;
const payload = raw ? result : toOrgOutput(result, echoInput(req.thesis, asOf));
const json = JSON.stringify(payload, null, 2);
const out = flagValue("--out");
if (out) {
  writeFileSync(out, `${json}\n`);
}
process.stdout.write(`${json}\n`);
