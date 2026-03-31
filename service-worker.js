import { generateUUID, generateSessionId } from './utils/ids.js';
import { classifyMime, isBinaryMime } from './utils/mime.js';
import { maskHeaders, maskQueryParams } from './utils/masking.js';
import { estimateSize } from './utils/size.js';
import { openDB, saveRecord, countRecords, deleteSession, getRecords, getAllSessionIds } from './db.js';
import { applyFilters } from './filters.js';
import { exportSession, exportSessionGrouped } from './exporter.js';

/**
 * activeSessions: Map<tabId, { sessionId, config, startTime }>
 * pendingRequests: Map<requestId, partialRecord>
 */
const activeSessions  = new Map();
const pendingRequests = new Map();
const seenHashes      = new Map(); // sessionId → Set<string>

// ── Readiness gate — prevents processing events before rehydration completes ──
// Resolved after rehydrateState() finishes (or fails) in the init block below.

let _ready = false;
let _readyResolve;
const _readyPromise = new Promise((res) => { _readyResolve = res; });

function ensureReady() {
  return _ready ? Promise.resolve() : _readyPromise;
}

// ── Startup: rehydrate state from chrome.storage.session ──────────────────────

async function rehydrateState() {
  try {
    const data = await storageSessionGet('activeSessions');
    if (data.activeSessions) {
      for (const [tabIdStr, session] of Object.entries(data.activeSessions)) {
        // Just restore in-memory state — the debugger stays attached to the tab
        // even when the service worker is killed; do NOT call attachDebugger here.
        activeSessions.set(parseInt(tabIdStr, 10), session);
      }
      console.log('[NetworkAuditor] rehydrated sessions:', [...activeSessions.keys()]);
    }
  } catch (err) {
    console.warn('[NetworkAuditor] rehydrateState error:', err);
  }
}

// ── chrome.storage.session helpers ───────────────────────────────────────────

function storageSessionGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.session.get(keys, (data) => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve(data);
    });
  });
}

function storageSessionSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.session.set(items, () => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve();
    });
  });
}

async function persistActiveSessions() {
  const obj = {};
  for (const [tabId, session] of activeSessions.entries()) {
    obj[String(tabId)] = session;
  }
  await storageSessionSet({ activeSessions: obj });
}

// ── Debugger helpers ──────────────────────────────────────────────────────────

function attachDebugger(tabId) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach({ tabId }, '1.3', () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve();
      }
    });
  });
}

function detachDebugger(tabId) {
  return new Promise((resolve) => {
    chrome.debugger.detach({ tabId }, () => {
      // Ignore errors on detach (tab may already be closed)
      resolve();
    });
  });
}

function sendDebuggerCommand(tabId, method, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result);
      }
    });
  });
}

// ── Capture lifecycle ─────────────────────────────────────────────────────────

