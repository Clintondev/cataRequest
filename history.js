/* global chrome */

'use strict';

const PAGE_SIZE = 50;

let currentSession = null;
let currentPage    = 0;   // 0-based
let totalRecords   = 0;
let urlFilter      = '';
let sortOrder      = 'desc'; // 'desc' = newest first, 'asc' = oldest first
let allRecordsCache = []; // all loaded records
let selectedRow    = null;
let isLoadingMore  = false;
let hasMoreRecords = true;

// ── DOM refs ──────────────────────────────────────────────────────────────────

const sessionSelect  = document.getElementById('session-select');
const urlSearch      = document.getElementById('url-search');
const sortOrderSelect = document.getElementById('sort-order');
const hideDuplicates = document.getElementById('hide-duplicates');
const btnRefresh     = document.getElementById('btn-refresh');
const btnExport      = document.getElementById('btn-export');
const btnClear       = document.getElementById('btn-clear');
const recordsBody    = document.getElementById('records-body');
const btnPrev        = document.getElementById('btn-prev');
const btnNext        = document.getElementById('btn-next');
const pageInfo       = document.getElementById('page-info');
const detailPanel    = document.getElementById('detail-panel');
const detailBody     = document.getElementById('detail-body');
const btnExportGrouped = document.getElementById('btn-export-grouped');
const btnCloseDetail   = document.getElementById('btn-close-detail');
const loadingOverlay = document.getElementById('loading-overlay');
const tableWrapper   = document.querySelector('.table-wrapper');

// ── Init ──────────────────────────────────────────────────────────────────────

async function init() {
  console.log('[init] Starting...');
  await loadSessions();

  // Setup infinite scroll - try multiple elements
  const wrapper = document.querySelector('.table-wrapper');
  
  // Listen on the wrapper
  if (wrapper) {
    wrapper.addEventListener('scroll', handleScroll);
    console.log('[init] Scroll listener on .table-wrapper');
  }
  
  // Also listen on window (in case scroll is happening there)
  window.addEventListener('scroll', handleScroll);
  console.log('[init] Scroll listener on window');
  
  // Also try document
  document.addEventListener('scroll', handleScroll, true);
  console.log('[init] Scroll listener on document (capture)');

  // Check if a session was passed in via URL hash
  const hash = window.location.hash.slice(1);
  if (hash && sessionSelect.querySelector(`option[value="${hash}"]`)) {
    sessionSelect.value = hash;
    currentSession = hash;
    await loadPage(0);
  }
  
  console.log('[init] Complete');
}

function handleScroll(e) {
  if (isLoadingMore || !hasMoreRecords || !currentSession) return;
  
  const wrapper = document.querySelector('.table-wrapper');
  if (!wrapper) return;
  
  // Check if we're near the bottom of the table wrapper
  const scrollTop = wrapper.scrollTop || window.scrollY || document.documentElement.scrollTop;
  const scrollHeight = wrapper.scrollHeight || document.documentElement.scrollHeight;
  const clientHeight = wrapper.clientHeight || window.innerHeight;
  
  const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
  
  console.log('[scroll]', { distanceFromBottom, target: e.target?.className || 'window' });
  
  // Load more when within 200px of bottom
  if (distanceFromBottom < 200) {
    console.log('[scroll] Loading more...');
    loadMoreRecords();
  }
}

function onTableScroll() {
  // Deprecated - using handleScroll now
}

// ── Load session list ─────────────────────────────────────────────────────────

async function loadSessions() {
  // Ask service worker for all session IDs via GET_RECORDS with a fake session
  // Instead, we use getAllSessionIds() from DB. But history.js runs in a regular
  // page context, so we need to message the service worker.
  // We use a custom GET_SESSIONS action.
  const res = await sendMessage({ action: 'GET_SESSIONS' });
  const sessions = res?.sessions || [];

  // Clear existing options except the placeholder
  while (sessionSelect.options.length > 1) {
    sessionSelect.remove(1);
  }

  for (const sid of sessions.sort().reverse()) {
    const opt = document.createElement('option');
    opt.value = sid;
    opt.textContent = sid;
    sessionSelect.appendChild(opt);
  }
}

