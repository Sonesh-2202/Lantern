// Shared HTTP helpers for Lantern serverless functions (Node >=22).

/**
 * True when an Origin header is absent (and Sec-Fetch-Site is not cross-site) or matches the Host header.
 * @param {any} req
 * @returns {boolean}
 */
export function isSameOriginPost(req) {
  const secFetchSite = String(req.headers?.["sec-fetch-site"] || req.headers?.["Sec-Fetch-Site"] || "").toLowerCase();
  if (secFetchSite === "cross-site") return false;
  const origin = req.headers?.origin || req.headers?.Origin;
  if (!origin) return true;
  const host = req.headers?.host || req.headers?.Host;
  if (!host) return false;
  try {
    return new URL(String(origin)).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
}

/**
 * True when the Content-Type media type is strictly application/json (or absent when optional).
 * @param {any} req
 * @returns {boolean}
 */
export function isJsonContentType(req) {
  const ct = String(req.headers?.["content-type"] || req.headers?.["Content-Type"] || "");
  if (!ct) return true;
  return ct.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * Read a Node request body up to maxBytes. Throws RangeError if the limit is exceeded.
 * @param {any} req
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
export async function readBody(req, maxBytes) {
  /** @type {Buffer[]} */
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    bytes += buf.byteLength;
    if (bytes > maxBytes) throw new RangeError("too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Read a Fetch Response body as UTF-8 text while enforcing a hard byte/character limit.
 * Streams and cancels early when response.body.getReader() is available.
 * @param {Response} response
 * @param {number} maxChars
 * @returns {Promise<string>}
 */
export async function readResponseTextCapped(response, maxChars) {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let bytes = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const len = value ? value.byteLength : 0;
        bytes += len;
        if (bytes > maxChars) {
          await reader.cancel().catch(() => {});
          throw new Error("answer too large");
        }
        text += decoder.decode(value, { stream: true });
        if (text.length > maxChars) {
          await reader.cancel().catch(() => {});
          throw new Error("answer too large");
        }
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return text;
  }
  const text = await response.text();
  if (text.length > maxChars) throw new Error("answer too large");
  return text;
}
