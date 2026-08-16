/**
 * run.ts — smoke-test and validate the module against the frozen RA set.
 *
 *   bun run eval:ra            # assert against stamped baselines; exit 1 on failure
 *   bun run eval:ra --stamp    # (re)stamp baselines from a fresh run — do this
 *                              # once at freeze time, and only deliberately after
 *
 * WHAT IT CHECKS
 *   Prediction cases (network, no API key):
 *     P1 every frozen case yields a finite prediction (no skips, no NaN);
 *     P2 prediction within a hard sanity cap of the trial's actual
 *        enrolling months (factor HARD_CAP);
 *     P3 prediction within DRIFT_BAND of the stamped baseline — catches
 *        silent model/regression drift while tolerating registry movement.
 *   Failure cases (network):
 *     F1 the registry still states an enrollment-related stop reason
 *        (ground-truth durability);
 *     F2 the module's own terminated/withdrawn sweep surfaces the case —
 *        the failedPrecedents pipeline still sees what it exists to see.
 *
 * The frozen artifact is cases.json (built by build.ts). This runner never
 * mutates it except under --stamp, which fills `baselines` only.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  getTrial,
  searchTrials,
} from "../../managed/trial-recruitment-forecaster/ctgov.ts";

const HARD_CAP = 5;
const DRIFT_BAND = 2;
const ENROLLMENT_REASON = /enrol|recruit|accrual/i;

const here = dirname(fileURLToPath(import.meta.url));
const casesPath = join(here, "cases.json");
const artifact = JSON.parse(readFileSync(casesPath, "utf8")) as {
  baselines: Record<string, { predicted_months: number; ratio: number }> | null;
  failure_cases: { nct_id: string; why_stopped: string }[];
  condition: string;
  prediction_cases: {
    actual: { enrolling_months_estimate: number };
    known_miss: string | null;
    nct_id: string;
  }[];
};

const stamp = process.argv.includes("--stamp");
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail: string) => {
  results.push({ detail, name, ok });
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}\n      ${detail}\n`);
};

// --- Prediction cases: one backtest run over the whole frozen panel --------
const ids = artifact.prediction_cases.map((c) => c.nct_id);
const raw = execFileSync(
  "bun",
  [
    join(here, "../../managed/trial-recruitment-forecaster/backtest.ts"),
    "--json",
    ...ids,
  ],
  { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
);
const backtest = JSON.parse(raw) as {
  rows: {
    actualEnrollMonths: number;
    nctId: string;
    simulatedPredictedMonths: number;
  }[];
  skips: { nctId: string; skipped: string }[];
};

check(
  "P1 all frozen cases predicted",
  backtest.skips.length === 0 && backtest.rows.length === ids.length,
  `${backtest.rows.length}/${ids.length} rows, skips: ${backtest.skips.map((s) => s.nctId).join(", ") || "none"}`
);

const stamped: Record<string, { predicted_months: number; ratio: number }> = {};
for (const row of backtest.rows) {
  const ratio = row.simulatedPredictedMonths / row.actualEnrollMonths;
  stamped[row.nctId] = {
    predicted_months: row.simulatedPredictedMonths,
    ratio: Number(ratio.toFixed(3)),
  };
  const missNote = artifact.prediction_cases.find(
    (c) => c.nct_id === row.nctId
  )?.known_miss;
  check(
    `P2 ${row.nctId} ${missNote ? "KNOWN MISS (cap waived, drift still tracked)" : `within factor ${HARD_CAP} of actual`}`,
    missNote
      ? Number.isFinite(ratio)
      : Number.isFinite(ratio) && ratio <= HARD_CAP && ratio >= 1 / HARD_CAP,
    `predicted ${row.simulatedPredictedMonths} vs actual ~${row.actualEnrollMonths} enrolling months (ratio ${ratio.toFixed(2)})${missNote ? ` — ${missNote.slice(0, 80)}` : ""}`
  );
  const base = artifact.baselines?.[row.nctId];
  if (base && !stamp) {
    const drift = ratio / base.ratio;
    check(
      `P3 ${row.nctId} within ${DRIFT_BAND}x of stamped baseline`,
      drift <= DRIFT_BAND && drift >= 1 / DRIFT_BAND,
      `baseline ratio ${base.ratio}, now ${ratio.toFixed(3)} (drift ${drift.toFixed(2)}x)`
    );
  }
}

// --- Failure cases: ground truth + the module's sweep still see them -------
const sweep = await searchTrials({
  condition: artifact.condition,
  pageSize: 300,
  statuses: ["TERMINATED", "WITHDRAWN"],
});
const sweepIds = new Set(sweep.trials.map((t) => t.nctId));
const liveFailures = await Promise.all(
  artifact.failure_cases.map(async (f) => ({
    case: f,
    live: await getTrial(f.nct_id),
  }))
);
for (const { case: f, live } of liveFailures) {
  check(
    `F1 ${f.nct_id} registry reason still enrollment-related`,
    Boolean(live.whyStopped && ENROLLMENT_REASON.test(live.whyStopped)),
    `"${(live.whyStopped ?? "").slice(0, 70)}"`
  );
  check(
    `F2 ${f.nct_id} surfaced by the terminated/withdrawn sweep`,
    sweepIds.has(f.nct_id),
    sweepIds.has(f.nct_id) ? "present in sweep page" : "NOT in first sweep page"
  );
}

if (stamp) {
  artifact.baselines = stamped;
  writeFileSync(casesPath, `${JSON.stringify(artifact, null, 2)}\n`);
  process.stdout.write(
    `\nbaselines stamped for ${Object.keys(stamped).length} cases -> cases.json\n`
  );
}

const failed = results.filter((r) => !r.ok);
process.stdout.write(
  `\n${results.length - failed.length}/${results.length} checks passed.\n`
);
if (failed.length > 0) {
  process.stdout.write(`FAILING: ${failed.map((f) => f.name).join("; ")}\n`);
  process.exit(1);
}
