/**
 * build.ts — regenerate the frozen RA evaluation set from ClinicalTrials.gov.
 *
 * Run rarely and deliberately: the OUTPUT (cases.json) is the durable
 * artifact; freezing real registry ground truth is what makes the eval
 * reproducible while the live registry keeps moving. Selection criteria are
 * code, not judgment, so a regeneration is auditable:
 *
 *   PREDICTION CASES — condition "rheumatoid arthritis", COMPLETED,
 *   INTERVENTIONAL, enrollment >= 100, >= 5 sites, usable dates. Ground
 *   truth = what the trial actually did (window + endpoint-corrected
 *   enrolling months). Baseline ratios are stamped by evals run.ts --stamp.
 *
 *   FAILURE CASES — TERMINATED/WITHDRAWN in the same condition whose
 *   registry-stated reason mentions enrollment/recruitment/accrual. These
 *   are the failure mode the module exists to predict; the eval asserts the
 *   module's registry sweep still surfaces them.
 *
 *   bun evals/rheumatoid-arthritis/build.ts        # rewrites cases.json
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  enrollmentMonths,
  monthsBetween,
  searchTrials,
} from "../../managed/trial-recruitment-forecaster/ctgov.ts";

const CONDITION = "rheumatoid arthritis";
const MAX_PREDICTION_CASES = 12;

/**
 * Documented exclusions — cases the harness structurally cannot predict.
 * An exclusion needs a reason; silent removal would make the eval a liar.
 */
const EXCLUDE: Record<string, string> = {
  NCT02187055:
    "no usable precedent velocities predate its start date (registry condition indexing) — the harness cannot produce a prediction, so it cannot be a prediction case",
};

/**
 * Known misses — kept IN the set as informative ground truth, but the hard
 * factor-of-actual cap does not apply; baseline drift (P3) still does.
 */
const KNOWN_MISS: Record<string, string> = {
  NCT01194414:
    "SC-vs-IV administration switch study: enrolled 1262 patients in ~5 months by drawing on patients already established on therapy — structurally faster than de-novo enrollment, which is what the model simulates",
  NCT01202760:
    "documented model limits dominate at this scale: RA crowding penalty + per-site velocity scale-transfer (see NEXT.md); kept to measure those limits, not to pass",
};
const MAX_FAILURE_CASES = 6;
const ENROLLMENT_REASON = /enrol|recruit|accrual/i;

const [completed, stopped] = await Promise.all([
  searchTrials({
    condition: CONDITION,
    pageSize: 300,
    statuses: ["COMPLETED"],
  }),
  searchTrials({
    condition: CONDITION,
    pageSize: 300,
    statuses: ["TERMINATED", "WITHDRAWN"],
  }),
]);

const predictionCases = completed.trials
  .filter(
    (t) =>
      t.studyType === "INTERVENTIONAL" &&
      !(t.nctId in EXCLUDE) &&
      (t.enrollment ?? 0) >= 100 &&
      t.siteCount >= 5 &&
      monthsBetween(t.startDate, t.primaryCompletionDate) !== undefined
  )
  .sort((a, b) => (b.enrollment ?? 0) - (a.enrollment ?? 0))
  .slice(0, MAX_PREDICTION_CASES)
  .map((t) => {
    const windowMonths = monthsBetween(t.startDate, t.primaryCompletionDate);
    return {
      actual: {
        enrolling_months_estimate: Math.round(
          enrollmentMonths(windowMonths ?? 0, t.primaryTimeFrames)
        ),
        enrollment: t.enrollment,
        primary_completion_date: t.primaryCompletionDate,
        site_count: t.siteCount,
        start_date: t.startDate,
        window_months: windowMonths,
      },
      known_miss: KNOWN_MISS[t.nctId] ?? null,
      nct_id: t.nctId,
      phases: t.phases,
      title: t.title,
      why_in_set:
        KNOWN_MISS[t.nctId] ??
        "Completed interventional RA trial, >=100 patients, >=5 sites — ground truth for the enrolling-months prediction.",
    };
  });

const failureCases = stopped.trials
  .filter((t) => t.whyStopped && ENROLLMENT_REASON.test(t.whyStopped))
  .slice(0, MAX_FAILURE_CASES)
  .map((t) => ({
    nct_id: t.nctId,
    title: t.title,
    why_in_set:
      "RA trial the registry says died of the exact failure mode this module predicts.",
    why_stopped: t.whyStopped,
  }));

const artifact = {
  baselines: null,
  built_at: new Date().toISOString().slice(0, 10),
  condition: CONDITION,
  excluded: EXCLUDE,
  failure_cases: failureCases,
  prediction_cases: predictionCases,
  registry_totals: { completed: completed.total, stopped: stopped.total },
  selection:
    "COMPLETED+INTERVENTIONAL, enrollment>=100, sites>=5, usable dates, largest-first (prediction); TERMINATED/WITHDRAWN with enrollment-related why_stopped (failure).",
};

const out = join(dirname(fileURLToPath(import.meta.url)), "cases.json");
writeFileSync(out, `${JSON.stringify(artifact, null, 2)}\n`);
process.stdout.write(
  `froze ${predictionCases.length} prediction cases + ${failureCases.length} failure cases -> ${out}\n`
);
