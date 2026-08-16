/**
 * simulate.ts — the station boundary CLI, speaking the organization dialect.
 *
 *   INPUT      an IndicationThesis request JSON — org dialect (snake_case,
 *              schemas/input.schema.json) or the internal camelCase shape
 *              (thesis.ts); the boundary detects and translates.
 *   PROCESSING assessRecruitability (recruitability.ts): live CT.gov
 *              precedent → velocity → narrowing → eligibility → competition
 *              → powering → months + score + counterfactual.
 *   OUTPUT     org dialect (schemas/output.schema.json): snake_case, the
 *              request echoed verbatim in `input`, all 19 top-level keys
 *              present (null when unretrieved) including the shared LABrador
 *              `interpretability` block (schemas/interpretability.schema.json)
 *              built from the authoritative result on every successful or
 *              domain-abstaining run. `--raw` emits the engine's internal
 *              camelCase RecruitabilityResult instead.
 *
 *   bun run simulate <fixture-id | request.json> [--as-of YYYY-MM-DD] [--out f] [--raw]
 *
 * The org's evidence-horizon field is `as_of_date` in the request body; the
 * `--as-of` flag overrides it. Needs ANTHROPIC_API_KEY and network.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { echoInput, fromOrgRequest, toOrgOutput } from "./boundary.ts";
import fixtures from "./fixtures/theses.json" with { type: "json" };
import { assessRecruitability } from "./recruitability.ts";
import {
  assertPublicIndicationThesis,
  assertSharedInterpretability,
  PublicContractError,
} from "./schema-validation.ts";
import { IndicationThesis } from "./thesis.ts";

const args = process.argv.slice(2);
const flagValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const terminalReason = (error: unknown): string => {
  if (error instanceof PublicContractError) {
    return error.reasonCode;
  }
  if (error instanceof SyntaxError) {
    return "INPUT_JSON_INVALID";
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("ANTHROPIC_API_KEY")) {
    return "CREDENTIAL_MISSING";
  }
  if (
    message.includes("ClinicalTrials.gov") ||
    message.includes("fetch failed")
  ) {
    return "REGISTRY_UNAVAILABLE";
  }
  if (message.toLowerCase().includes("anthropic")) {
    return "PROVIDER_UNAVAILABLE";
  }
  return "CLINICAL_EXECUTION_FAILED";
};

async function main(): Promise<void> {
  const raw = args.includes("--raw");
  const positional = args.filter(
    (a, i) =>
      !a.startsWith("--") &&
      args[i - 1] !== "--as-of" &&
      args[i - 1] !== "--out"
  );
  const [wanted] = positional;

  if (!wanted) {
    throw new Error(
      `usage: bun run simulate <fixture-id | request.json> [--as-of YYYY-MM-DD] [--out file] [--raw]; fixtures: ${fixtures.map((f) => f.thesis.id).join(", ")}`
    );
  }

  const fromFile = existsSync(wanted);
  const body = fromFile
    ? (JSON.parse(readFileSync(wanted, "utf8")) as Record<string, unknown>)
    : (fixtures.find((f) => f.thesis.id === wanted)?.thesis as
        | Record<string, unknown>
        | undefined);
  if (!body) {
    throw new Error(`no fixture or file named "${wanted}"`);
  }

  const req = fromOrgRequest(body);
  const asOf = flagValue("--as-of") ?? req.asOf;
  const publicInput =
    "biomarker_population" in body ? body : echoInput(req.thesis, asOf);
  assertPublicIndicationThesis(publicInput);

  const thesis = IndicationThesis.parse(req.thesis);
  const result = await assessRecruitability(thesis, { asOf });
  const payload = raw
    ? result
    : toOrgOutput(result, echoInput(req.thesis, asOf));
  if ("interpretability" in payload) {
    assertSharedInterpretability(payload.interpretability);
  }
  const json = JSON.stringify(payload, null, 2);
  const out = flagValue("--out");
  if (out) {
    writeFileSync(out, `${json}\n`);
  }
  process.stdout.write(`${json}\n`);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ message, reason_code: terminalReason(error), status: "CANNOT_COMPLETE" })}\n`
  );
  process.exitCode = 1;
}
