const MASKED_VALUE = '***';

/**
 * Header names that contain sensitive data (case-insensitive).
 */
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-access-token',
  'proxy-authorization',
]);

/**
 * Query parameter names that contain sensitive data (case-insensitive).
 */
const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'session',
  'key',
  'api_key',
  'secret',
  'password',
  'passwd',
  'auth',
  'apikey',
  'sessionid',
  'sid',
]);

/**
 * Masks sensitive headers by replacing their values with "***".
 * @param {Array<{name: string, value: string}>|Object} headers
 * @param {boolean} enabled - If false, returns headers unchanged
 * @returns {Array<{name: string, value: string}>|Object}
 */
export function maskHeaders(headers, enabled) {
  if (!enabled || !headers) return headers;

  // Handle array format (CDP style: [{name, value}])
  if (Array.isArray(headers)) {
    return headers.map((header) => {
      if (SENSITIVE_HEADERS.has(header.name.toLowerCase())) {
        return { ...header, value: MASKED_VALUE };
      }
      return header;
    });
  }

  // Handle object format ({headerName: value})
  if (typeof headers === 'object') {
    const masked = {};
    for (const [name, value] of Object.entries(headers)) {
      masked[name] = SENSITIVE_HEADERS.has(name.toLowerCase()) ? MASKED_VALUE : value;
    }
    return masked;
  }

  return headers;
}

/**
 * Masks sensitive query parameters in a URL by replacing their values with "***".
 * @param {string} url
 * @param {boolean} enabled - If false, returns url unchanged
 * @returns {string}
 */
export function maskQueryParams(url, enabled) {
  if (!enabled || !url) return url;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    // Not a valid URL, try to parse query string manually
    const qIndex = url.indexOf('?');
    if (qIndex === -1) return url;
    const base = url.slice(0, qIndex + 1);
    const query = url.slice(qIndex + 1);
    const fragment = query.indexOf('#');
    const queryStr = fragment === -1 ? query : query.slice(0, fragment);
    const hash = fragment === -1 ? '' : query.slice(fragment);
    const maskedQuery = maskQueryString(queryStr);
    return base + maskedQuery + hash;
  }

  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      parsed.searchParams.set(key, MASKED_VALUE);
    }
  }

  return parsed.toString();
}

/**
 * Masks a raw query string (without leading '?').
 * @param {string} queryStr
 * @returns {string}
 */
function maskQueryString(queryStr) {
  if (!queryStr) return queryStr;
  return queryStr.split('&').map((part) => {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) return part;
    const key = part.slice(0, eqIdx);
    const value = part.slice(eqIdx + 1);
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      return `${key}=${MASKED_VALUE}`;
    }
    return part;
  }).join('&');
}