async function startCapture(tabId, config) {
  if (activeSessions.has(tabId)) {
    return { success: false, error: 'Already capturing on this tab' };
  }

  try {
    await attachDebugger(tabId);
    await sendDebuggerCommand(tabId, 'Network.enable', {
      maxTotalBufferSize:    100 * 1024 * 1024,
      maxResourceBufferSize: 10  * 1024 * 1024,
    });

    const sessionId = await generateSessionId();
    const session = {
      sessionId,
      config: config || defaultConfig(),
      startTime: Date.now(),
    };

    activeSessions.set(tabId, session);
    await persistActiveSessions();
    startKeepalive();

    return { success: true, sessionId };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function stopCapture(tabId) {
  if (!activeSessions.has(tabId)) {
    return { success: false, error: 'No active session for this tab' };
  }

  try {
    await sendDebuggerCommand(tabId, 'Network.disable');
  } catch { /* ignore */ }

  try {
    await detachDebugger(tabId);
  } catch { /* ignore */ }

  const session = activeSessions.get(tabId);
  activeSessions.delete(tabId);

  // Clean up pending requests and dedup hashes for this tab
  for (const [reqId, partial] of pendingRequests.entries()) {
    if (partial._tabId === tabId) pendingRequests.delete(reqId);
  }
  if (session?.sessionId) seenHashes.delete(session.sessionId);

  await persistActiveSessions();
  if (activeSessions.size === 0) stopKeepalive();
  return { success: true, sessionId: session?.sessionId };
}

function defaultConfig() {
  return {
    domains:            [],
    methods:            ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    urlBlocklist:       [],
    urlAllowlist:       [],
    statusRanges:       ['2xx', '3xx', '4xx', '5xx'],
    types:              [],
    maxBodySize:        1024 * 1024, // 1 MB
    maskSensitive:         true,
    captureRequestBody:    false,
    deduplicateRequests:   true,
  };
}

// ── CDP event handler ─────────────────────────────────────────────────────────

chrome.debugger.onEvent.addListener(async (source, method, params) => {
  await ensureReady();
  const tabId = source.tabId;
  if (!activeSessions.has(tabId)) return;

  switch (method) {
    case 'Network.requestWillBeSent':
      handleRequestWillBeSent(tabId, params);
      break;
    case 'Network.responseReceived':
      handleResponseReceived(tabId, params);
      break;
    case 'Network.loadingFinished':
      await handleLoadingFinished(tabId, params);
      break;
    case 'Network.loadingFailed':
      handleLoadingFailed(tabId, params);
      break;
    default:
      break;
  }
});

function handleRequestWillBeSent(tabId, params) {
  const session = activeSessions.get(tabId);
  if (!session) return;

  const { requestId, request, timestamp, type: resourceType } = params;

  const config = session.config;
  const url    = maskQueryParams(request.url, config.maskSensitive);
  const requestHeaders = maskHeaders(
    headersObjectToArray(request.headers),
    config.maskSensitive
  );

  let requestBody = null;
  if (config.captureRequestBody && request.postData) {
    requestBody = request.postData;
  }

  const partial = {
    _tabId:          tabId,
    _requestId:      requestId,
    id:              generateUUID(),
    sessionId:       session.sessionId,
    timestamp:       Math.round(timestamp * 1000), // CDP timestamp is seconds
    url,
    rawUrl:          request.url,
    method:          request.method,
    resourceType:    resourceType || 'Other',
    requestHeaders,
    requestBody,
    status:          null,
    statusText:      null,
    mimeType:        null,
    responseHeaders: [],
    responseBody:    null,
    isBinary:        false,
    responseSize:    null,
    timings:         { requestTime: timestamp },
  };

  pendingRequests.set(requestId, partial);
}

function handleResponseReceived(tabId, params) {
  const { requestId, response, timestamp } = params;
  const partial = pendingRequests.get(requestId);
  if (!partial) return;

  const session = activeSessions.get(tabId);
  const config  = session?.config || defaultConfig();

  partial.status      = response.status;
  partial.statusText  = response.statusText;
  partial.mimeType    = (response.mimeType || '').split(';')[0].trim();
  partial.isBinary    = isBinaryMime(partial.mimeType);

  partial.responseHeaders = maskHeaders(
    headersObjectToArray(response.headers),
    config.maskSensitive
  );
  partial.responseSize = estimateSize(partial.responseHeaders);

  if (partial.timings) {
    partial.timings.responseTime = timestamp;
  }
}

function handleLoadingFailed(_tabId, params) {
  const { requestId, errorText, canceled } = params;
  const partial = pendingRequests.get(requestId);
  if (!partial) return;

  partial.error     = errorText || 'Unknown error';
  partial.canceled  = !!canceled;
  partial.status    = partial.status || 0;

  pendingRequests.delete(requestId);
  // We don't save failed requests to DB by default, but you could
  // call saveRecord(partial) here if desired.
}

async function handleLoadingFinished(tabId, params) {
  const { requestId, encodedDataLength, timestamp } = params;
  const partial = pendingRequests.get(requestId);
  if (!partial) return;
  pendingRequests.delete(requestId);

  const session = activeSessions.get(tabId);
  if (!session) return;

  const config = session.config;

  // Update size if not from Content-Length
  if (partial.responseSize === null && encodedDataLength > 0) {
    partial.responseSize = encodedDataLength;
  }
  if (partial.timings) {
    partial.timings.finishTime = timestamp;
  }

  // Apply filters
  const shouldCapture = applyFilters(partial, partial, config);
  if (!shouldCapture) return;

  // Fetch response body
  try {
    const bodyResult = await sendDebuggerCommand(
      tabId,
      'Network.getResponseBody',
      { requestId }
    );

    if (bodyResult) {
      if (bodyResult.base64Encoded) {
        partial.isBinary = true;
        const rawBytes = Math.floor((bodyResult.body || '').length * 3 / 4);
        if (config.maxBodyBytes && rawBytes > config.maxBodyBytes) {
          partial.bodyBase64        = null;
          partial.bodySkippedReason = 'max_size_exceeded';
        } else {
          partial.bodyBase64 = bodyResult.body || null;
          // Server sent application/octet-stream — detect real type from magic bytes
          if (partial.bodyBase64 && partial.mimeType === 'application/octet-stream') {
            const detected = detectMimeFromBase64(partial.bodyBase64);
            if (detected) {
              partial.mimeType = detected;
              partial.isBinary = isBinaryMime(detected);
            }
          }
        }
        partial.responseBody = null;
      } else {
        const text = bodyResult.body || null;
        if (config.maxBodyBytes && text && text.length > config.maxBodyBytes) {
          partial.responseBody      = null;
          partial.bodySkippedReason = 'max_size_exceeded';
        } else {
          partial.responseBody = text;
        }
      }
    }
  } catch {
    // Body may not be available (e.g., for streaming or very large responses)
    partial.responseBody = null;
  }

  // Classify MIME
  partial.mimeClassification = classifyMime(
    partial.mimeType,
    partial.resourceType,
    partial.rawUrl
  );

  // Remove internal fields
  delete partial._tabId;
  delete partial._requestId;
  delete partial.rawUrl;

  // Deduplication — skip if we've seen an identical request+response this session
  if (config.deduplicateRequests && isDuplicate(session.sessionId, partial)) {
    return;
  }

  try {
    await saveRecord(partial);
  } catch (err) {
    console.error('[NetworkAuditor] saveRecord error:', err);
  }
}

// ── Keepalive alarm — prevents SW from dying during idle periods ───────────────
//
// MV3 service workers are killed after ~30 s of inactivity.
// CDP events alone may not be enough if there's a lull in network traffic.
// We use chrome.alarms to wake the SW every 25 seconds while capturing.

const KEEPALIVE_ALARM = 'na-keepalive';

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  await ensureReady();
  if (activeSessions.size > 0) {
    // Still capturing — schedule next wakeup
    chrome.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: 0.4 }); // ~24 s
  }
});