// ── Page loading ──────────────────────────────────────────────────────────────

async function loadPage(page, append = false) {
  if (!currentSession) return;
  if (isLoadingMore) return;
  
  isLoadingMore = true;
  setLoading(true);

  const offset = page * PAGE_SIZE;
  const res = await sendMessage({
    action:    'GET_RECORDS',
    sessionId: currentSession,
    offset,
    limit:     PAGE_SIZE,
    urlFilter: urlFilter || undefined,
    sortOrder: sortOrder,
  });

  setLoading(false);
  isLoadingMore = false;

  if (!res?.success) {
    showEmpty(`Error: ${res?.error || 'Unknown error'}`);
    return;
  }

  let newRecords = res.records || [];
  
  // Sort records based on current sort order (client-side)
  newRecords = sortRecords(newRecords);
  
  if (append) {
    allRecordsCache = [...allRecordsCache, ...newRecords];
    hasMoreRecords = newRecords.length === PAGE_SIZE;
  } else {
    allRecordsCache = newRecords;
    hasMoreRecords = newRecords.length === PAGE_SIZE;
  }
  
  currentPage = page;

  // Get total count
  const countRes = await sendMessage({
    action:    'COUNT_RECORDS',
    sessionId: currentSession,
    urlFilter: urlFilter || undefined,
  });
  totalRecords = countRes?.count || allRecordsCache.length;

  await renderTable(allRecordsCache, append);
  updatePagination();
}

function sortRecords(records) {
  return [...records].sort((a, b) => {
    const diff = (b.timestamp || 0) - (a.timestamp || 0);
    return sortOrder === 'asc' ? -diff : diff;
  });
}

async function loadMoreRecords() {
  if (!hasMoreRecords || isLoadingMore) return;
  await loadPage(currentPage + 1, true);
}

// ── Rendering ─────────────────────────────────────────────────────────────────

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

async function filterDuplicates(records) {
  if (!hideDuplicates.checked) return records;
  
  const seen = new Map();
  const filtered = [];
  
  for (const record of records) {
    // Create a content hash based on response body or base64 content
    let contentKey = null;
    
    if (record.bodyBase64) {
      // Use hash of base64 content for binary files
      contentKey = await calculateHash(record.bodyBase64);
    } else if (record.responseBody && typeof record.responseBody === 'string') {
      if (record.responseBody.startsWith('[base64] ')) {
        // Old format: extract base64 and hash it
        const b64 = record.responseBody.slice(9);
        contentKey = await calculateHash(b64);
      } else if (record.isBinary) {
        // Binary without base64 - use as-is
        contentKey = await calculateHash(record.responseBody);
      } else {
        // For text content, hash the actual content
        contentKey = await calculateHash(record.responseBody);
      }
    }
    
    // Fallback: if no content, use URL as key (same URL = likely same resource)
    if (!contentKey) {
      contentKey = `url:${record.url}`;
    }
    
    if (contentKey && seen.has(contentKey)) {
      // Skip duplicate
      continue;
    }
    
    if (contentKey) {
      seen.set(contentKey, true);
    }
    
    filtered.push(record);
  }
  
  return filtered;
}

async function renderTable(records, append = false) {
  if (!records || records.length === 0) {
    if (!append) {
      showEmpty('No records found for this session.');
    }
    return;
  }

  if (!append) {
    recordsBody.innerHTML = '';
  }

  // Filter duplicates if checkbox is checked
  const displayRecords = await filterDuplicates(records);

  for (const record of displayRecords) {
    const tr = document.createElement('tr');
    tr.dataset.id = record.id;

    const time   = formatTime(record.timestamp);
    const method = record.method || '?';
    const status = record.status || 0;
    const mime   = record.mimeType || '';
    const size   = formatSize(record.responseSize);
    const url    = record.url || '';

    tr.innerHTML = `
      <td class="col-time">${escHtml(time)}</td>
      <td class="col-method ${methodClass(method)}">${escHtml(method)}</td>
      <td class="col-status ${statusClass(status)}">${status || '—'}</td>
      <td class="col-mime" title="${escHtml(mime)}">${escHtml(mime)}</td>
      <td class="col-size">${escHtml(size)}</td>
      <td class="col-url" title="${escHtml(url)}">${escHtml(url)}</td>
    `;

    tr.addEventListener('click', () => selectRow(tr, record));
    recordsBody.appendChild(tr);
  }
  
  // Update pagination with duplicate count
  await updatePaginationWithDuplicates();
}

