/**
 * Generates a random UUID using the Web Crypto API.
 * @returns {string}
 */
export function generateUUID() {
  return crypto.randomUUID();
}

/**
 * Generates a session ID in the format "sess_YYYY_MM_DD_NNN".
 * NNN is a zero-padded sequence number that increments per day,
 * persisted in chrome.storage.session.
 * @returns {Promise<string>}
 */
export async function generateSessionId() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateKey = `${yyyy}_${mm}_${dd}`;
  const storageKey = `sessionSeq_${dateKey}`;

  return new Promise((resolve) => {
    const storage = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session
      ? chrome.storage.session
      : null;

    if (!storage) {
      // Fallback for contexts without chrome.storage.session
      const seq = 1;
      resolve(`sess_${dateKey}_${String(seq).padStart(3, '0')}`);
      return;
    }

    storage.get(storageKey, (data) => {
      const seq = (data[storageKey] || 0) + 1;
      storage.set({ [storageKey]: seq }, () => {
        resolve(`sess_${dateKey}_${String(seq).padStart(3, '0')}`);
      });
    });
  });
}
