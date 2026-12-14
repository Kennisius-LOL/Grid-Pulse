/**
 * Client-side Workspace Persistence & SHA-256 Hashing Engine.
 * Persists view state in localStorage under `gridpulse_v1_workspace` matching PRD Section 5.
 * Protects localStorage quota by strictly capping cached dataset snapshots below 500 KB.
 */

export const WORKSPACE_KEY = 'gridpulse_v1_workspace';
export const SNAPSHOT_PREFIX = 'gridpulse_v1_snapshot_';
export const MAX_SNAPSHOT_BYTES = 500 * 1024;
const MAX_RECENT_FILES = 10;

const textEncoder = new TextEncoder();

// Pure-JS SHA-256 fallback for environments without crypto.subtle
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Fallback(bytes) {
  const l = bytes.length;
  const bitLen = l * 8;
  const paddedLen = Math.ceil((l + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[l] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K256[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H).map((x) => x.toString(16).padStart(8, '0')).join('');
}

export async function sha256Hex(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : textEncoder.encode(String(input));

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      const out = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < out.length; i++) {
        hex += out[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch {
      // Fallback below
    }
  }
  return sha256Fallback(bytes);
}

function getStore(storage = globalThis.localStorage) {
  return storage || null;
}

export function createEmptyWorkspace() {
  return {
    activeFileHash: null,
    recentFiles: [],
    viewStateByHash: {},
  };
}

export function loadWorkspace(storage = globalThis.localStorage) {
  const store = getStore(storage);
  if (!store) return createEmptyWorkspace();
  try {
    const raw = store.getItem(WORKSPACE_KEY);
    if (!raw) return createEmptyWorkspace();
    const parsed = JSON.parse(raw);
    return {
      activeFileHash: parsed.activeFileHash || null,
      recentFiles: Array.isArray(parsed.recentFiles) ? parsed.recentFiles : [],
      viewStateByHash: parsed.viewStateByHash && typeof parsed.viewStateByHash === 'object' ? parsed.viewStateByHash : {},
    };
  } catch {
    return createEmptyWorkspace();
  }
}

export function saveWorkspace(workspace, storage = globalThis.localStorage) {
  const store = getStore(storage);
  if (!store) return false;
  try {
    store.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
    return true;
  } catch {
    // Evict snapshots if storage is full and retry once
    evictOldestSnapshots(store, 2);
    try {
      store.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
      return true;
    } catch {
      return false;
    }
  }
}

export function upsertRecentFile(workspace, meta) {
  workspace.activeFileHash = meta.hash;
  const filtered = workspace.recentFiles.filter((f) => f.hash !== meta.hash);
  filtered.unshift({
    hash: meta.hash,
    fileName: meta.fileName,
    rowCount: meta.rowCount,
    colCount: meta.colCount,
    lastOpened: new Date().toISOString(),
  });
  workspace.recentFiles = filtered.slice(0, MAX_RECENT_FILES);
}

export function getViewState(workspace, hash) {
  const existing = workspace.viewStateByHash[hash];
  if (!existing) {
    return {
      filterQuery: '',
      sortPipeline: [],
      hiddenColumns: [],
      columnWidths: {},
      pinnedLeft: [],
      manualTypes: {},
      savedPresets: [],
    };
  }
  return {
    filterQuery: existing.filterQuery || '',
    sortPipeline: Array.isArray(existing.sortPipeline) ? existing.sortPipeline : [],
    hiddenColumns: Array.isArray(existing.hiddenColumns) ? existing.hiddenColumns : [],
    columnWidths: existing.columnWidths || {},
    pinnedLeft: Array.isArray(existing.pinnedLeft) ? existing.pinnedLeft : [],
    manualTypes: existing.manualTypes || {},
    savedPresets: Array.isArray(existing.savedPresets) ? existing.savedPresets : [],
  };
}

export function evictOldestSnapshots(storage = globalThis.localStorage, count = 1) {
  const store = getStore(storage);
  if (!store) return;
  const ws = loadWorkspace(store);
  const recentOrder = ws.recentFiles.map((f) => f.hash);
  const keys = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(SNAPSHOT_PREFIX)) {
      keys.push(k);
    }
  }
  keys.sort((a, b) => {
    const ha = a.slice(SNAPSHOT_PREFIX.length);
    const hb = b.slice(SNAPSHOT_PREFIX.length);
    const ia = recentOrder.indexOf(ha);
    const ib = recentOrder.indexOf(hb);
    return (ib === -1 ? 9999 : ib) - (ia === -1 ? 9999 : ia);
  });
  for (let i = 0; i < Math.min(count, keys.length); i++) {
    store.removeItem(keys[i]);
  }
}

/**
 * Save small dataset snapshot strictly under 500 KB. Large or binary datasets live in volatile memory only.
 */
export function saveDatasetSnapshot(hash, fileName, payload, storage = globalThis.localStorage) {
  const store = getStore(storage);
  if (!store || !hash || payload === null || payload === undefined) return false;

  let textPayload;
  if (typeof payload === 'string') {
    textPayload = payload;
  } else if (payload instanceof Uint8Array) {
    if (payload.byteLength >= MAX_SNAPSHOT_BYTES) return false;
    textPayload = new TextDecoder('utf-8').decode(payload);
  } else {
    return false;
  }

  const payloadObj = { fileName, text: textPayload, savedAt: Date.now() };
  const serialized = JSON.stringify(payloadObj);
  const byteSize = textEncoder.encode(serialized).length;

  if (byteSize >= MAX_SNAPSHOT_BYTES) {
    return false;
  }

  try {
    store.setItem(`${SNAPSHOT_PREFIX}${hash}`, serialized);
    return true;
  } catch {
    evictOldestSnapshots(store, 3);
    try {
      store.setItem(`${SNAPSHOT_PREFIX}${hash}`, serialized);
      return true;
    } catch {
      return false;
    }
  }
}

export function loadDatasetSnapshot(hash, storage = globalThis.localStorage) {
  const store = getStore(storage);
  if (!store || !hash) return null;
  try {
    const raw = store.getItem(`${SNAPSHOT_PREFIX}${hash}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