function showEmpty(msg) {
  recordsBody.innerHTML = `
    <tr>
      <td colspan="6">
        <div class="empty-state">
          <div class="icon">📭</div>
          <div>${escHtml(msg)}</div>
        </div>
      </td>
    </tr>
  `;
  totalRecords = 0;
  updatePagination();
}

function updatePagination() {
  // Note: filterDuplicates is async, so this count might be off
  // We'll update it after rendering completes
  pageInfo.textContent = `Showing ${allRecordsCache.length} of ${totalRecords} records`;
  btnPrev.style.display = 'none'; // Hide pagination buttons - using infinite scroll
  btnNext.style.display = 'none';
}

async function updatePaginationWithDuplicates() {
  const displayRecords = await filterDuplicates(allRecordsCache);
  const hiddenCount = allRecordsCache.length - displayRecords.length;
  
  let text = `Showing ${allRecordsCache.length} of ${totalRecords} records`;
  if (hideDuplicates.checked && hiddenCount > 0) {
    text += ` (${hiddenCount} duplicate${hiddenCount > 1 ? 's' : ''} hidden)`;
  }
  
  pageInfo.textContent = text;
}

// ── Row selection & detail panel ──────────────────────────────────────────────

function selectRow(tr, record) {
  if (selectedRow) selectedRow.classList.remove('active');
  selectedRow = tr;
  tr.classList.add('active');
  showDetail(record);
}

