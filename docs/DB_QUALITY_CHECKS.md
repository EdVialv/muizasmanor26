# Database quality checks

`npm run qc` produces a read-only quality report for the development (or any)
database: `qc-report.md` for people and `qc-report.json` with every finding
(up to `--json-limit` rows per check).

```bash
# SUPABASE_DB_URL comes from .env.local, same as the importer
npm run qc -- --out-dir qc-output \
  --source-report docs/day11-dry-run-output/day11-dry-run-report.json \
  --source-system manasvietas_blogspot \
  --check-images --image-limit 500
```

## Safety

- Every query runs inside `begin transaction read only`; Postgres rejects any
  write. Each check also runs under a savepoint, so a check that fails on an
  older schema is reported as failed instead of aborting the run.
- The connection string's password is redacted before it goes into a report.
- `qc-output/` is git-ignored: reports can contain contact data.
- Exit code is `1` when any error-severity check has findings or a check
  fails, so the command can gate an import or CI job.

## What is checked

The full list with SQL lives in `scripts/qc/checks.ts` (33 checks).

| Area      | Checks                                                                                                                                                                                                                                                                                                                           |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staging   | missing coordinates, coordinates outside Latvia, duplicate slugs, orphan `parent_external_source_id`, `imported` rows whose object was deleted, `needs_review` reasons                                                                                                                                                           |
| Objects   | outside Latvia (incl. swapped lat/lon), low-precision coordinates, identical coordinates, near-duplicates (similar name within 20 m), same name in one municipality, blank required text, invalid source URL / slug, future or stale verification dates, published without a visible image, drift from the staged source version |
| Hierarchy | child > 5 km from parent, published child of unpublished parent, unusual parent type                                                                                                                                                                                                                                             |
| Images    | no primary image, primary image `not_cleared`, missing alt text, same URL on several objects or twice on one object, rights pending review, optional broken-link HTTP check                                                                                                                                                      |
| Related   | malformed email/phone/website contacts, public personal contacts without `legal_basis_note`, several primary contacts per type, implausible family ownership years                                                                                                                                                               |
| Source    | with `--source-report`: staged row counts per scope decision vs the Day 11 dry-run report of `muizasdb_pic.xlsx`                                                                                                                                                                                                                 |

The Latvia bounding box is `LATVIA_BBOX` from `scripts/import/rawDatasetTransform.ts`,
so the importer and QC agree on what "outside Latvia" means.

## Broken image links

`--check-images` sends a `HEAD` (falling back to a one-byte ranged `GET`) to
each distinct `object_images.source_image_url`, 8 at a time, 10 s timeout.
A non-2xx status, a network error or an HTML response (soft 404) counts as
broken. `--image-limit` caps how many URLs are checked per run.

## Tests

`npx vitest run scripts/qc` covers the pure parts. Set `QC_TEST_DB_URL` to a
database with all migrations applied to also execute every check's SQL.
