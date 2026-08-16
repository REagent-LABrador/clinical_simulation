/**
 * Rules of the LABrador interpretability contract that a JSON Schema cannot
 * express, as pure checks over a parsed block. Used by the contract tests
 * against both builder output and the committed examples.
 *
 *   - IDs are unique within their collection;
 *   - every evidence_id / assumption_id / metric_id reference resolves;
 *   - numeric values carry units; null metrics carry an explaining limitation
 *     (by convention at field_path `output.<metric id minus prefix>`);
 *   - metrics reference evidence or assumptions, or are flagged UNTAGGED_VALUE;
 *   - empty counterfactual/evidence arrays are explained by a limitation;
 *   - strictly JSON-serializable: no undefined, no NaN, no Infinity.
 *
 * The checker is structurally typed on purpose: it must be able to judge a
 * parsed example file without importing the builder.
 */

type ValuedRef = {
  path?: string;
  unit: string | null;
  value: number | string | boolean | null;
};

export type InterpretabilityLike = {
  assumptions: {
    id: string;
    unit: string | null;
    value: number | string | boolean | null;
  }[];
  counterfactuals: unknown[];
  evidence: { id: string }[];
  headline: { result: string };
  limitations: { code: string; field_path: string | null; message: string }[];
  lineage: { output_path: string }[];
  metrics: {
    assumption_ids: string[];
    evidence_ids: string[];
    id: string;
    unit: string;
    value: number | null;
  }[];
  steps: {
    assumption_ids: string[];
    evidence_ids: string[];
    id: string;
    inputs: ValuedRef[];
    result: ValuedRef;
  }[];
  uncertainty: { intervals: { metric_id: string }[] };
};

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      dupes.add(id);
    }
    seen.add(id);
  }
  return [...dupes];
}

function walkJsonStrictness(value: unknown, path: string, out: string[]): void {
  if (value === undefined) {
    out.push(`${path}: undefined is not representable in JSON`);
    return;
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    out.push(`${path}: non-finite number (NaN/Infinity)`);
    return;
  }
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) {
      walkJsonStrictness(v, `${path}[${i}]`, out);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      walkJsonStrictness(v, `${path}.${k}`, out);
    }
  }
}

function checkValuedRef(ref: ValuedRef, where: string, out: string[]): void {
  if (typeof ref.value === "number" && !ref.unit) {
    out.push(`${where}: numeric value ${ref.value} has no unit`);
  }
}

const METRIC_ID_PREFIX = /^metric\./;

function checkUniqueIds(block: InterpretabilityLike, out: string[]): void {
  const collections: [string, string[]][] = [
    ["metrics", block.metrics.map((m) => m.id)],
    ["steps", block.steps.map((s) => s.id)],
    ["evidence", block.evidence.map((e) => e.id)],
    ["assumptions", block.assumptions.map((a) => a.id)],
  ];
  for (const [name, ids] of collections) {
    for (const dupe of duplicates(ids)) {
      out.push(`${name}: duplicate id "${dupe}"`);
    }
  }
}

function checkReferences(block: InterpretabilityLike, out: string[]): void {
  const evidenceIds = new Set(block.evidence.map((e) => e.id));
  const assumptionIds = new Set(block.assumptions.map((a) => a.id));
  const metricIds = new Set(block.metrics.map((m) => m.id));
  const referencing = [
    ...block.metrics.map((m) => ({ item: m, kind: "metric" })),
    ...block.steps.map((s) => ({ item: s, kind: "step" })),
  ];
  for (const { item, kind } of referencing) {
    for (const id of item.evidence_ids) {
      if (!evidenceIds.has(id)) {
        out.push(`${kind} ${item.id}: unresolved evidence_id "${id}"`);
      }
    }
    for (const id of item.assumption_ids) {
      if (!assumptionIds.has(id)) {
        out.push(`${kind} ${item.id}: unresolved assumption_id "${id}"`);
      }
    }
  }
  for (const interval of block.uncertainty.intervals) {
    if (!metricIds.has(interval.metric_id)) {
      out.push(`uncertainty: unresolved metric_id "${interval.metric_id}"`);
    }
  }
}

function checkMetrics(block: InterpretabilityLike, out: string[]): void {
  for (const metric of block.metrics) {
    if (metric.value !== null && !metric.unit) {
      out.push(`metric ${metric.id}: numeric value has no unit`);
    }
    if (metric.value === null) {
      const fieldPath = `output.${metric.id.replace(METRIC_ID_PREFIX, "")}`;
      const explained = block.limitations.some(
        (l) => l.field_path === fieldPath
      );
      if (!explained) {
        out.push(
          `metric ${metric.id}: null value without a limitation at ${fieldPath}`
        );
      }
    }
    const tagged =
      metric.evidence_ids.length > 0 || metric.assumption_ids.length > 0;
    const untaggedFlag = block.limitations.some(
      (l) => l.code === "UNTAGGED_VALUE" && l.message.includes(metric.id)
    );
    // A null (unknown) metric is explained by its limitation, checked above;
    // there is nothing for evidence/assumptions to support.
    if (!(tagged || untaggedFlag || metric.value === null)) {
      out.push(
        `metric ${metric.id}: no evidence/assumption links and no UNTAGGED_VALUE limitation`
      );
    }
  }
}

function checkUnits(block: InterpretabilityLike, out: string[]): void {
  for (const step of block.steps) {
    for (const [i, input] of step.inputs.entries()) {
      checkValuedRef(input, `step ${step.id} inputs[${i}]`, out);
    }
    checkValuedRef(step.result, `step ${step.id} result`, out);
  }
  for (const assumption of block.assumptions) {
    checkValuedRef(assumption, `assumption ${assumption.id}`, out);
  }
}

function checkExplainedAbsences(
  block: InterpretabilityLike,
  out: string[]
): void {
  if (
    block.counterfactuals.length === 0 &&
    !block.limitations.some((l) => l.code === "COUNTERFACTUAL_NOT_APPLICABLE")
  ) {
    out.push(
      "counterfactuals: empty without a COUNTERFACTUAL_NOT_APPLICABLE limitation"
    );
  }
  if (
    block.evidence.length === 0 &&
    !block.limitations.some((l) => l.code === "NO_EVIDENCE_RETRIEVED")
  ) {
    out.push("evidence: empty without a NO_EVIDENCE_RETRIEVED limitation");
  }
}

/** Returns a list of violations; a conforming block returns []. */
export function interpretabilityViolations(
  block: InterpretabilityLike
): string[] {
  const out: string[] = [];
  checkUniqueIds(block, out);
  checkReferences(block, out);
  checkMetrics(block, out);
  checkUnits(block, out);
  checkExplainedAbsences(block, out);
  walkJsonStrictness(block, "interpretability", out);
  return out;
}
