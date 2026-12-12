// Optional broken-image-link check for object_images.source_image_url.
// Network-bound, so the runner only does it when asked (--check-images).
// HEAD first; some hosts (e.g. blogspot/googleusercontent) reject HEAD, so a
// non-2xx HEAD is retried as a one-byte ranged GET before it counts as broken.

export interface ImageLinkResult {
  url: string;
  ok: boolean;
  status: number | null;
  contentType: string | null;
  error: string | null;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

async function probe(
  url: string,
  method: "HEAD" | "GET",
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<Response> {
  const headers: Record<string, string> = method === "GET" ? { Range: "bytes=0-0" } : {};
  const response = await fetchImpl(url, {
    method,
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
  // Release the body so sockets are reused.
  await response.body?.cancel().catch(() => undefined);
  return response;
}

export function isImageResponse(status: number, contentType: string | null): boolean {
  if (status < 200 || status >= 300) return false;
  // Missing content type is tolerated; an HTML page means a soft 404 / error page.
  return contentType === null || !contentType.toLowerCase().startsWith("text/html");
}

export async function checkImageLink(
  url: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = 10_000,
): Promise<ImageLinkResult> {
  try {
    let response = await probe(url, "HEAD", fetchImpl, timeoutMs);
    if (!isImageResponse(response.status, response.headers.get("content-type"))) {
      response = await probe(url, "GET", fetchImpl, timeoutMs);
    }
    const contentType = response.headers.get("content-type");
    return {
      url,
      ok: isImageResponse(response.status, contentType),
      status: response.status,
      contentType,
      error: null,
    };
  } catch (error) {
    return {
      url,
      ok: false,
      status: null,
      contentType: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Checks URLs with bounded concurrency, preserving input order in the result. */
export async function checkImageLinks(
  urls: string[],
  options: { concurrency?: number; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<ImageLinkResult[]> {
  const { concurrency = 8, fetchImpl = fetch, timeoutMs = 10_000 } = options;
  const results: ImageLinkResult[] = new Array(urls.length);
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const index = next++;
      results[index] = await checkImageLink(urls[index], fetchImpl, timeoutMs);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return results;
}