function showDetail(record) {
  detailPanel.classList.add('open');
  document.body.classList.add('detail-open');
  detailBody.innerHTML = '';

  // Meta info
  const metaSection = document.createElement('div');
  metaSection.className = 'detail-section';
  metaSection.innerHTML = `
    <h4>Overview</h4>
    <div class="meta-grid">
      <span class="key">Method</span>  <span class="value ${methodClass(record.method)}">${escHtml(record.method || '?')}</span>
      <span class="key">Status</span>  <span class="value ${statusClass(record.status)}">${record.status || '—'} ${escHtml(record.statusText || '')}</span>
      <span class="key">MIME</span>    <span class="value">${escHtml(record.mimeType || '—')}</span>
      <span class="key">Size</span>    <span class="value">${escHtml(formatSize(record.responseSize))}</span>
      <span class="key">Type</span>    <span class="value">${escHtml(record.resourceType || '—')}</span>
      <span class="key">Time</span>    <span class="value">${escHtml(formatTime(record.timestamp))}</span>
      <span class="key">Binary</span>  <span class="value">${record.isBinary ? 'Yes' : 'No'}</span>
    </div>
  `;
  detailBody.appendChild(metaSection);

  // Full URL
  const urlSection = document.createElement('div');
  urlSection.className = 'detail-section';
  urlSection.innerHTML = `
    <h4>URL</h4>
    <div class="detail-url">${escHtml(record.url || '—')}</div>
  `;
  detailBody.appendChild(urlSection);

  // Request headers
  if (record.requestHeaders && record.requestHeaders.length > 0) {
    detailBody.appendChild(renderHeadersSection('Request Headers', record.requestHeaders));
  }

  // Request body
  if (record.requestBody) {
    const reqBody = document.createElement('div');
    reqBody.className = 'detail-section';
    reqBody.innerHTML = `
      <h4>Request Body</h4>
      <pre class="body-pre">${escHtml(record.requestBody)}</pre>
    `;
    detailBody.appendChild(reqBody);
  }

  // Response headers
  if (record.responseHeaders && record.responseHeaders.length > 0) {
    detailBody.appendChild(renderHeadersSection('Response Headers', record.responseHeaders));
  }

  // Response body
  const respBodySection = document.createElement('div');
  respBodySection.className = 'detail-section';

  const mime = record.mimeType || '';
  // Treat as image if MIME says so, or if CDP resourceType says "Image"
  // (servers sometimes send application/octet-stream for image files)
  const isImage = mime.startsWith('image/') || record.resourceType === 'Image';
  // For rendering, use the real MIME or fall back to image/png (most common)
  const imgMime = mime.startsWith('image/') ? mime : 'image/png';

  // Support both new format (bodyBase64) and old format (responseBody starting with "[base64] ")
  let b64 = record.bodyBase64 || null;
  if (!b64 && typeof record.responseBody === 'string' && record.responseBody.startsWith('[base64] ')) {
    b64 = record.responseBody.slice(9).replace(/\.\.\.$/,'');
  }

  if (record.isBinary && isImage && b64) {
    // Render image inline
    const img = document.createElement('img');
    img.src = `data:${imgMime};base64,${b64}`;
    img.alt = record.url || 'captured image';
    img.style.cssText = 'max-width:100%; max-height:480px; display:block; margin-top:8px; border-radius:4px; background:#111;';

    const downloadBtn = document.createElement('a');
    downloadBtn.href = img.src;
    const ext = imgMime.split('/')[1]?.split(';')[0] || 'png';
    downloadBtn.download = `image_${record.id?.slice(0, 8) || 'file'}.${ext}`;
    downloadBtn.textContent = `Baixar imagem (.${ext})`;
    downloadBtn.style.cssText = 'display:inline-block; margin-top:8px; font-size:12px; color:#7eb8f7; text-decoration:underline; cursor:pointer;';

    const header = document.createElement('h4');
    header.textContent = 'Response Body';

    respBodySection.appendChild(header);
    respBodySection.appendChild(img);
    respBodySection.appendChild(downloadBtn);

  } else if (record.isBinary && b64) {
    // Other binary — offer download
    const ext = mime ? mime.split('/')[1]?.split(';')[0] || 'bin' : 'bin';
    const dataUrl = `data:${mime || 'application/octet-stream'};base64,${b64}`;

    const downloadBtn = document.createElement('a');
    downloadBtn.href = dataUrl;
    downloadBtn.download = `file_${record.id?.slice(0, 8) || 'file'}.${ext}`;
    downloadBtn.textContent = `Baixar arquivo binário (.${ext})`;
    downloadBtn.style.cssText = 'display:inline-block; margin-top:8px; font-size:12px; color:#7eb8f7; text-decoration:underline; cursor:pointer;';

    respBodySection.innerHTML = `
      <h4>Response Body</h4>
      <div style="color:#888; font-style:italic; margin-bottom:4px;">[dado binário — ${escHtml(mime || 'unknown')}]</div>
    `;
    respBodySection.appendChild(downloadBtn);

  } else if (record.isBinary) {
    respBodySection.innerHTML = `
      <h4>Response Body</h4>
      <div class="body-pre" style="color:#888; font-style:italic;">[dado binário — body não disponível]</div>
    `;
  } else if (record.responseBody) {
    let displayBody = record.responseBody;
    // Try to pretty-print JSON
    if (mime.includes('json')) {
      try {
        displayBody = JSON.stringify(JSON.parse(displayBody), null, 2);
      } catch { /* leave as-is */ }
    }
    respBodySection.innerHTML = `
      <h4>Response Body</h4>
      <pre class="body-pre">${escHtml(displayBody)}</pre>
    `;
  } else {
    respBodySection.innerHTML = `
      <h4>Response Body</h4>
      <div class="body-pre" style="color:#666; font-style:italic;">[not captured]</div>
    `;
  }
  detailBody.appendChild(respBodySection);
}

function renderHeadersSection(title, headers) {
  const section = document.createElement('div');
  section.className = 'detail-section';

  const rows = headers
    .map(
      (h) =>
        `<tr><td class="hname">${escHtml(h.name)}</td><td class="hvalue">${escHtml(h.value)}</td></tr>`
    )
    .join('');

  section.innerHTML = `
    <h4>${escHtml(title)}</h4>
    <table class="headers-table"><tbody>${rows}</tbody></table>
  `;
  return section;
}

// ── Event handlers ────────────────────────────────────────────────────────────

