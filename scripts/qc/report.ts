// Pure report rendering for the QC runner: no database or filesystem access.

import type { QcArea, QcCheck, QcSeverity } from "./checks";
import type { ImageLinkResult } from "./imageLinks";

export interface QcCheckResult {
  check: Pick<QcCheck, "id" | "area" | "severity" | "title" | "hint">;
  count: number;
  sample: Record<string, unknown>[];
  /** Set when the check's SQL itself failed (e.g. missing table on an older schema). */
  error: string | null;
}

export interface SourceComparison {
  sourceSystem: string;
  reportFile: string;
  expectedPosts: number;
  expectedInScope: number | null;
  expectedOutOfScope: number | null;
  stagedRows: number;
  stagedArchived: number;
  stagedNotArchived: number;
  importedObjects: number;
}

export interface QcReport {
  generatedAt: string;
  database: string;
  tableCounts: Record<string, number>;
  stagingStatusCounts: Record<string, number>;
  objectStatusCounts: Record<string, number>;
  results: QcCheckResult[];
  source: SourceComparison | null;
  imageLinks: { checked: number; totalDistinct: number; broken: ImageLinkResult[] } | null;
}

const SEVERITY_LABEL: Record<QcSeverity, string> = {
  error: "🔴 Kļūda",
  warning: "🟠 Brīdinājums",
  info: "🔵 Info",
};

const AREA_LABEL: Record<QcArea, string> = {
  staging: "Importa kandidāti (staging)",
  objects: "Objekti",
  hierarchy: "Hierarhija",
  images: "Attēli",
  related: "Kontakti un dzimtas",
};

/** Hides credentials from a connection string before it goes into a report. */
export function redactConnectionString(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = "***";
    return `${parsed.protocol}//${parsed.username ? `${parsed.username}@` : ""}${parsed.host}${parsed.pathname}`;
  } catch {
    return "(unparseable connection string)";
  }
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text =
    value instanceof Date
      ? value.toISOString()
      : Array.isArray(value)
        ? value.join(", ")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
  const flat = text.replace(/\s+/g, " ").replace(/\|/g, "\\|");
  return flat.length > 120 ? `${flat.slice(0, 117)}...` : flat;
}

export function markdownTable(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const columns = Object.keys(rows[0]);
  const lines = [
    `| ${columns.join(" | ")} |`,
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${columns.map((c) => cell(row[c])).join(" | ")} |`),
  ];
  return lines.join("\n");
}

export function summarize(results: QcCheckResult[]): Record<QcSeverity, number> {
  const failing = { error: 0, warning: 0, info: 0 };
  for (const r of results) if (r.count > 0) failing[r.check.severity] += 1;
  return failing;
}

function countsLine(counts: Record<string, number>): string {
  const entries = Object.entries(counts);
  return entries.length === 0 ? "_nav datu_" : entries.map(([k, v]) => `${k}: ${v}`).join(" · ");
}

function renderSource(source: SourceComparison): string {
  const lines = [
    "## Atbilstība avotam",
    "",
    `Avota pārskats: \`${source.reportFile}\` (source_system \`${source.sourceSystem}\`)`,
    "",
    "| Rādītājs | Avotā | Datubāzē | Starpība |",
    "| --- | ---: | ---: | ---: |",
    `| Ieraksti (posti) | ${source.expectedPosts} | ${source.stagedRows} | ${source.stagedRows - source.expectedPosts} |`,
  ];
  if (source.expectedInScope !== null) {
    lines.push(
      `| In scope | ${source.expectedInScope} | ${source.stagedNotArchived} | ${source.stagedNotArchived - source.expectedInScope} |`,
    );
  }
  if (source.expectedOutOfScope !== null) {
    lines.push(
      `| Archived out of scope | ${source.expectedOutOfScope} | ${source.stagedArchived} | ${source.stagedArchived - source.expectedOutOfScope} |`,
    );
  }
  lines.push(`| Importēti objekti | | ${source.importedObjects} | |`, "");
  return lines.join("\n");
}

export function renderMarkdown(report: QcReport, markdownRowLimit = 25): string {
  const failing = summarize(report.results);
  const out: string[] = [
    "# Muižu datubāzes kvalitātes pārskats",
    "",
    `Ģenerēts: ${report.generatedAt}  `,
    `Datubāze: \`${report.database}\``,
    "",
    "## Kopsavilkums",
    "",
    `- Pārbaudes: ${report.results.length}; ar atradumiem: ${SEVERITY_LABEL.error} ${failing.error}, ${SEVERITY_LABEL.warning} ${failing.warning}, ${SEVERITY_LABEL.info} ${failing.info}`,
    `- Tabulu rindas: ${countsLine(report.tableCounts)}`,
    `- Staging statusi: ${countsLine(report.stagingStatusCounts)}`,
    `- Objektu statusi: ${countsLine(report.objectStatusCounts)}`,
    "",
    "| Pārbaude | Nopietnība | Atradumi |",
    "| --- | --- | ---: |",
    ...report.results.map(
      (r) =>
        `| ${r.check.title} (\`${r.check.id}\`) | ${SEVERITY_LABEL[r.check.severity]} | ${r.error ? "neizdevās" : r.count} |`,
    ),
    "",
  ];

  if (report.source) out.push(renderSource(report.source));

  if (report.imageLinks) {
    out.push(
      "## Attēlu saites",
      "",
      `Pārbaudītas ${report.imageLinks.checked} no ${report.imageLinks.totalDistinct} unikālām saitēm; nestrādā: ${report.imageLinks.broken.length}.`,
      "",
    );
    if (report.imageLinks.broken.length > 0) {
      out.push(
        markdownTable(
          report.imageLinks.broken.map((b) => ({
            url: b.url,
            status: b.status,
            content_type: b.contentType,
            error: b.error,
          })),
        ),
        "",
      );
    }
  }

  const areas = [...new Set(report.results.map((r) => r.check.area))];
  for (const area of areas) {
    const withFindings = report.results.filter(
      (r) => r.check.area === area && (r.count > 0 || r.error),
    );
    if (withFindings.length === 0) continue;
    out.push(`## ${AREA_LABEL[area]}`, "");
    for (const r of withFindings) {
      out.push(`### ${SEVERITY_LABEL[r.check.severity]}: ${r.check.title} — ${r.count}`, "");
      out.push(`${r.check.hint}`, "");
      if (r.error) {
        out.push(`Pārbaude neizdevās: \`${r.error}\``, "");
        continue;
      }
      const shown = r.sample.slice(0, markdownRowLimit);
      out.push(markdownTable(shown), "");
      if (r.count > shown.length) {
        const inJson = r.sample.length >= r.count ? "pilns saraksts" : `pirmie ${r.sample.length}`;
        out.push(`_Rādīti ${shown.length} no ${r.count}; ${inJson} JSON failā._`, "");
      }
    }
  }
  return out.join("\n");
}
