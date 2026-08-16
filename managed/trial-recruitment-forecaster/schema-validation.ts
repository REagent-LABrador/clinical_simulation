import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";

const schemasDir = join(import.meta.dir, "../../schemas");
const readSchema = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(schemasDir, name), "utf8")) as Record<
    string,
    unknown
  >;

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateThesis = ajv.compile(readSchema("input.schema.json"));
const validateInterpretability = ajv.compile(
  readSchema("interpretability.schema.json")
);

export class PublicContractError extends Error {
  readonly reasonCode: "INPUT_SCHEMA_INVALID" | "OUTPUT_SCHEMA_INVALID";

  constructor(
    reasonCode: "INPUT_SCHEMA_INVALID" | "OUTPUT_SCHEMA_INVALID",
    details: string
  ) {
    super(details);
    this.name = "PublicContractError";
    this.reasonCode = reasonCode;
  }
}

const errorSummary = (errors: typeof validateThesis.errors): string =>
  (errors ?? [])
    .slice(0, 5)
    .map((error) => `${error.instancePath || "<root>"} ${error.message}`)
    .join("; ");

export function assertPublicIndicationThesis(value: unknown): void {
  if (!validateThesis(value)) {
    throw new PublicContractError(
      "INPUT_SCHEMA_INVALID",
      errorSummary(validateThesis.errors)
    );
  }
}

export function assertSharedInterpretability(value: unknown): void {
  if (!validateInterpretability(value)) {
    throw new PublicContractError(
      "OUTPUT_SCHEMA_INVALID",
      errorSummary(validateInterpretability.errors)
    );
  }
}
