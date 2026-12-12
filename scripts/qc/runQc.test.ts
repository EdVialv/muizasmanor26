import { describe, expect, it } from "vitest";
import { parseArgs } from "./runQc";

const env = { SUPABASE_DB_URL: "postgresql://unused" } as unknown as NodeJS.ProcessEnv;

describe("parseArgs", () => {
  it("requires --out-dir", () => {
    expect(() => parseArgs([], env)).toThrow("--out-dir");
  });

  it("requires a database URL", () => {
    expect(() => parseArgs(["--out-dir", "o"], {} as NodeJS.ProcessEnv)).toThrow("SUPABASE_DB_URL");
  });

  it("applies defaults", () => {
    expect(parseArgs(["--out-dir", "o"], env)).toMatchObject({
      sourceSystem: "manasvietas_blogspot",
      checkImages: false,
      sampleLimit: 25,
      only: null,
    });
  });

  it("rejects unknown check ids", () => {
    expect(() => parseArgs(["--out-dir", "o", "--only", "nope"], env)).toThrow("nope");
  });

  it.each(["0", "-3", "x"])("rejects invalid --image-limit %s", (value) => {
    expect(() => parseArgs(["--out-dir", "o", "--image-limit", value], env)).toThrow(
      "--image-limit must be a positive integer",
    );
  });
});
