import { getRecords, getAllSessionIds } from './db.js';
import { buildZip } from './utils/zip.js';

/**
 * Calculates SHA-256 hash of a string (for duplicate detection)
 */
async function calculateHash(data) {
  if (!data) return null;
  try {
    const encoder = new TextEncoder();
    const buffer = encoder.encode(data);
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/**
 * Filters out duplicate records based on content hash
 */
async function filterDuplicateRecords(records) {
  const seen = new Map();
  const filtered = [];
  
  for (const record of records) {
    let contentKey = null;
    
    if (record.bodyBase64) {
      contentKey = await calculateHash(record.bodyBase64);
    } else if (record.responseBody && typeof record.responseBody === 'string') {
      if (record.responseBody.startsWith('[base64] ')) {
        const b64 = record.responseBody.slice(9);
        contentKey = await calculateHash(b64);
      } else {
        contentKey = await calculateHash(record.responseBody);
      }
    }
    
    if (!contentKey) {
      contentKey = `url:${record.url}`;
    }
    
    if (contentKey && seen.has(contentKey)) {
      continue;
    }
    
    if (contentKey) {
      seen.set(contentKey, true);
    }
    
    filtered.push(record);
  }
  
  return filtered;
}

/**
 * Exports all records for a session and triggers a Chrome download.
 *
 * @param {string} sessionId - e.g. "sess_2026_03_20_001"
 * @param {'jsonl'|'json'} [format='jsonl']
 * @param {boolean} [hideDuplicates=false] - whether to filter out duplicate content
 * @returns {Promise<void>}
 */
export async function exportSession(sessionId, format = 'json', hideDuplicates = false) {
  let allRecords = await fetchAllRecords(sessionId);
  
  if (hideDuplicates) {
    allRecords = await filterDuplicateRecords(allRecords);
  }

  let content;
  let mimeType;
  let extension;

  if (format === 'jsonl') {
    // JSONL: one JSON object per line (for tooling that needs it)
    content   = allRecords.map((r) => JSON.stringify(r)).join('\n');
    mimeType  = 'application/jsonlines';
    extension = 'jsonl';
  } else {
    // Default: pretty-printed JSON array
    content   = JSON.stringify(allRecords, null, 2);
    mimeType  = 'application/json';
    extension = 'json';
  }

  const filename = buildFilename(sessionId, extension);
  const dataUrl  = contentToDataUrl(content, mimeType);

  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url:      dataUrl,
        filename: filename,
        saveAs:   false,
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(downloadId);
        }
      }
    );
  });
}

/**
 * Fetches all records for a session by paginating through the DB.
 * @param {string} sessionId
 * @returns {Promise<Object[]>}
 */
async function fetchAllRecords(sessionId) {
  const PAGE_SIZE = 200;
  const results = [];
  let offset = 0;

  while (true) {
    const page = await getRecords({ sessionId, offset, limit: PAGE_SIZE });
    results.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return results;
}

/**
 * Builds the download filename from the session ID.
 * e.g. sess_2026_03_20_001 → network-auditor_sess_2026_03_20_001.jsonl
 *
 * @param {string} sessionId
 * @param {string} extension
 * @returns {string}
 */
function buildFilename(sessionId, extension) {
  const sanitized = sessionId.replace(/[^a-zA-Z0-9_\-]/g, '_');
  return `network-auditor_${sanitized}.${extension}`;
}

/**
 * Converts a UTF-8 string to a data: URL.
 * @param {string} content
 * @param {string} mimeType
 * @returns {string}
 */
function contentToDataUrl(content, mimeType) {
  const encoded = encodeURIComponent(content);
  return `data:${mimeType};charset=utf-8,${encoded}`;
}

// ── Grouped ZIP export ─────────────────────────────────────────────────────────

/**
 * Maps a MIME type to a folder name inside the ZIP.
 */
function mimeToFolder(mimeType) {
  const m = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (m.startsWith('image/'))          return 'images';
  if (m.includes('json'))              return 'json';
  if (m === 'text/html')               return 'html';
  if (m.includes('javascript'))        return 'scripts';
  if (m === 'text/css')                return 'css';
  if (m.includes('xml'))               return 'xml';
  if (m.startsWith('text/'))           return 'text';
  if (m.startsWith('font/'))           return 'fonts';
  if (m.startsWith('audio/'))          return 'audio';
  if (m.startsWith('video/'))          return 'video';
  return 'other';
}

/**
 * Maps a MIME type to a file extension.
 */
function mimeToExt(mimeType) {
  const map = {
    'image/png':               'png',
    'image/jpeg':              'jpg',
    'image/gif':               'gif',
    'image/webp':              'webp',
    'image/svg+xml':           'svg',
    'image/x-icon':            'ico',
    'image/bmp':               'bmp',
    'image/avif':              'avif',
    'application/json':        'json',
    'application/ld+json':     'json',
    'text/html':               'html',
    'text/css':                'css',
    'application/javascript':  'js',
    'text/javascript':         'js',
    'application/xml':         'xml',
    'text/xml':                'xml',
    'text/plain':              'txt',
    'font/woff':               'woff',
    'font/woff2':              'woff2',
    'font/ttf':                'ttf',
    'application/pdf':         'pdf',
    'application/zip':         'zip',
    'audio/mpeg':              'mp3',
    'audio/ogg':               'ogg',
    'video/mp4':               'mp4',
    'video/webm':              'webm',
  };
  const clean = (mimeType || '').split(';')[0].trim();
  return map[clean] || 'bin';
}

/**
 * Derives a safe filename slug from the request URL.
 */
function urlSlug(url) {
  try {
    const u = new URL(url);
    const seg = u.pathname.split('/').filter(Boolean).pop() || 'index';
    return seg.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 50);
  } catch {
    return 'file';
  }
}

