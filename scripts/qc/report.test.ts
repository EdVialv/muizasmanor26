import { describe, expect, it } from "vitest";
import {
  markdownTable,
  redactConnectionString,
  renderMarkdown,
  summarize,
  type QcCheckResult,
  type QcReport,
} from "./report";

const result = (
  severity: "error" | "warning" | "info",
  count: number,
  sample: Record<string, unknown>[] = [],
): QcCheckResult => ({
  check: { id: `c_${severity}_${count}`, area: "objects", severity, title: "T", hint: "H" },
  count,
  sample,
  error: null,
});

describe("redactConnectionString", () => {
  it("hides the password and query string", () => {
    expect(redactConnectionString("postgresql://u:secret@db.example.com:5432/postgres?ssl=1")).toBe(
      "postgresql://u@db.example.com:5432/postgres",
    );
  });

  it("does not echo an unparseable value", () => {
    expect(redactConnectionString("not a url with secret")).not.toContain("secret");
  });
});

describe("markdownTable", () => {
  it("escapes pipes, flattens whitespace and joins arrays", () => {
    const table = markdownTable([{ a: "x|y", b: "line\nbreak", c: ["p", "q"], d: null }]);
    expect(table).toContain("x\\|y");
    expect(table).toContain("line break");
    expect(table).toContain("p, q");
  });

  it("returns empty string for no rows", () => {
    expect(markdownTable([])).toBe("");
  });
});

describe("summarize", () => {
  it("counts checks with findings per severity", () => {
    expect(summarize([result("error", 2), result("error", 0), result("info", 1)])).toEqual({
      error: 1,
      warning: 0,
      info: 1,
    });
  });
});

describe("renderMarkdown", () => {
  const base: QcReport = {
    generatedAt: "2026-12-12T00:00:00.000Z",
    database: "postgresql://u@h/db",
    tableCounts: { heritage_objects: 3 },
    stagingStatusCounts: {},
    objectStatusCounts: { draft: 3 },
    results: [],
    source: null,
    imageLinks: null,
  };

  it("limits sample rows and says where the rest is", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ slug: `s${i}` }));
    const md = renderMarkdown({ ...base, results: [result("warning", 5, rows)] }, 2);
    expect(md).toContain("| s1 |");
    expect(md).not.toContain("| s2 |");
    expect(md).toContain("Rādīti 2 no 5; pilns saraksts JSON failā.");
  });

  it("omits sections for checks without findings", () => {
    const md = renderMarkdown({ ...base, results: [result("error", 0)] });
    expect(md).not.toContain("## Objekti");
  });

  it("renders source comparison differences", () => {
    const md = renderMarkdown({
      ...base,
      source: {
        sourceSystem: "s",
        reportFile: "r.json",
        expectedPosts: 10,
        expectedInScope: 4,
        expectedOutOfScope: 6,
        stagedRows: 9,
        stagedArchived: 6,
        stagedNotArchived: 3,
        importedObjects: 2,
      },
    });
    expect(md).toContain("| Ieraksti (posti) | 10 | 9 | -1 |");
    expect(md).toContain("| In scope | 4 | 3 | -1 |");
  });
});
