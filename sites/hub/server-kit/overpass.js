// Shared Overpass API client with mirror fallback, timeout, and streaming byte limit.
import { readResponseTextCapped } from "./http.js";

export const DEFAULT_OVERPASS_ENDPOINTS = Object.freeze([
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
]);

/**
 * Execute an Overpass query against the primary endpoint and fallback mirrors.
 * @param {typeof fetch} fetchImpl
 * @param {string} query
 * @param {{endpoints?: readonly string[], userAgent: string, timeoutMs?: number, maxChars?: number}} options
 * @returns {Promise<any>}
 */
export async function queryOverpass(
  fetchImpl,
  query,
  { endpoints = DEFAULT_OVERPASS_ENDPOINTS, userAgent, timeoutMs = 12000, maxChars = 3_000_000 }
) {
  const failures = [];
  for (const endpoint of endpoints) {
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
          "user-agent": userAgent,
        },
        body: `data=${encodeURIComponent(query)}`,
        credentials: "omit",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status >= 300 && response.status < 400) {
        throw new Error(`redirect refused (${response.status})`);
      }
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const text = await readResponseTextCapped(response, maxChars);
      if (text.trimStart().startsWith("<")) {
        throw new Error("answered with a web page, not data (the service may be busy)");
      }
      return JSON.parse(text);
    } catch (error) {
      failures.push(`${new URL(endpoint).host}: ${/** @type {Error} */ (error).message}`);
    }
  }
  throw new Error(failures.join("; "));
}
