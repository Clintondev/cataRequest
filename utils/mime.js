/**
 * Maps logical type names to sets of MIME type substrings/patterns.
 */
const TYPE_MIME_MAP = {
  json:       ['application/json', 'application/ld+json', 'application/vnd.api+json'],
  html:       ['text/html', 'application/xhtml+xml'],
  script:     ['application/javascript', 'text/javascript', 'application/x-javascript'],
  stylesheet: ['text/css'],
  xhr:        ['application/json', 'text/plain', 'application/xml', 'text/xml'],
  fetch:      ['application/json', 'text/plain', 'application/xml', 'text/xml'],
  image:      ['image/'],
  font:       ['font/', 'application/font', 'application/x-font', 'application/vnd.ms-fontobject'],
  text:       ['text/'],
  xml:        ['application/xml', 'text/xml', 'application/rss+xml', 'application/atom+xml'],
  binary:     ['application/octet-stream', 'application/zip', 'application/pdf',
               'application/gzip', 'application/x-tar', 'application/x-bzip'],
  media:      ['video/', 'audio/'],
  wasm:       ['application/wasm'],
  form:       ['application/x-www-form-urlencoded', 'multipart/form-data'],
};

/**
 * Binary MIME prefixes/substrings — these types should not have their body
 * decoded as UTF-8 text.
 */
const BINARY_MIME_PATTERNS = [
  'image/',
  'audio/',
  'video/',
  'application/octet-stream',
  'application/zip',
  'application/pdf',
  'application/gzip',
  'application/x-tar',
  'application/x-bzip',
  'application/wasm',
  'application/vnd.ms-fontobject',
  'application/font',
  'application/x-font',
  'font/',
];

/**
 * Classifies a network response into a logical type.
 * @param {string} mimeType - The Content-Type value (may include charset etc.)
 * @param {string} resourceType - CDP resourceType field
 * @param {string} url - Request URL
 * @returns {string} One of the keys in TYPE_MIME_MAP or "other"
 */
export function classifyMime(mimeType, resourceType, url) {
  const mime = (mimeType || '').toLowerCase().split(';')[0].trim();
  const rtype = (resourceType || '').toLowerCase();

  // Check resource type hints first
  if (rtype === 'xhr' || rtype === 'fetch') return rtype;
  if (rtype === 'stylesheet') return 'stylesheet';
  if (rtype === 'script') return 'script';
  if (rtype === 'image') return 'image';
  if (rtype === 'font') return 'font';
  if (rtype === 'media') return 'media';
  if (rtype === 'document') return 'html';
  if (rtype === 'websocket') return 'other';

  // Fall back to MIME type matching
  for (const [type, patterns] of Object.entries(TYPE_MIME_MAP)) {
    for (const pattern of patterns) {
      if (mime.startsWith(pattern) || mime.includes(pattern)) {
        return type;
      }
    }
  }

  // URL-based heuristic
  if (url) {
    const path = url.split('?')[0].toLowerCase();
    if (path.endsWith('.json')) return 'json';
    if (path.endsWith('.js') || path.endsWith('.mjs')) return 'script';
    if (path.endsWith('.css')) return 'stylesheet';
    if (path.endsWith('.html') || path.endsWith('.htm')) return 'html';
    if (/\.(png|jpg|jpeg|gif|webp|svg|ico|bmp)$/.test(path)) return 'image';
    if (/\.(woff|woff2|ttf|otf|eot)$/.test(path)) return 'font';
  }

  return 'other';
}

/**
 * Returns the union of all MIME patterns for the given type names.
 * @param {string[]} typeConfig - Array of type name strings, e.g. ["json","script"]
 * @returns {Set<string>}
 */
export function getMimeTypes(typeConfig) {
  const result = new Set();
  for (const type of typeConfig) {
    const patterns = TYPE_MIME_MAP[type.toLowerCase()];
    if (patterns) {
      for (const p of patterns) result.add(p);
    }
  }
  return result;
}

/**
 * Returns true if the given MIME type represents binary (non-text) content.
 * @param {string} mimeType
 * @returns {boolean}
 */
export function isBinaryMime(mimeType) {
  if (!mimeType) return false;
  const mime = mimeType.toLowerCase().split(';')[0].trim();
  for (const pattern of BINARY_MIME_PATTERNS) {
    if (mime.startsWith(pattern) || mime.includes(pattern)) return true;
  }
  return false;
}
