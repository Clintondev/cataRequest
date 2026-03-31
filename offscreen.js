/**
 * Offscreen document for Network Auditor.
 * Handles file system operations that require a DOM context,
 * such as the File System Access API (showDirectoryPicker).
 *
 * Supported message actions:
 *   - PICK_DIRECTORY: opens directory picker, returns handle info
 *   - WRITE_FILE: writes content to a file in a previously picked directory
 */

'use strict';

/**
 * Stored directory handles, keyed by a handle ID generated here.
 * @type {Map<string, FileSystemDirectoryHandle>}
 */
const directoryHandles = new Map();

/**
 * Generate a simple random ID for handle references.
 */
function makeHandleId() {
  return `dh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// Listen for messages from the service worker or other extension pages.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleOffscreenMessage(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ success: false, error: err.message }));
  return true; // Keep message channel open for async response
});

/**
 * Routes incoming messages to the appropriate handler.
 * @param {Object} message
 * @returns {Promise<Object>}
 */
async function handleOffscreenMessage(message) {
  const { action } = message;

  switch (action) {
    case 'PICK_DIRECTORY':
      return handlePickDirectory(message);

    case 'WRITE_FILE':
      return handleWriteFile(message);

    case 'LIST_DIRECTORY':
      return handleListDirectory(message);

    default:
      return { success: false, error: `Unknown offscreen action: ${action}` };
  }
}

/**
 * Opens a directory picker dialog and stores the resulting handle.
 * Returns the handle ID so the service worker can reference it later
 * via WRITE_FILE messages.
 *
 * @param {Object} _message - Unused for this action
 * @returns {Promise<{success: boolean, handleId?: string, name?: string, error?: string}>}
 */
async function handlePickDirectory(_message) {
  if (!('showDirectoryPicker' in window)) {
    return { success: false, error: 'File System Access API not available' };
  }

  let dirHandle;
  try {
    dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (err) {
    if (err.name === 'AbortError') {
      return { success: false, error: 'User cancelled directory picker' };
    }
    return { success: false, error: err.message };
  }

  const handleId = makeHandleId();
  directoryHandles.set(handleId, dirHandle);

  return {
    success:  true,
    handleId,
    name:     dirHandle.name,
  };
}

/**
 * Writes text content to a named file inside a previously picked directory.
 *
 * @param {Object} message
 * @param {string} message.handleId - ID returned by PICK_DIRECTORY
 * @param {string} message.filename - Target filename
 * @param {string} message.content  - UTF-8 string content to write
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function handleWriteFile({ handleId, filename, content }) {
  const dirHandle = directoryHandles.get(handleId);
  if (!dirHandle) {
    return { success: false, error: `No directory handle found for ID: ${handleId}` };
  }

  if (!filename || typeof filename !== 'string') {
    return { success: false, error: 'filename is required' };
  }

  try {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable   = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
    return { success: true, filename };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Lists files in a previously picked directory.
 *
 * @param {Object} message
 * @param {string} message.handleId - ID returned by PICK_DIRECTORY
 * @returns {Promise<{success: boolean, files?: string[], error?: string}>}
 */
async function handleListDirectory({ handleId }) {
  const dirHandle = directoryHandles.get(handleId);
  if (!dirHandle) {
    return { success: false, error: `No directory handle found for ID: ${handleId}` };
  }

  try {
    const files = [];
    for await (const [name] of dirHandle.entries()) {
      files.push(name);
    }
    return { success: true, files };
  } catch (err) {
    return { success: false, error: err.message };
  }
}
