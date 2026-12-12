import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { QC_CHECKS } from "./checks";
import { runCheck } from "./runQc";

describe("QC_CHECKS", () => {
  it("has unique ids", () => {
    const ids = QC_CHECKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(QC_CHECKS.map((c) => [c.id, c.sql]))("%s is a single read-only SELECT", (_id, sql) => {
    expect(sql.trim()).toMatch(/^(select|with)\s/i);
    expect(sql).not.toMatch(/;/);
    expect(sql).not.toMatch(/\b(insert|update|delete|truncate|drop|alter|create|grant)\s/i);
  });

  it("has a Latvian title and hint for every check", () => {
    for (const c of QC_CHECKS) {
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.hint.length).toBeGreaterThan(0);
    }
  });
});

// Runs every check against a real database with all migrations applied,
// only when QC_TEST_DB_URL is set (CI has no Postgres).
const testDbUrl = process.env.QC_TEST_DB_URL;
describe.skipIf(!testDbUrl)("QC_CHECKS against a migrated database", () => {
  it("every check executes without SQL errors", async () => {
    const pool = new Pool({ connectionString: testDbUrl });
    const client = await pool.connect();
    try {
      await client.query("begin transaction read only");
      for (const check of QC_CHECKS) {
        const result = await runCheck(client, check, 10);
        expect(result.error, check.id).toBeNull();
      }
      await client.query("rollback");
    } finally {
      client.release();
      await pool.end();
    }
  });
});
