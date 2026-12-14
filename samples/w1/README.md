# W1 - Farm Field GeoJSON Verification

## Scope
Offline synthetic sample data and validation evidence for W1.
No production database or live farm records were accessed or modified.

## Generated files
- boro-rice-fields.geojson: Four clean synthetic GeoJSON features.
- validation-report.json: Results from eight synthetic validation fixtures.
- generate-samples.ts: Clean GeoJSON generator.
- generate-validation-report.ts: Validation report generator.

## Sample districts
- North 24 Parganas, West Bengal
- Nadia, West Bengal

All coordinates and records are synthetic. They do not represent real farm boundaries.

## Provisional thresholds
- Tiny: calculated area below 0.1 acre.
- Huge: calculated area above 1 acre.
- Area mismatch: difference above 10%.

These are demo values, not official or maintainer-approved standards. They require maintainer confirmation before production use.

## Validation flags
- INVALID_GEOMETRY: Polygon failed geometry validation.
- INVALID_AREA: Stored or calculated area is not positive and finite.
- AREA_MISMATCH: Stored area differs from calculated area beyond tolerance.
- TINY_FIELD: Calculated area is below the tiny threshold.
- HUGE_FIELD: Calculated area exceeds the huge threshold.
- DUPLICATE_FIELD: Two fields have identical geometry; both are flagged.
- OVERLAPPING_FIELD: Two valid polygons overlap; both are flagged.

## Synthetic validation results
Eight fixtures exercise the validation rules:
- 1 tiny field
- 1 huge field
- 1 area mismatch
- 1 self-intersecting polygon
- 2 duplicate flags
- 2 overlap flags

The self-intersecting fixture produces two geometry issues: INVALID_RING and SELF_INTERSECTION. Therefore, INVALID_GEOMETRY count 2 means two issue flags on one fixture.

## Regenerate
Run from repository root:

    npx tsx samples/w1/generate-samples.ts
    npx tsx samples/w1/generate-validation-report.ts

## Limitations
- Synthetic data only; not real agricultural data.
- Thresholds require maintainer confirmation.
- Geometry validation has not been certified for every complex polygon.
- Pairwise duplicate and overlap checks may not scale efficiently to large datasets.
- Actual farm_fields export requires authorized demo/dev database access and a verified dataset.
- No production database access is included in this work.
