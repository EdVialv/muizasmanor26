#!/usr/bin/env node
// Database quality-control report for the manor/heritage database.
//
// READ-ONLY by construction: every query runs inside
// `begin transaction read only`, so Postgres itself rejects any write.
// Writes a Markdown + JSON report to --out-dir.
//
// Usage:
//   npm run qc -- --out-dir qc-output [--db-url postgres://...]
//     [--source-report docs/day11-dry-run-output/day11-dry-run-report.json]
//     [--source-system manasvietas_blogspot]
//     [--check-images] [--image-limit 500]
//     [--sample-limit 25] [--json-limit 5000] [--only check_id,check_id]
//
// Connects via SUPABASE_DB_URL (loaded from .env.local when not set) unless
// --db-url overrides it, same as scripts/import/runImport.ts.
// Exit code is 1 when any "error"-severity check has findings, so this can
// gate CI or an import run.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool, type PoolClient } from "pg";
import { QC_CHECKS, type QcCheck } from "./checks";
import { checkImageLinks } from "./imageLinks";
import {
  redactConnectionString,
  renderMarkdown,
  summarize,
  type QcCheckResult,
  type QcReport,
  type SourceComparison,
} from "./report";

export interface Args {
  dbUrl: string;
  outDir: string;
  sourceReport: string | null;
  sourceSystem: string;
  checkImages: boolean;
  imageLimit: number;
  sampleLimit: number;
  jsonLimit: number;
  only: string[] | null;
}

