/* global chrome */

'use strict';

let currentTabId  = null;
let isCapturing   = false;
let currentSession = null;
let pollInterval  = null;

// ── DOM refs ──────────────────────────────────────────────────────────────────

const tabUrlEl     = document.getElementById('tab-url');
const statusDot    = document.getElementById('status-dot');
const statusText   = document.getElementById('status-text');
const recordCount  = document.getElementById('record-count');
const btnToggle    = document.getElementById('btn-toggle');
const btnExport    = document.getElementById('btn-export');
const btnClear     = document.getElementById('btn-clear');
const btnHistory   = document.getElementById('btn-history');
const filtersHdr   = document.getElementById('filters-header');
const filtersBody  = document.getElementById('filters-body');
const msgEl        = document.getElementById('msg');
const btnSave      = document.getElementById('btn-save-config');
const btnLoad      = document.getElementById('btn-load-config');

// ── Init ──────────────────────────────────────────────────────────────────────

async function init() {
  const tabs = await chromeTabs();
  if (!tabs || tabs.length === 0) return;
  const tab = tabs[0];
  currentTabId = tab.id;
  tabUrlEl.textContent = tab.url || '—';
  tabUrlEl.title = tab.url || '';

  await loadConfig();
  await refreshStatus();
  startPolling();
}

function chromeTabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, resolve);
  });
}

// ── Status polling ────────────────────────────────────────────────────────────

function startPolling() {
  if (pollInterval) clearInterval(pollInterval);
  pollInterval = setInterval(refreshStatus, 2000);
}

async function refreshStatus() {
  if (!currentTabId) return;
  const response = await sendMessage({ action: 'GET_STATUS', tabId: currentTabId });
  if (!response) return;

  isCapturing    = response.capturing;
  currentSession = response.sessionId || null;

  statusDot.className = 'status-dot ' + (isCapturing ? 'capturing' : 'stopped');
  statusText.textContent = isCapturing
    ? `Capturing • ${currentSession || ''}`
    : 'Not capturing';

  const count = response.recordCount || 0;
  recordCount.textContent = count === 1 ? '1 record' : `${count} records`;

  btnToggle.textContent = isCapturing ? 'Stop Capture' : 'Start Capture';
  btnToggle.classList.toggle('capturing', isCapturing);
  btnExport.disabled = !currentSession;
  btnClear.disabled  = !currentSession;
}

// ── Button handlers ───────────────────────────────────────────────────────────

btnToggle.addEventListener('click', async () => {
  if (!currentTabId) return;
  btnToggle.disabled = true;

  if (isCapturing) {
    const res = await sendMessage({ action: 'STOP_CAPTURE', tabId: currentTabId });
    showMsg(res?.success ? 'Capture stopped.' : `Error: ${res?.error}`);
  } else {
    const config = readConfig();
    const res = await sendMessage({ action: 'START_CAPTURE', tabId: currentTabId, config });
    showMsg(res?.success ? `Started: ${res.sessionId}` : `Error: ${res?.error}`);
  }

  await refreshStatus();
  btnToggle.disabled = false;
});

btnExport.addEventListener('click', async () => {
  if (!currentSession) return;
  const res = await sendMessage({
    action: 'EXPORT_SESSION',
    sessionId: currentSession,
    format: 'json',
  });
  showMsg(res?.success ? 'Export started.' : `Error: ${res?.error}`);
});

btnClear.addEventListener('click', async () => {
  if (!currentSession) return;
  if (!confirm('Clear all captured records for this session?')) return;
  const res = await sendMessage({ action: 'CLEAR_SESSION', sessionId: currentSession });
  showMsg(res?.success ? 'Session cleared.' : `Error: ${res?.error}`);
  await refreshStatus();
});

btnHistory.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
});

// ── Filters toggle ────────────────────────────────────────────────────────────

filtersHdr.addEventListener('click', () => {
  const open = filtersBody.classList.toggle('open');
  filtersHdr.classList.toggle('open', open);
});

// ── Config I/O ────────────────────────────────────────────────────────────────

function readConfig() {
  const methods = [...document.querySelectorAll('#f-methods input:checked')]
    .map((el) => el.value);

  const statusRanges = [...document.querySelectorAll('#f-status input:checked')]
    .map((el) => el.value);

  const types = [...document.querySelectorAll('#f-types input:checked')]
    .map((el) => el.value);

  return {
    domains:            textareaToList('f-domains'),
    methods,
    urlAllowlist:       textareaToList('f-url-allowlist'),
    urlBlocklist:       textareaToList('f-url-blocklist'),
    statusRanges,
    types,
    maxBodySize:        parseInt(document.getElementById('f-max-size').value, 10) || 1048576,
    maskSensitive:        document.getElementById('f-mask').checked,
    captureRequestBody:   document.getElementById('f-capture-body').checked,
    deduplicateRequests:  document.getElementById('f-dedup').checked,
  };
}

function applyConfigToUI(config) {
  if (!config) return;

  setTextarea('f-domains',       (config.domains || []).join('\n'));
  setTextarea('f-url-allowlist', (config.urlAllowlist || []).join('\n'));
  setTextarea('f-url-blocklist', (config.urlBlocklist || []).join('\n'));

  setCheckboxGroup('#f-methods input',  config.methods || []);
  setCheckboxGroup('#f-status input',   config.statusRanges || []);
  setCheckboxGroup('#f-types input',    config.types || []);

  if (config.maxBodySize !== undefined) {
    document.getElementById('f-max-size').value = config.maxBodySize;
  }
  if (config.maskSensitive !== undefined) {
    document.getElementById('f-mask').checked = config.maskSensitive;
  }
  if (config.captureRequestBody !== undefined) {
    document.getElementById('f-capture-body').checked = config.captureRequestBody;
  }
  if (config.deduplicateRequests !== undefined) {
    document.getElementById('f-dedup').checked = config.deduplicateRequests;
  }
}

async function saveConfig() {
  const config = readConfig();
  await storageSet({ defaultCaptureConfig: config });
  showMsg('Config saved.');
}

async function loadConfig() {
  const data = await storageGet('defaultCaptureConfig');
  if (data.defaultCaptureConfig) {
    applyConfigToUI(data.defaultCaptureConfig);
  }
}

btnSave.addEventListener('click', saveConfig);
btnLoad.addEventListener('click', async () => {
  await loadConfig();
  showMsg('Config loaded.');
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function textareaToList(id) {
  const el = document.getElementById(id);
  if (!el) return [];
  return el.value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function setTextarea(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value;
}

function setCheckboxGroup(selector, values) {
  document.querySelectorAll(selector).forEach((cb) => {
    cb.checked = values.includes(cb.value);
  });
}

function showMsg(text, duration = 3000) {
  msgEl.textContent = text;
  if (duration > 0) setTimeout(() => { msgEl.textContent = ''; }, duration);
}

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        console.warn('[popup] sendMessage error:', chrome.runtime.lastError.message);
        resolve(null);
      } else {
        resolve(response);
      }
    });
  });
}

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, resolve);
  });
}

function storageSet(items) {
  return new Promise((resolve) => {
    chrome.storage.local.set(items, resolve);
  });
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────
init();
