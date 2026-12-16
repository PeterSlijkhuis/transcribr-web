// saved.js -- finished transcripts (with edits) kept in IndexedDB so they
// survive closing the app. Audio is not kept, only the transcript.

const DB = "transcribr-web";
const STORE = "transcripts";

// One shared connection, so writes run in the order they were made (a
// save still in flight can't land after a delete and bring a removed
// transcript back).
let dbPromise = null;
function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    dbPromise = null; // try again next time (e.g. storage was blocked)
    throw e;
  });
  return dbPromise;
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const putTranscript = (record) => run("readwrite", (s) => s.put(record));
export const deleteTranscript = (id) => run("readwrite", (s) => s.delete(id));
// Oldest first, the order they were added in.
export const allTranscripts = async () => (await run("readonly", (s) => s.getAll())).sort((a, b) => a.created - b.created);

// The fields a transcript needs to come back: what the editor and the
// downloads read. Plain data, so IndexedDB can store it.
export function transcriptRecord(job) {
  const { id, created, name, kind, durationSec, rows, names, extraSpeakers, model, language, translatedTo, original, tookSec } = job;
  // How it was made, for the downloads' method paragraph (shared.js apaMethod).
  const { method, edited, translatedFrom, translation, pseudonymized, ownNames } = job;
  return { id, created, name, kind, durationSec, rows, names, extraSpeakers, model, language, translatedTo, original, tookSec, method, edited, translatedFrom, translation, pseudonymized, ownNames };
}
