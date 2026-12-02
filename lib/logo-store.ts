"use client";

import type { LogoOutline, LogoShape } from "@/lib/logo";
import type { Config } from "@/lib/types";

// The customer's logo kept in the browser, so a refresh does not lose it.
//
// A logo is a file and the pictures traced from it — far too big for
// localStorage, and Blobs besides — so it goes to IndexedDB, which stores
// them as they are. One record, replaced by every new logo and removed when
// the customer goes back to a text. Everything here may fail (a private
// window, blocked storage, an old browser): the configurator then simply
// forgets the logo on a refresh, as it did before.

const DB_NAME = "rozsvietto";
const STORE = "logo";
const KEY = "current";

export type StoredVersion = { outline: LogoOutline; face: Blob | null } | null;

export type StoredLogo = {
  file: Blob;
  fileName: string;
  fileType: string;
  /** What stands in for a file no <img> shows (a PDF's drawn page). */
  rendered: Blob | null;
  cut: StoredVersion;
  box: StoredVersion;
  /** How it was being made, and the sign's settings — restored with it. */
  shape: LogoShape;
  facePrint: boolean;
  config: Config | null;
};

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("no IndexedDB"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadStoredLogo(): Promise<StoredLogo | null> {
  try {
    const rec = (await run("readonly", (s) => s.get(KEY))) as StoredLogo | undefined;
    return rec && rec.file instanceof Blob ? rec : null;
  } catch {
    return null;
  }
}

export async function saveStoredLogo(logo: StoredLogo): Promise<void> {
  try {
    await run("readwrite", (s) => s.put(logo, KEY));
  } catch {
    // Not kept — it still works for this page view.
  }
}

/** Updates how the stored logo is made and the sign's settings, keeping the files. */
export async function updateStoredLogo(patch: Partial<Pick<StoredLogo, "shape" | "facePrint" | "config">>): Promise<void> {
  try {
    const rec = await loadStoredLogo();
    if (!rec) return;
    await run("readwrite", (s) => s.put({ ...rec, ...patch }, KEY));
  } catch {
    // As above.
  }
}

export async function clearStoredLogo(): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(KEY));
  } catch {
    // Nothing stored, or nothing to be done about it.
  }
}
