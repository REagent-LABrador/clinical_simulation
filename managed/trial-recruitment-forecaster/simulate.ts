/**
 * simulate.ts — the repo's I/O contract in one command.
 *
 *   INPUT      an IndicationThesis JSON (see thesis.ts, fixtures/theses.json)
 *   PROCESSING assessRecruitability: live ClinicalTrials.gov precedent →
 *              velocity → biomarker/eligibility narrowing → competition →
 *              powering → months + score + counterfactual (recruitability.ts)
 *   OUTPUT     the full RecruitabilityResult as JSON on stdout
 *
 *   bun run simulate <fixture-id>                # a bundled fixture by id
 *   bun run simulate <path/to/thesis.json>       # any thesis file
 *   bun run simulate <id> --as-of 2018-01-01     # historical evidence horizon
 *   bun run simulate <id> --out result.json      # also write to a file
 *
 * Needs ANTHROPIC_API_KEY (the eligibility read) and network (CT.gov).
 * Every simulated number in the output is NAMED simulated — keep it that way.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import fixtures from "./fixtures/theses.json" with { type: "json" };
import { assessRecruitability } from "./recruitability.ts";
import { IndicationThesis } from "./thesis.ts";

const args = process.argv.slice(2);
const flagValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = args.filter(
  (a, i) =>
    !a.startsWith("--") && args[i - 1] !== "--as-of" && args[i - 1] !== "--out"
);
const [wanted] = positional;

if (!wanted) {
  process.stderr.write(
    `usage: bun run simulate <fixture-id | thesis.json> [--as-of YYYY-MM-DD] [--out file]\nfixtures: ${fixtures.map((f) => f.thesis.id).join(", ")}\n`
  );
  process.exit(1);
}

const raw = existsSync(wanted)
  ? JSON.parse(readFileSync(wanted, "utf8"))
  : fixtures.find((f) => f.thesis.id === wanted)?.thesis;
if (!raw) {
  process.stderr.write(`no fixture or file named "${wanted}"\n`);
  process.exit(1);
}

const thesis = IndicationThesis.parse(raw);
const result = await assessRecruitability(thesis, {
  asOf: flagValue("--as-of"),
});
const json = JSON.stringify(result, null, 2);
const out = flagValue("--out");
if (out) {
  writeFileSync(out, `${json}\n`);
}
process.stdout.write(`${json}\n`);
