/**
 * build.ts — freeze US geographic arthritis-prevalence data for site-planning
 * and afflicted-population context. The OUTPUT (us-arthritis-geography.json)
 * is the durable artifact; regeneration is a deliberate, reviewable act.
 *
 * SOURCES (both public domain, no key, pulled live at build time):
 *   - CDC BRFSS state-level survey prevalence (data.cdc.gov dttw-5yxu)
 *   - CDC PLACES county-level model-based prevalence WITH population
 *     denominators (data.cdc.gov swc5-untb)
 *
 * THE TWO TRAPS, encoded in the artifact rather than a footnote:
 *   - Every number here is the CDC 5-condition ARTHRITIS COMPOSITE
 *     (RA + OA + gout + lupus + fibromyalgia), NOT rheumatoid arthritis.
 *   - For an RA estimate, multiply the geography's ADULT POPULATION by the
 *     cited RA prevalence range (0.004-0.01, claims-validated) — never scale
 *     the composite, and never use self-reported "RA" (7x inflated).
 *
 *   bun managed/trial-recruitment-forecaster/fixtures/epi/geography/build.ts
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BRFSS_URL =
  "https://data.cdc.gov/resource/dttw-5yxu.json?topic=Arthritis&year=2023&break_out=Overall&$limit=300";
const PLACES_URL =
  "https://data.cdc.gov/resource/swc5-untb.json?measureid=ARTHRITIS&datavaluetypeid=CrdPrv&$limit=4000";
const TOP_COUNTIES = 100;

type BrfssRow = {
  confidence_limit_high?: string;
  confidence_limit_low?: string;
  data_value?: string;
  locationdesc?: string;
  response?: string;
};
type PlacesRow = {
  data_value?: string;
  locationname?: string;
  stateabbr?: string;
  totalpopulation?: string;
};

const [brfssRes, placesRes] = await Promise.all([
  fetch(BRFSS_URL),
  fetch(PLACES_URL),
]);
if (!(brfssRes.ok && placesRes.ok)) {
  throw new Error(
    `fetch failed: BRFSS ${brfssRes.status}, PLACES ${placesRes.status}`
  );
}
const brfss = (await brfssRes.json()) as BrfssRow[];
const places = (await placesRes.json()) as PlacesRow[];

const states = brfss
  .filter((r) => r.response === "Yes" && r.data_value && r.locationdesc)
  .map((r) => ({
    arthritis_composite_prevalence_pct: Number(r.data_value),
    ci: [Number(r.confidence_limit_low), Number(r.confidence_limit_high)],
    location: r.locationdesc,
    source:
      "CDC BRFSS 2023, dataset dttw-5yxu (survey, adults 18+, doctor-diagnosed composite)",
  }))
  .sort((a, b) => (a.location ?? "").localeCompare(b.location ?? ""));

const counties = places
  .filter((r) => r.data_value && r.totalpopulation && r.locationname)
  .map((r) => {
    const pct = Number(r.data_value);
    const pop = Number(r.totalpopulation);
    return {
      afflicted_estimate_composite: Math.round((pct / 100) * pop),
      arthritis_composite_prevalence_pct: pct,
      county: r.locationname,
      state: r.stateabbr,
      total_population: pop,
    };
  })
  .sort(
    (a, b) => b.afflicted_estimate_composite - a.afflicted_estimate_composite
  )
  .slice(0, TOP_COUNTIES);

const artifact = {
  built_at: new Date().toISOString().slice(0, 10),
  caveats: [
    "COMPOSITE, NOT RA: every prevalence here is the CDC 5-condition arthritis composite (RA+OA+gout+lupus+fibromyalgia). RA itself is ~0.4-1.0% of US adults.",
    "For an RA estimate: geography adult population x ra_scaling.prevalence_range. Never scale the composite by a ratio, and never use self-reported RA (7x inflated per doi:10.5888/pcd22.240393).",
    "PLACES county values are model-based small-area estimates, not direct surveys; afflicted_estimate_composite = prevalence x total population (all ages denominator as published).",
  ],
  counties_top_by_afflicted: counties,
  ra_scaling: {
    note: "Claims-validated diagnosed RA prevalence among US adults; use as the multiplier on adult population for an RA-afflicted estimate.",
    prevalence_range: [0.004, 0.01],
    source:
      "doi:10.1007/s00296-017-3726-1 (0.41-0.54% commercially insured, 2004-2014); upper bound from the commonly cited 0.6-1.0% (doi:10.1002/art.23177)",
  },
  sources: {
    brfss: BRFSS_URL,
    international_note:
      "Country-level disease-specific prevalence (incl. RA, cause_id 627): IHME GBD Results Tool (vizhub.healthdata.org/gbd-results) — 204 countries, free NON-COMMERCIAL license, CSV export, no API.",
    places: PLACES_URL,
  },
  states,
};

const out = join(
  dirname(fileURLToPath(import.meta.url)),
  "us-arthritis-geography.json"
);
writeFileSync(out, `${JSON.stringify(artifact, null, 2)}\n`);
process.stdout.write(
  `froze ${states.length} states/territories + top ${counties.length} counties -> ${out}\n`
);