function startKeepalive() {
  chrome.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: 0.4 });
}

function stopKeepalive() {
  chrome.alarms.clear(KEEPALIVE_ALARM);
}

// ── Debugger detach listener ──────────────────────────────────────────────────

chrome.debugger.onDetach.addListener(async (source, reason) => {
  const tabId = source.tabId;
  if (!activeSessions.has(tabId)) return;

  console.warn(`[NetworkAuditor] Debugger detached from tab ${tabId}: ${reason}`);
  activeSessions.delete(tabId);

  for (const [reqId, partial] of pendingRequests.entries()) {
    if (partial._tabId === tabId) pendingRequests.delete(reqId);
  }

  await persistActiveSessions();
});

// ── Message handlers ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ success: false, error: err.message }));
  return true; // keep channel open for async response
});

async function handleMessage(message) {
  const { action, tabId, config, sessionId, format, offset, limit, urlFilter, hideDuplicates } = message;

  switch (action) {
    case 'START_CAPTURE': {
      const result = await startCapture(tabId, config);
      return result;
    }

    case 'STOP_CAPTURE': {
      const result = await stopCapture(tabId);
      return result;
    }

    case 'GET_STATUS': {
      const session = activeSessions.get(tabId);
      if (!session) return { capturing: false };
      const count = await countRecords(session.sessionId).catch(() => 0);
      return {
        capturing:  true,
        sessionId:  session.sessionId,
        startTime:  session.startTime,
        recordCount: count,
      };
    }

    case 'EXPORT_SESSION': {
      const sid = sessionId || activeSessions.get(tabId)?.sessionId;
      if (!sid) return { success: false, error: 'No session to export' };
      await exportSession(sid, format || 'json', hideDuplicates || false);
      return { success: true };
    }

    case 'EXPORT_GROUPED': {
      const sid = sessionId || activeSessions.get(tabId)?.sessionId;
      if (!sid) return { success: false, error: 'No session to export' };
      const result = await exportSessionGrouped(sid, hideDuplicates || false);
      return { success: true, ...result };
    }

    case 'CLEAR_SESSION': {
      const sid = sessionId || activeSessions.get(tabId)?.sessionId;
      if (!sid) return { success: false, error: 'No session' };
      await deleteSession(sid);
      return { success: true };
    }

    case 'GET_RECORDS': {
      const sid = sessionId || activeSessions.get(tabId)?.sessionId;
      if (!sid) return { success: false, error: 'No session', records: [] };
      const records = await getRecords({
        sessionId: sid,
        offset:    offset || 0,
        limit:     limit  || 50,
      });
      // Optionally filter by URL substring
      const filtered = urlFilter
        ? records.filter((r) => r.url && r.url.includes(urlFilter))
        : records;
      return { success: true, records: filtered };
    }

    case 'GET_SESSIONS': {
      const sessions = await getAllSessionIds();
      return { success: true, sessions };
    }

    case 'COUNT_RECORDS': {
      const sid = sessionId || activeSessions.get(tabId)?.sessionId;
      if (!sid) return { success: true, count: 0 };
      const count = await countRecords(sid);
      return { success: true, count };
    }

    default:
      return { success: false, error: `Unknown action: ${action}` };
  }
}

