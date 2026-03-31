/* global chrome */

'use strict';

const msgEl = document.getElementById('msg');

// ── Default config ────────────────────────────────────────────────────────────

const DEFAULT_CONFIG = {
  domains:            [],
  methods:            ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  urlAllowlist:       [],
  urlBlocklist:       [],
  statusRanges:       ['2xx', '3xx', '4xx', '5xx'],
  types:              [],
  maxBodySize:        1048576,
  maskSensitive:      true,
  captureRequestBody: false,
};

// ── Read config from form ─────────────────────────────────────────────────────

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
    maxBodySize:        parseInt(document.getElementById('f-max-size').value, 10) || 0,
    maskSensitive:      document.getElementById('f-mask').checked,
    captureRequestBody: document.getElementById('f-capture-body').checked,
  };
}

// ── Apply config to form ──────────────────────────────────────────────────────

function applyConfigToUI(config) {
  if (!config) return;

  setTextarea('f-domains',       (config.domains || []).join('\n'));
  setTextarea('f-url-allowlist', (config.urlAllowlist || []).join('\n'));
  setTextarea('f-url-blocklist', (config.urlBlocklist || []).join('\n'));

  setCheckboxGroup('#f-methods input', config.methods || []);
  setCheckboxGroup('#f-status input',  config.statusRanges || []);
  setCheckboxGroup('#f-types input',   config.types || []);

  if (config.maxBodySize !== undefined) {
    document.getElementById('f-max-size').value = config.maxBodySize;
  }
  document.getElementById('f-mask').checked
    = config.maskSensitive !== undefined ? config.maskSensitive : true;
  document.getElementById('f-capture-body').checked
    = !!config.captureRequestBody;
}

// ── Storage ───────────────────────────────────────────────────────────────────

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

// ── Buttons ───────────────────────────────────────────────────────────────────

document.getElementById('btn-save').addEventListener('click', async () => {
  const config = readConfig();
  await storageSet({ defaultCaptureConfig: config });
  showMsg('Default configuration saved.');
});

document.getElementById('btn-reset').addEventListener('click', () => {
  applyConfigToUI(DEFAULT_CONFIG);
  showMsg('Reset to defaults. Click "Save as Default" to persist.');
});

document.getElementById('btn-history').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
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

function showMsg(text, duration = 4000) {
  msgEl.textContent = text;
  if (duration > 0) setTimeout(() => { msgEl.textContent = ''; }, duration);
}

// ── Init ──────────────────────────────────────────────────────────────────────

async function init() {
  const data = await storageGet('defaultCaptureConfig');
  applyConfigToUI(data.defaultCaptureConfig || DEFAULT_CONFIG);
}

init();