function positiveInt(flag: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${flag} must be a positive integer`);
  return value;
}

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): Args {
  const get = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const has = (flag: string) => argv.includes(flag);

  const outDir = get("--out-dir");
  if (!outDir) throw new Error("usage: --out-dir <dir> [--db-url <url>] (see header)");
  const dbUrl = get("--db-url") ?? env.SUPABASE_DB_URL;
  if (!dbUrl) throw new Error("set SUPABASE_DB_URL (e.g. in .env.local) or pass --db-url");

  const onlyRaw = get("--only");
  const only = onlyRaw
    ? onlyRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : null;
  if (only) {
    const unknown = only.filter((id) => !QC_CHECKS.some((c) => c.id === id));
    if (unknown.length > 0) throw new Error(`unknown check id(s): ${unknown.join(", ")}`);
  }

  return {
    dbUrl,
    outDir,
    sourceReport: get("--source-report") ?? null,
    sourceSystem: get("--source-system") ?? "manasvietas_blogspot",
    checkImages: has("--check-images"),
    imageLimit: positiveInt("--image-limit", get("--image-limit"), 500),
    sampleLimit: positiveInt("--sample-limit", get("--sample-limit"), 25),
    jsonLimit: positiveInt("--json-limit", get("--json-limit"), 5000),
    only,
  };
}

async function countsBy(client: PoolClient, sql: string): Promise<Record<string, number>> {
  const { rows } = await client.query<{ key: string; n: string }>(sql);
  return Object.fromEntries(rows.map((r) => [r.key, Number(r.n)]));
}

export async function runCheck(
  client: PoolClient,
  check: QcCheck,
  jsonLimit: number,
): Promise<QcCheckResult> {
  const meta = {
    id: check.id,
    area: check.area,
    severity: check.severity,
    title: check.title,
    hint: check.hint,
  };
  // A savepoint keeps one failing check (e.g. a table missing on an older
  // schema) from aborting the whole read-only transaction.
  await client.query("savepoint qc_check");
  try {
    const count = await client.query<{ n: string }>(`select count(*) as n from (${check.sql}) q`);
    const sample = await client.query(`select * from (${check.sql}) q limit ${jsonLimit}`);
    await client.query("release savepoint qc_check");
    return { check: meta, count: Number(count.rows[0].n), sample: sample.rows, error: null };
  } catch (error) {
    await client.query("rollback to savepoint qc_check");
    return {
      check: meta,
      count: 0,
      sample: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

interface DryRunReportShape {
  totalPosts: number;
  scopeDecisionCounts?: Record<string, number>;
}

async function compareWithSource(
  client: PoolClient,
  reportFile: string,
  sourceSystem: string,
): Promise<SourceComparison> {
  const source = JSON.parse(readFileSync(reportFile, "utf8")) as DryRunReportShape;
  const { rows } = await client.query<{ status: string; n: string }>(
    `select status::text, count(*) as n from staging_heritage_objects
      where source_system = $1 group by status`,
    [sourceSystem],
  );
  const byStatus = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  const staged = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const archived = byStatus.archived_out_of_scope ?? 0;
  const imported = await client.query<{ n: string }>(
    `select count(*) as n from heritage_objects where source_system = $1`,
    [sourceSystem],
  );
  return {
    sourceSystem,
    reportFile,
    expectedPosts: source.totalPosts,
    expectedInScope: source.scopeDecisionCounts?.in_scope ?? null,
    expectedOutOfScope: source.scopeDecisionCounts?.archived_out_of_scope ?? null,
    stagedRows: staged,
    stagedArchived: archived,
    stagedNotArchived: staged - archived,
    importedObjects: Number(imported.rows[0].n),
  };
}

export async function buildReport(pool: Pool, args: Args): Promise<QcReport> {
  const checks = args.only ? QC_CHECKS.filter((c) => args.only!.includes(c.id)) : QC_CHECKS;
  const client = await pool.connect();
  try {
    await client.query("begin transaction read only");

    const tableCounts = await countsBy(
      client,
      `select 'heritage_objects' as key, count(*) as n from heritage_objects
       union all select 'staging_heritage_objects', count(*) from staging_heritage_objects
       union all select 'object_images', count(*) from object_images
       union all select 'object_contacts', count(*) from object_contacts
       union all select 'object_historical_owner_families', count(*) from object_historical_owner_families`,
    );
    const stagingStatusCounts = await countsBy(
      client,
      `select status::text as key, count(*) as n from staging_heritage_objects group by 1 order by 1`,
    );
    const objectStatusCounts = await countsBy(
      client,
      `select status::text as key, count(*) as n from heritage_objects group by 1 order by 1`,
    );

    const results: QcCheckResult[] = [];
    for (const check of checks) results.push(await runCheck(client, check, args.jsonLimit));

    const source = args.sourceReport
      ? await compareWithSource(client, args.sourceReport, args.sourceSystem)
      : null;

    let imageUrls: string[] = [];
    if (args.checkImages) {
      const { rows } = await client.query<{ url: string }>(
        `select distinct source_image_url as url from object_images order by 1`,
      );
      imageUrls = rows.map((r) => r.url);
    }
    await client.query("commit");

    let imageLinks: QcReport["imageLinks"] = null;
    if (args.checkImages) {
      const toCheck = imageUrls.slice(0, args.imageLimit);
      const linkResults = await checkImageLinks(toCheck);
      imageLinks = {
        checked: toCheck.length,
        totalDistinct: imageUrls.length,
        broken: linkResults.filter((r) => !r.ok),
      };
    }

    return {
      generatedAt: new Date().toISOString(),
      database: redactConnectionString(args.dbUrl),
      tableCounts,
      stagingStatusCounts,
      objectStatusCounts,
      results,
      source,
      imageLinks,
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function main(): Promise<void> {
  if (!process.env.SUPABASE_DB_URL && existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }
  const args = parseArgs(process.argv.slice(2));
  const pool = new Pool({ connectionString: args.dbUrl });
  try {
    const report = await buildReport(pool, args);
    mkdirSync(args.outDir, { recursive: true });
    writeFileSync(join(args.outDir, "qc-report.json"), JSON.stringify(report, null, 2));
    writeFileSync(join(args.outDir, "qc-report.md"), renderMarkdown(report, args.sampleLimit));

    const failing = summarize(report.results);
    const failed = report.results.filter((r) => r.error);
    console.log(
      `QC: ${report.results.length} checks; with findings - error ${failing.error}, warning ${failing.warning}, info ${failing.info}; check failures ${failed.length}. Report: ${args.outDir}/qc-report.md`,
    );
    if (failing.error > 0 || failed.length > 0) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
