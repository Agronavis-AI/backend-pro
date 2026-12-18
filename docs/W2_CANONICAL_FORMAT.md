# W2 Internal Canonical JSON & Salted SHA-256 Contract (v1)

The repository does **not** contain an official Agronavis canonical-JSON specification or official test vectors. This document defines the deterministic internal format used by W2 so backend and offline clients agree without claiming external compatibility. If the official specification becomes available, implement it as `v2`; do not silently change `v1`.

## Versions

- Canonical format: `agronavis.canonical-json.v1`
- Integrity suite: `agronavis.field-record.salted-sha256.v1`
- Hash label on the wire: `SHA-256`

## Canonical core payload

Only these keys are signed:

```text
clientRecordId, fieldId, consent, readings, photos, capturedAt, location
```

`integrity` and any future transport-only fields are excluded. This makes an idempotent replay with a newly generated salt still resolve to the same record.

## Serialization rules

1. Recursively serialize JSON-compatible values only.
2. Sort object keys by UTF-16 code units using JavaScript's default string comparison.
3. Emit compact JSON with no whitespace: `{"key":value}` / `[value,...]`.
4. Preserve array order.
5. Omit object properties whose value is `undefined`; reject `undefined` array elements.
6. Reject `NaN`, `Infinity`, `-Infinity`, `BigInt`, functions, symbols, and non-plain objects.
7. Normalize `-0` to `0`; leave other finite numbers to `JSON.stringify`.
8. Serialize strings with `JSON.stringify`, preserving Unicode characters directly (no ASCII escaping).

## Salt and digest

- Salt: 32 cryptographically secure random bytes, unpadded Base64URL (43 characters), generated in the browser when a capture draft starts and persisted server-side. Reusing the draft salt for the review preview and final submission makes the displayed hash identical to the submitted hash.
- Digest: `SHA-256(utf8(salt + canonicalCorePayload))`, lowercase 64-character hex.
- Verification: server recomputes the digest and compares with `crypto.timingSafeEqual`.

## Fixed internal test vector

Core payload (displayed as normal JSON; the canonical output below is sorted):

```json
{
  "clientRecordId": "vector-1",
  "fieldId": "00000000-0000-4000-8000-000000000001",
  "consent": {
    "obtained": true,
    "capturedAt": "2026-12-15T10:00:00.000Z",
    "method": "verbal_in_person"
  },
  "readings": [{ "readingType": "water_tube_depth", "value": -4.5, "unit": "cm" }],
  "photos": [],
  "capturedAt": "2026-12-15T10:01:00.000Z",
  "location": {
    "latitude": 22.72,
    "longitude": 88.48,
    "accuracyMeters": 5.2,
    "capturedAt": "2026-12-15T10:00:30.000Z"
  }
}
```

Salt:

```text
abcdefghijklmnopabcdefghijklmnop
```

Canonical output:

```json
{"capturedAt":"2026-12-15T10:01:00.000Z","clientRecordId":"vector-1","consent":{"capturedAt":"2026-12-15T10:00:00.000Z","method":"verbal_in_person","obtained":true},"fieldId":"00000000-0000-4000-8000-000000000001","location":{"accuracyMeters":5.2,"capturedAt":"2026-12-15T10:00:30.000Z","latitude":22.72,"longitude":88.48},"photos":[],"readings":[{"readingType":"water_tube_depth","unit":"cm","value":-4.5}]}
```

Expected digest:

```text
e2d6d7ba596ebfd3ae3004589fd34aed617c1c30937dfac0896289f67b2f8725
```

## External dependencies still unresolved

- Official Agronavis canonical JSON test vectors (compatibility cannot be asserted).
- Official water-tube reading thresholds, units, and agronomy rules. W2 stores the captured values and units as supplied; it does not invent classification logic.
