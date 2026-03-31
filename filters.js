import { classifyMime, getMimeTypes } from './utils/mime.js';
import { estimateSize, exceedsLimit } from './utils/size.js';

/**
 * Applies capture filters to decide whether a record should be saved.
 *
 * @param {Object} record - Full or partial CaptureRecord
 * @param {Object} partialRecord - Partial record with responseHeaders
 * @param {Object} config - CaptureConfig
 * @returns {boolean} true = capture, false = skip
 */
export function applyFilters(record, partialRecord, config) {
  if (!config) return true;

  const url         = record.url || '';
  const method      = (record.method || '').toUpperCase();
  const status      = record.status || 0;
  const mimeType    = record.mimeType || '';
  const resourceType = record.resourceType || '';

  // --- 1. Domain filter ---
  if (config.domains && config.domains.length > 0) {
    const domains = normalizeDomains(config.domains);
    if (domains.length > 0) {
      const urlHost = extractHost(url);
      const matched = domains.some(
        (d) => urlHost === d || urlHost.endsWith('.' + d)
      );
      if (!matched) return false;
    }
  }

  // --- 2. URL blocklist ---
  if (config.urlBlocklist && config.urlBlocklist.length > 0) {
    const blocklist = normalizePatterns(config.urlBlocklist);
    for (const pattern of blocklist) {
      if (url.includes(pattern)) return false;
    }
  }

  // --- 3. URL allowlist ---
  if (config.urlAllowlist && config.urlAllowlist.length > 0) {
    const allowlist = normalizePatterns(config.urlAllowlist);
    if (allowlist.length > 0) {
      const allowed = allowlist.some((pattern) => url.includes(pattern));
      if (!allowed) return false;
    }
  }

  // --- 4. Method filter ---
  if (config.methods && config.methods.length > 0) {
    const methods = config.methods.map((m) => m.toUpperCase());
    if (!methods.includes(method)) return false;
  }

  // --- 5. Status filter ---
  if (config.statusRanges && config.statusRanges.length > 0) {
    if (status > 0) {
      const matched = config.statusRanges.some((range) =>
        statusInRange(status, range)
      );
      if (!matched) return false;
    }
  }

  // --- 6. Type / MIME filter ---
  if (config.types && config.types.length > 0) {
    const mimePatterns = getMimeTypes(config.types);
    const logicalType = classifyMime(mimeType, resourceType, url);

    const mimeMatched = [...mimePatterns].some(
      (pattern) =>
        mimeType.toLowerCase().startsWith(pattern) ||
        mimeType.toLowerCase().includes(pattern)
    );
    const typeMatched = config.types.includes(logicalType);

    if (!mimeMatched && !typeMatched) return false;
  }

  // --- 7. Size filter ---
  if (config.maxBodySize && config.maxBodySize > 0) {
    const responseHeaders =
      partialRecord?.responseHeaders ||
      record.responseHeaders ||
      [];
    const size = estimateSize(responseHeaders);
    if (exceedsLimit(size, config.maxBodySize)) return false;
  }

  return true;
}

// --- helpers ---

function normalizeDomains(domains) {
  if (typeof domains === 'string') {
    return domains
      .split(/[\n,]+/)
      .map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''))
      .filter(Boolean);
  }
  if (Array.isArray(domains)) {
    return domains
      .map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''))
      .filter(Boolean);
  }
  return [];
}

function normalizePatterns(patterns) {
  if (typeof patterns === 'string') {
    return patterns.split(/[\n,]+/).map((p) => p.trim()).filter(Boolean);
  }
  if (Array.isArray(patterns)) {
    return patterns.map((p) => p.trim()).filter(Boolean);
  }
  return [];
}

function extractHost(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/**
 * @param {number} status
 * @param {string} range - e.g. "2xx", "3xx", "4xx", "5xx"
 */
function statusInRange(status, range) {
  const prefix = parseInt(range.charAt(0), 10);
  if (!Number.isFinite(prefix)) return false;
  return Math.floor(status / 100) === prefix;
}
