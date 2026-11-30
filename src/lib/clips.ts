/** Almacenamiento local (IndexedDB) de clips de evento para uso sin conexión y reproducción posterior. */

const DB_NAME = "guiavision";
const STORE = "clips";
const MAX_LOCAL_CLIPS = 30;

export interface StoredClip {
  id: string;
  createdAt: string;
  mimeType: string;
  reason: string;
  durationMs: number;
  blob: Blob;
  remotePath?: string | null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("No se pudo abrir IndexedDB"));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
    tx.onabort = () => db.close();
  });
}

export async function putClip(clip: StoredClip): Promise<void> {
  await run("readwrite", (s) => s.put(clip));
  await pruneClips();
}

export async function getClip(id: string): Promise<StoredClip | null> {
  try {
    const result = await run<StoredClip | undefined>("readonly", (s) => s.get(id));
    return result ?? null;
  } catch {
    return null;
  }
}

export async function listClips(): Promise<StoredClip[]> {
  try {
    const all = await run<StoredClip[]>("readonly", (s) => s.getAll());
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export async function deleteClip(id: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(id));
  } catch {
    /* noop */
  }
}

export async function setClipRemotePath(id: string, remotePath: string): Promise<void> {
  const clip = await getClip(id);
  if (!clip) return;
  await putClip({ ...clip, remotePath });
}

async function pruneClips(): Promise<void> {
  const all = await listClips();
  const extra = all.slice(MAX_LOCAL_CLIPS);
  for (const clip of extra) await deleteClip(clip.id);
}