sessionSelect.addEventListener('change', async () => {
  currentSession = sessionSelect.value || null;
  currentPage = 0;
  urlFilter = '';
  urlSearch.value = '';
  selectedRow = null;
  detailPanel.classList.remove('open');
  document.body.classList.remove('detail-open');
  hasMoreRecords = true;

  btnExport.disabled        = !currentSession;
  btnExportGrouped.disabled = !currentSession;
  btnClear.disabled         = !currentSession;

  if (currentSession) {
    await loadPage(0);
  } else {
    showEmpty('Select a session to view records.');
  }
});

let searchDebounce = null;
urlSearch.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(async () => {
    urlFilter = urlSearch.value.trim();
    currentPage = 0;
    hasMoreRecords = true;
    await loadPage(0);
  }, 300);
});

hideDuplicates.addEventListener('change', async () => {
  // Re-render current records with or without duplicates
  await renderTable(allRecordsCache, false);
  updatePagination();
});

sortOrderSelect.addEventListener('change', async () => {
  sortOrder = sortOrderSelect.value;
  currentPage = 0;
  hasMoreRecords = true;
  await loadPage(0);
});

btnRefresh.addEventListener('click', async () => {
  await loadSessions();
  if (currentSession) {
    currentPage = 0;
    hasMoreRecords = true;
    await loadPage(0);
  }
});

btnPrev.addEventListener('click', async () => {
  if (currentPage > 0) await loadPage(currentPage - 1);
});

btnNext.addEventListener('click', async () => {
  await loadPage(currentPage + 1);
});

btnExport.addEventListener('click', async () => {
  if (!currentSession) return;
  const res = await sendMessage({
    action:    'EXPORT_SESSION',
    sessionId: currentSession,
    format:    'json',
    hideDuplicates: hideDuplicates.checked,
  });
  if (!res?.success) alert(`Export failed: ${res?.error}`);
});

btnExportGrouped.addEventListener('click', async () => {
  if (!currentSession) return;
  btnExportGrouped.disabled = true;
  btnExportGrouped.textContent = 'Gerando ZIP…';
  const res = await sendMessage({
    action:    'EXPORT_GROUPED',
    sessionId: currentSession,
    hideDuplicates: hideDuplicates.checked,
  });
  btnExportGrouped.disabled = false;
  btnExportGrouped.textContent = 'Export ZIP';
  if (!res?.success) {
    alert(`Export falhou: ${res?.error}`);
  } else if (res.duplicatesRemoved > 0) {
    console.log(`Export concluído: ${res.files} arquivos (${res.duplicatesRemoved} duplicatas removidas)`);
  }
});

btnClear.addEventListener('click', async () => {
  if (!currentSession) return;
  if (!confirm(`Clear all records for session "${currentSession}"?`)) return;
  const res = await sendMessage({ action: 'CLEAR_SESSION', sessionId: currentSession });
  if (res?.success) {
    currentSession = null;
    sessionSelect.value = '';
    btnExport.disabled = true;
    btnExportGrouped.disabled = true;
    btnClear.disabled  = true;
    hasMoreRecords = true;
    showEmpty('Session cleared.');
    await loadSessions();
  } else {
    alert(`Clear failed: ${res?.error}`);
  }
});

btnCloseDetail.addEventListener('click', () => {
  detailPanel.classList.remove('open');
  document.body.classList.remove('detail-open');
  if (selectedRow) {
    selectedRow.classList.remove('active');
    selectedRow = null;
  }
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        console.warn('[history] sendMessage error:', chrome.runtime.lastError.message);
        resolve(null);
      } else {
        resolve(response);
      }
    });
  });
}

function setLoading(visible) {
  loadingOverlay.classList.toggle('visible', visible);
}

function formatTime(timestamp) {
  if (!timestamp) return '—';
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function formatSize(bytes) {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function methodClass(method) {
  if (!method) return '';
  return 'method-' + method.toLowerCase();
}

function statusClass(status) {
  if (!status) return 'status-0';
  const prefix = Math.floor(status / 100);
  return `status-${prefix}xx`;
}

function escHtml(str) {
  if (!str && str !== 0) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────
init();
