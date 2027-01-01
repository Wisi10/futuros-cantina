"use client";
// ============================================================================
// Cola offline de ventas — IndexedDB
// ============================================================================
// Cuando no hay internet, las ventas se guardan acá con todo lo necesario
// para sync después. Estado: pending → syncing → synced (o failed).
// ============================================================================

const DB_NAME = "futuros_cantina_offline";
const DB_VERSION = 1;
const STORE_SALES = "pending_sales";

let dbPromise = null;

function openDB() {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_SALES)) {
        const store = db.createObjectStore(STORE_SALES, { keyPath: "local_id" });
        store.createIndex("status", "status", { unique: false });
        store.createIndex("created_at", "created_at", { unique: false });
      }
    };
  });
  return dbPromise;
}

function tx(storeName, mode = "readonly") {
  return openDB().then((db) => {
    if (!db) throw new Error("IndexedDB no disponible");
    return db.transaction(storeName, mode).objectStore(storeName);
  });
}

// Genera un ID local único para venta offline (se reemplaza con server ID al sync)
export function generateLocalSaleId() {
  return "local_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
}

// Enqueue una venta pendiente. saleData es el payload completo que se va a
// enviar al sync (incluye sale header + payments + items + opciones).
export async function enqueueSale(saleData) {
  const store = await tx(STORE_SALES, "readwrite");
  const record = {
    local_id: saleData.local_id || generateLocalSaleId(),
    created_at: new Date().toISOString(),
    status: "pending",
    attempts: 0,
    last_error: null,
    last_attempt_at: null,
    server_id: null,
    server_sale_number: null,
    data: saleData,
  };
  return new Promise((resolve, reject) => {
    const req = store.add(record);
    req.onsuccess = () => resolve(record);
    req.onerror = () => reject(req.error);
  });
}

// Tras MAX_ATTEMPTS errores del servidor la venta queda "con error": ya no se
// reintenta sola, solo al abrir la app o con el botón Reintentar.
export const MAX_ATTEMPTS = 5;
// Una venta en "syncing" más vieja que esto quedó a medias (app cerrada): se recupera.
const STALE_SYNC_MS = 2 * 60 * 1000;

const isExhausted = (r) => r.status === "failed" && (r.attempts || 0) >= MAX_ATTEMPTS;
const isStaleSync = (r) =>
  r.status === "syncing" && Date.now() - new Date(r.last_attempt_at || 0).getTime() > STALE_SYNC_MS;

// Ventas por subir, en orden cronológico. includeExhausted: también las "con error".
export async function getPendingSales({ includeExhausted = false } = {}) {
  const all = await getAllSalesIncludingSynced();
  return all
    .filter((r) => r.status === "pending" || r.status === "failed" || isStaleSync(r))
    .filter((r) => includeExhausted || !isExhausted(r))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

export async function getAllSalesIncludingSynced() {
  const store = await tx(STORE_SALES, "readonly");
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result || []);
  });
}

// pending: por subir (incluye las que están subiendo). failed: con error, requieren revisión.
export async function countQueue() {
  const all = await getAllSalesIncludingSynced();
  const failed = all.filter(isExhausted).length;
  const pending = all.filter((r) => r.status !== "synced").length - failed;
  return { pending, failed };
}

export async function getSale(localId) {
  const store = await tx(STORE_SALES, "readonly");
  return new Promise((resolve, reject) => {
    const req = store.get(localId);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result || null);
  });
}

// Retorna el registro fresco (puede haber sido anulado después de listarlo).
export async function markSyncing(localId) {
  return updateRecord(localId, (r) => ({
    ...r,
    status: "syncing",
    last_attempt_at: new Date().toISOString(),
  }));
}

export async function markSynced(localId, serverId, serverSaleNumber) {
  return updateRecord(localId, (r) => ({
    ...r,
    status: "synced",
    server_id: serverId,
    server_sale_number: serverSaleNumber,
    synced_at: new Date().toISOString(),
  }));
}

// countAttempt=false para cortes de red: no gastan intentos.
export async function markFailed(localId, errorMessage, countAttempt = true) {
  return updateRecord(localId, (r) => ({
    ...r,
    status: "failed",
    last_error: errorMessage,
    attempts: (r.attempts || 0) + (countAttempt ? 1 : 0),
  }));
}

// Recuerda qué descuentos de stock ya se aplicaron, para no repetirlos al reintentar.
export async function markStockDone(localId, movementId) {
  return updateRecord(localId, (r) => ({
    ...r,
    stock_done: { ...(r.stock_done || {}), [movementId]: true },
  }));
}

// Anula una venta que NUNCA se intentó subir. Se sube igual, ya anulada, para
// dejar rastro. Retorna false si ya se empezó a subir (anular por la vía normal).
export async function voidUnsyncedSale(localId, reason) {
  let done = false;
  await updateRecord(localId, (r) => {
    if (r.status !== "pending" || r.last_attempt_at) return r;
    done = true;
    return { ...r, voided: { at: new Date().toISOString(), reason } };
  });
  return done;
}

async function updateRecord(localId, updater) {
  const store = await tx(STORE_SALES, "readwrite");
  return new Promise((resolve, reject) => {
    const getReq = store.get(localId);
    getReq.onerror = () => reject(getReq.error);
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (!existing) { resolve(null); return; }
      const updated = updater(existing);
      const putReq = store.put(updated);
      putReq.onerror = () => reject(putReq.error);
      putReq.onsuccess = () => resolve(updated);
    };
  });
}

// Limpiar ventas synced más viejas que N días (mantenimiento)
export async function cleanupOldSynced(daysOld = 7) {
  const store = await tx(STORE_SALES, "readwrite");
  const cutoff = Date.now() - daysOld * 24 * 60 * 60 * 1000;
  return new Promise((resolve, reject) => {
    let deleted = 0;
    const req = store.openCursor();
    req.onerror = () => reject(req.error);
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        const r = cursor.value;
        if (r.status === "synced" && r.synced_at && new Date(r.synced_at).getTime() < cutoff) {
          cursor.delete();
          deleted++;
        }
        cursor.continue();
      } else {
        resolve(deleted);
      }
    };
  });
}