// ── MIME detection from magic bytes ───────────────────────────────────────────

/**
 * When the server sends application/octet-stream, detect the real MIME type
 * from the first bytes of the base64-encoded body.
 *
 * Base64 of the first bytes maps to well-known signatures:
 *   PNG  → \x89PNG  → base64 prefix "iVBORw0KGgo"
 *   JPEG → \xFF\xD8 → base64 prefix "/9j/"
 *   GIF  → GIF8     → base64 prefix "R0lGOD"
 *   WEBP → RIFF     → base64 prefix "UklGR"
 *   BMP  → BM       → base64 prefix "Qk"
 *   ICO  → \x00\x00\x01\x00 → base64 prefix "AAABAA"
 *   SVG  → <svg / <?xml → base64 prefix "PHN2" / "PD94"
 *   PDF  → %PDF     → base64 prefix "JVBERi"
 *   WOFF2→ wOF2     → base64 prefix "d09G"
 *   ZIP  → PK\x03   → base64 prefix "UEsD"
 */
const MAGIC_BYTES = [
  { prefix: 'iVBORw0KGgo', mime: 'image/png'        },
  { prefix: '/9j/',         mime: 'image/jpeg'       },
  { prefix: 'R0lGOD',      mime: 'image/gif'        },
  { prefix: 'UklGR',       mime: 'image/webp'       },
  { prefix: 'Qk',          mime: 'image/bmp'        },
  { prefix: 'AAABAA',      mime: 'image/x-icon'     },
  { prefix: 'PHN2ZWc',     mime: 'image/svg+xml'    }, // <svg
  { prefix: 'PD94bWwg',    mime: 'image/svg+xml'    }, // <?xml (SVG)
  { prefix: 'JVBERi',      mime: 'application/pdf'  },
  { prefix: 'd09G',        mime: 'font/woff2'       },
  { prefix: 'UEsD',        mime: 'application/zip'  },
];

function detectMimeFromBase64(b64) {
  if (!b64) return null;
  for (const { prefix, mime } of MAGIC_BYTES) {
    if (b64.startsWith(prefix)) return mime;
  }
  return null;
}

// ── Deduplication ─────────────────────────────────────────────────────────────

/**
 * Fast non-cryptographic hash (djb2 variant).
 * Good enough for deduplication; not meant for security.
 */
function hashString(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = (((h << 5) + h) ^ str.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/**
 * Builds a dedup key from the record's most stable fields.
 * Uses first 512 chars of body as a fingerprint — enough to distinguish
 * different responses without hashing the entire payload.
 */
function dedupeKey(partial) {
  const body = partial.bodyBase64
    ? partial.bodyBase64.slice(0, 512)
    : (partial.responseBody || '').slice(0, 512);
  return hashString(`${partial.method}|${partial.url}|${partial.status}|${partial.responseSize}|${body}`);
}

/**
 * Returns true if the record is a duplicate within the session.
 * Registers the hash so subsequent identical records are also caught.
 */
function isDuplicate(sessionId, partial) {
  const key = dedupeKey(partial);
  let hashes = seenHashes.get(sessionId);
  if (!hashes) {
    hashes = new Set();
    seenHashes.set(sessionId, hashes);
  }
  if (hashes.has(key)) return true;
  hashes.add(key);
  return false;
}

// ── Utility ───────────────────────────────────────────────────────────────────

/**
 * Converts a CDP headers object {name: value} to array [{name, value}].
 */
function headersObjectToArray(headersObj) {
  if (!headersObj) return [];
  if (Array.isArray(headersObj)) return headersObj;
  return Object.entries(headersObj).map(([name, value]) => ({ name, value }));
}

// ── Init ──────────────────────────────────────────────────────────────────────

// Open DB eagerly so first captures don't have latency.
openDB().catch((err) => console.error('[NetworkAuditor] DB open error:', err));

// Rehydrate state and resolve the readiness gate.
// Even if rehydration fails, we resolve so events are not blocked forever.
rehydrateState()
  .catch((err) => console.warn('[NetworkAuditor] rehydrateState failed:', err))
  .finally(() => { _ready = true; _readyResolve(); });
