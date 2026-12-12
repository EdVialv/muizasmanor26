import { describe, expect, it } from "vitest";
import { checkImageLink, checkImageLinks, isImageResponse, type FetchLike } from "./imageLinks";

const response = (status: number, contentType: string | null) =>
  new Response(null, {
    status,
    headers: contentType ? { "content-type": contentType } : {},
  });

describe("isImageResponse", () => {
  it("accepts 2xx non-HTML and rejects HTML soft-404s and errors", () => {
    expect(isImageResponse(200, "image/jpeg")).toBe(true);
    expect(isImageResponse(206, null)).toBe(true);
    expect(isImageResponse(200, "text/html; charset=utf-8")).toBe(false);
    expect(isImageResponse(404, "image/jpeg")).toBe(false);
  });
});

describe("checkImageLink", () => {
  it("falls back to a ranged GET when HEAD is rejected", async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      calls.push(String(init.method));
      return init.method === "HEAD" ? response(405, null) : response(206, "image/png");
    };
    const result = await checkImageLink("https://x/a.png", fetchImpl);
    expect(calls).toEqual(["HEAD", "GET"]);
    expect(result.ok).toBe(true);
  });

  it("reports network errors as broken", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("ENOTFOUND");
    };
    const result = await checkImageLink("https://nope/a.png", fetchImpl);
    expect(result).toMatchObject({ ok: false, status: null, error: "ENOTFOUND" });
  });
});

describe("checkImageLinks", () => {
  it("keeps input order under concurrency", async () => {
    const fetchImpl: FetchLike = async (url) =>
      url.endsWith("bad") ? response(404, "text/html") : response(200, "image/jpeg");
    const results = await checkImageLinks(["https://a/ok", "https://b/bad", "https://c/ok"], {
      concurrency: 2,
      fetchImpl,
    });
    expect(results.map((r) => r.ok)).toEqual([true, false, true]);
  });
});
