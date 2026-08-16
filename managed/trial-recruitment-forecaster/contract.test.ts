/**
 * Contract tests over the published schemas and the committed real-run
 * examples: the interpretability block is REQUIRED by the output schema,
 * the checked-in examples carry it and validate, and removing it makes
 * validation fail. No network, no key — pure artifact checks.
 */

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  type InterpretabilityLike,
  interpretabilityViolations,
} from "./interpretability-invariants.ts";

const schemasDir = join(import.meta.dir, "../../schemas");
const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

const outputSchema = readJson(join(schemasDir, "output.schema.json"));
const inputSchema = readJson(join(schemasDir, "input.schema.json"));
const interpretabilitySchema = readJson(
  join(schemasDir, "interpretability.schema.json")
);
const contractLock = readJson(join(schemasDir, "..", "contract-lock.json"));

const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(interpretabilitySchema);
const validateOutput = ajv.compile(outputSchema);
const validateInput = ajv.compile(inputSchema);
const validateInterpretability = ajv.compile(interpretabilitySchema);

const exampleNames = [
  "dupi-eoe-2018-hindcast.result.json",
  "irak4-ra-sourced.result.json",
];
const examples = exampleNames.map((name) => ({
  name,
  payload: readJson(join(schemasDir, "examples", name)),
}));

const formatErrors = (errors: unknown): string =>
  JSON.stringify(errors, null, 2);

describe("output schema requires interpretability", () => {
  test("interpretability is a required top-level key", () => {
    expect(outputSchema.required as string[]).toContain("interpretability");
  });

  for (const { name, payload } of examples) {
    test(`${name} validates against the output schema`, () => {
      const ok = validateOutput(payload);
      expect(ok, formatErrors(validateOutput.errors)).toBe(true);
    });

    test(`${name} without interpretability FAILS validation`, () => {
      const clone = structuredClone(payload);
      // biome-ignore lint/performance/noDelete: the test is about key absence.
      delete clone.interpretability;
      expect(validateOutput(clone)).toBe(false);
    });

    test(`${name} interpretability block validates standalone`, () => {
      const ok = validateInterpretability(payload.interpretability);
      expect(ok, formatErrors(validateInterpretability.errors)).toBe(true);
    });

    test(`${name} interpretability passes cross-reference invariants`, () => {
      const block = payload.interpretability as InterpretabilityLike;
      expect(interpretabilityViolations(block)).toEqual([]);
    });

    test(`${name} headline result is a stable feasibility token`, () => {
      const block = payload.interpretability as InterpretabilityLike;
      expect([
        "FEASIBLE",
        "FEASIBLE_WITH_RISK",
        "INFEASIBLE_TRIAL_DESIGN",
      ]).toContain(block.headline.result);
    });
  }
});

describe("shared platform contract pin", () => {
  test("vendored schemas match their recorded SHA-256", () => {
    const entries = contractLock.schemas as Record<string, { sha256: string }>;
    for (const [localPath, pinned] of Object.entries(entries)) {
      const bytes = readFileSync(join(schemasDir, "..", localPath));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(
        pinned.sha256
      );
    }
  });

  for (const name of [
    "dupi-eoe-2018-hindcast.request.json",
    "irak4-ra-sourced.request.json",
  ]) {
    test(`${name} validates against canonical snake_case thesis`, () => {
      const request = readJson(join(schemasDir, "examples", name));
      expect(validateInput(request), formatErrors(validateInput.errors)).toBe(
        true
      );
    });
  }

  test("missing biomarker population is rejected", () => {
    const request = readJson(
      join(schemasDir, "examples", "irak4-ra-sourced.request.json")
    );
    // biome-ignore lint/performance/noDelete: contract absence is under test.
    delete request.biomarker_population;
    expect(validateInput(request)).toBe(false);
  });
});
