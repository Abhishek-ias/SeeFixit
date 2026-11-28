// SeeFixit – Offline Report Queue (IndexedDB)
// Day 107: PWA Background Sync support
// Provides add/list/delete operations on the seefixit-offline-queue IndexedDB store.

const DB_NAME    = 'seefixit-offline-queue';
const DB_VERSION = 1;
const STORE_NAME = 'reports';
const SYNC_TAG   = 'seefixit-report-sync';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true,
        });
        store.createIndex('queuedAt', 'queuedAt', { unique: false });
      }
    };

    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror   = (e) => reject(e.target.error);
  });
}

/**
 * Queues an offline report for later background sync.
 * @param {object} reportData - { title, description, category, latitude, longitude, token, imageBase64?, imageMimeType?, imageFilename? }
 * @returns {Promise<number>} The autoincrement ID assigned to the queued record.
 */
export async function enqueueOfflineReport(reportData) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req   = store.add({
      ...reportData,
      queuedAt: new Date().toISOString(),
    });
    req.onsuccess = (e) => {
      resolve(e.target.result);
      // Request a background sync when connectivity is restored
      if ('serviceWorker' in navigator && 'SyncManager' in window) {
        navigator.serviceWorker.ready
          .then((reg) => reg.sync.register(SYNC_TAG))
          .catch(() => {/* sync not available, will retry manually */});
      }
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Returns all queued offline reports.
 * @returns {Promise<Array>}
 */
export async function getQueuedReports() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req   = store.getAll();
    req.onsuccess = (e) => resolve(e.target.result || []);
    req.onerror   = (e) => reject(e.target.error);
  });
}

/**
 * Counts the number of queued offline reports.
 * @returns {Promise<number>}
 */
export async function getQueuedReportCount() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req   = store.count();
    req.onsuccess = (e) => resolve(e.target.result || 0);
    req.onerror   = (e) => reject(e.target.error);
  });
}

/**
 * Deletes a queued offline report by its IndexedDB ID.
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteQueuedReport(id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req   = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror   = (e) => reject(e.target.error);
  });
}

/**
 * Manually flushes the offline queue (used as fallback when Background Sync API is unavailable).
 * Submits each queued report directly and removes it on success.
 * @param {Function} submitFn - async function(report) → fetch response
 * @returns {Promise<{ synced: number, failed: number }>}
 */
export async function manualFlushQueue(submitFn) {
  const reports = await getQueuedReports();
  let synced = 0;
  let failed = 0;

  for (const report of reports) {
    try {
      const response = await submitFn(report);
      if (response?.ok || response?.success) {
        await deleteQueuedReport(report.id);
        synced++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }

  return { synced, failed };
}

/**
 * Converts an image File object to a base64 string for offline storage.
 * @param {File} file
 * @returns {Promise<string>}
 */
export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = (e) => resolve(e.target.result.split(',')[1]); // Strip data URL prefix
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