/**
 * Converts a Uint8Array to a base64 string without stack overflow.
 */
function uint8ToBase64(data) {
  let binary = '';
  const CHUNK = 8192;
  for (let i = 0; i < data.length; i += CHUNK) {
    binary += String.fromCharCode(...data.subarray(i, Math.min(i + CHUNK, data.length)));
  }
  return btoa(binary);
}

/**
 * Decodes a base64 string to Uint8Array.
 */
function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const out    = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Exports all records for a session as a ZIP grouped by resource type.
 *
 * ZIP structure:
 *   {sessionId}/
 *     _index.json          ← metadata for all records
 *     images/001_logo.png
 *     json/001_api.json
 *     html/001_page.html
 *     scripts/001_app.js
 *     css/001_style.css
 *     ...
 *
 * @param {string} sessionId
 * @param {boolean} [hideDuplicates=false] - whether to filter out duplicate content
 * @returns {Promise<{total: number, files: number, duplicatesRemoved: number}>}
 */
export async function exportSessionGrouped(sessionId, hideDuplicates = false) {
  const allRecords = await fetchAllRecords(sessionId);
  if (allRecords.length === 0) throw new Error('No records to export');

  let recordsToExport = allRecords;
  let duplicatesRemoved = 0;
  
  if (hideDuplicates) {
    recordsToExport = await filterDuplicateRecords(allRecords);
    duplicatesRemoved = allRecords.length - recordsToExport.length;
  }
  
  // Sort by timestamp ASC (oldest first) so file numbering is chronological
  recordsToExport.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  const zipFiles        = [];
  const folderCounters  = {};
  const indexEntries    = [];

  for (const record of recordsToExport) {
    const folder = mimeToFolder(record.mimeType);
    const ext    = mimeToExt(record.mimeType);
    const slug   = urlSlug(record.url);

    folderCounters[folder] = (folderCounters[folder] || 0) + 1;
    const idx      = String(folderCounters[folder]).padStart(4, '0');
    const filename = `${idx}_${slug}.${ext}`;
    const zipPath  = `${sessionId}/${folder}/${filename}`;

    // Resolve body data
    let bodyData = null;

    if (record.isBinary) {
      // New format: bodyBase64 field
      let b64 = record.bodyBase64 || null;
      // Fallback: old format stored in responseBody with "[base64] " prefix
      if (!b64 && typeof record.responseBody === 'string' && record.responseBody.startsWith('[base64] ')) {
        b64 = record.responseBody.slice(9).replace(/\.\.\.$/, '');
      }
      if (b64) {
        bodyData = base64ToUint8Array(b64);
      }
    } else if (record.responseBody) {
      bodyData = record.responseBody; // string — buildZip will UTF-8 encode it
    }

    const skipped = !bodyData;

    if (!skipped) {
      zipFiles.push({ path: zipPath, data: bodyData });
    }

    indexEntries.push({
      file:         skipped ? null : zipPath,
      id:           record.id,
      url:          record.url,
      method:       record.method,
      status:       record.status,
      mimeType:     record.mimeType,
      resourceType: record.resourceType,
      responseSize: record.responseSize,
      timestamp:    new Date(record.timestamp).toISOString(),
      bodySkipped:  skipped ? (record.bodySkippedReason || 'no_body') : null,
    });
  }

  // Prepend the index file
  zipFiles.unshift({
    path: `${sessionId}/_index.json`,
    data: JSON.stringify(indexEntries, null, 2),
  });

  // Build ZIP and trigger download
  const zipData  = buildZip(zipFiles);
  const base64   = uint8ToBase64(zipData);
  const dataUrl  = `data:application/zip;base64,${base64}`;
  const sanitized = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');

  await new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url: dataUrl, filename: `network-auditor_${sanitized}.zip` },
      (id) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(id);
      }
    );
  });

  return { total: allRecords.length, files: zipFiles.length - 1, duplicatesRemoved };
}
