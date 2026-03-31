/**
 * Estimates the response body size in bytes by reading the Content-Length header.
 * Returns null if the header is absent or non-numeric.
 *
 * @param {Array<{name: string, value: string}>|Object} headers
 * @returns {number|null}
 */
export function estimateSize(headers) {
  if (!headers) return null;

  let value = null;

  if (Array.isArray(headers)) {
    const header = headers.find(
      (h) => h.name.toLowerCase() === 'content-length'
    );
    value = header ? header.value : null;
  } else if (typeof headers === 'object') {
    // Try both 'Content-Length' and 'content-length'
    value =
      headers['Content-Length'] ||
      headers['content-length'] ||
      null;
  }

  if (value === null || value === undefined) return null;

  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Returns true if the given size exceeds the maximum allowed bytes.
 * If size is null (unknown), returns false (allow through by default).
 *
 * @param {number|null} size
 * @param {number} maxBytes
 * @returns {boolean}
 */
export function exceedsLimit(size, maxBytes) {
  if (size === null || size === undefined) return false;
  if (!maxBytes || maxBytes <= 0) return false;
  return size > maxBytes;
}
