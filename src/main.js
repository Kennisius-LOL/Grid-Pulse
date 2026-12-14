/**
 * GRID-PULSE v1.0 Main Bootstrap & Event Wiring.
 */

import { parseDatasetInput } from './engine/parsers.js';
import { sha256Hex, loadDatasetSnapshot } from './engine/storage.js';
import { generateLedgerSampleCsv, generateBenchmarkDataset } from './engine/sampleData.js';
import { createAppState } from './state.js';
import { createGridController } from './ui/grid.js';
import { createProfilerController } from './ui/profiler.js';
import { createPivotController } from './ui/pivot.js';
import { createModalsController } from './ui/modals.js';
import { attachKeyboardShortcuts } from './ui/keyboard.js';

const app = createAppState();

// DOM references
const fileInput = document.getElementById('file-input');
const fileBadge = document.getElementById('file-badge');
const hashBadge = document.getElementById('hash-badge');
const emptyState = document.getElementById('empty-state');
const recentFilesSection = document.getElementById('recent-files-section');
const recentFilesList = document.getElementById('recent-files-list');
const dropOverlay = document.getElementById('drop-overlay');

const gridViewport = document.getElementById('grid-viewport');
const gridCanvas = document.getElementById('grid-scroll-canvas');
const gridHeader = document.getElementById('grid-header');
const gridBody = document.getElementById('grid-body');

const filterInput = document.getElementById('filter-input');
const filterPrompt = filterInput.closest('.filter-prompt');
const filterStatus = document.getElementById('filter-status');
const presetSelect = document.getElementById('preset-select');

const btnRestoreCols = document.getElementById('btn-restore-cols');
const btnPivot = document.getElementById('btn-pivot');
const btnProfiler = document.getElementById('btn-profiler');

const statusRows = document.getElementById('status-rows');
const statusSelected = document.getElementById('status-selected');
const statusCursor = document.getElementById('status-cursor');
const statusSort = document.getElementById('status-sort');
const statusErrors = document.getElementById('status-errors');
const statusTiming = document.getElementById('status-timing');
const statusStorage = document.getElementById('status-storage');

async function ingestText(text, fileName) {
  const t0 = performance.now();
  const parsed = await parseDatasetInput(text, fileName);
  const hash = await sha256Hex(text);
  app.loadDataset({
    headers: parsed.headers,
    rows: parsed.rows,
    fileName,
    fileHash: hash,
    format: parsed.format,
    rawTextForSnapshot: text,
  });
  statusTiming.textContent = `INGEST: ${(performance.now() - t0).toFixed(1)}ms`;
  gridViewport.focus({ preventScroll: true });
}

async function ingestFile(file) {
  const t0 = performance.now();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const hash = await sha256Hex(bytes);
  const parsed = await parseDatasetInput(bytes, file.name);
  const isText = parsed.format !== 'xlsx';
  const rawTextForSnapshot = isText && bytes.length < 480 * 1024
    ? new TextDecoder('utf-8').decode(bytes)
    : null;

  app.loadDataset({
    headers: parsed.headers,
    rows: parsed.rows,
    fileName: file.name,
    fileHash: hash,
    format: parsed.format,
    rawTextForSnapshot,
  });
  statusTiming.textContent = `INGEST: ${(performance.now() - t0).toFixed(1)}ms`;
  gridViewport.focus({ preventScroll: true });
}

async function loadSampleLedger() {
  const csv = generateLedgerSampleCsv(2500);
  await ingestText(csv, 'ledger_q4_2026.csv');
}

async function loadBenchmark250k() {
  const t0 = performance.now();
  const data = generateBenchmarkDataset(250000);
  const hash = await sha256Hex(`gridpulse_benchmark_${data.rowCount}`);
  app.loadDataset({
    headers: data.headers,
    rows: data.rows,
    fileName: data.fileName,
    fileHash: hash,
    format: data.format,
    rawTextForSnapshot: null,
  });
  statusTiming.textContent = `GEN 250K: ${(performance.now() - t0).toFixed(1)}ms`;
  gridViewport.focus({ preventScroll: true });
}

const modals = createModalsController(app, { onIngestText: ingestText });

const grid = createGridController(app, {
  viewportEl: gridViewport,
  canvasEl: gridCanvas,
  headerEl: gridHeader,
  bodyEl: gridBody,
  onOpenColPopover: modals.openColPopover,
});

const profiler = createProfilerController(app, {
  drawerEl: document.getElementById('profiler-drawer'),
  colNameEl: document.getElementById('profiler-col-name'),
  contentEl: document.getElementById('profiler-content'),
  closeBtn: document.getElementById('btn-profiler-close'),
  onFilterApplied: () => {
    filterInput.value = app.state.filterQuery;
  },
});

const pivot = createPivotController(app, {
  panelEl: document.getElementById('pivot-panel'),
  group1Sel: document.getElementById('pivot-group-1'),
  group2Sel: document.getElementById('pivot-group-2'),
  valueSel: document.getElementById('pivot-value-col'),
  metaEl: document.getElementById('pivot-meta'),
  tableWrapEl: document.getElementById('pivot-table-wrap'),
  exportBtn: document.getElementById('btn-pivot-export'),
  closeBtn: document.getElementById('btn-pivot-close'),
  onFilterApplied: () => {
    filterInput.value = app.state.filterQuery;
  },
});

function renderPresets() {
  const presets = app.state.savedPresets;
  presetSelect.innerHTML = `<option value="">PRESETS (${presets.length})</option>`;
  for (const p of presets) {
    const opt = document.createElement('option');
    opt.value = p;
    opt.textContent = p.length > 42 ? `${p.slice(0, 42)}…` : p;
    presetSelect.appendChild(opt);
  }
}

function renderRecentFiles() {
  const recent = app.state.workspace.recentFiles;
  if (!recent || recent.length === 0) {
    recentFilesSection.classList.add('hidden');
    return;
  }
  recentFilesSection.classList.remove('hidden');
  recentFilesList.innerHTML = '';

  for (const item of recent.slice(0, 6)) {
    const snap = loadDatasetSnapshot(item.hash);
    const li = document.createElement('li');
    li.className = `recent-item ${snap ? 'has-snapshot' : ''}`;
    li.innerHTML = `
      <span>${item.fileName}</span>
      <span class="recent-meta">${item.rowCount.toLocaleString('en-US')}×${item.colCount} // ${item.hash.slice(0, 8)} ${snap ? '[CACHED]' : '[VIEW ONLY]'}</span>
    `;
    if (snap) {
      li.addEventListener('click', () => ingestText(snap.text, snap.fileName));
    }
    recentFilesList.appendChild(li);
  }
}

function renderChrome() {
  const hasData = app.state.headers.length > 0;
  emptyState.classList.toggle('hidden', hasData);
  gridViewport.classList.toggle('hidden', !hasData);

  if (!hasData) {
    fileBadge.textContent = 'NO DATASET LOADED';
    hashBadge.textContent = '';
    renderRecentFiles();
    return;
  }

  fileBadge.textContent = app.state.fileName || 'DATASET';
  hashBadge.textContent = app.state.fileHash ? `SHA256:${app.state.fileHash.slice(0, 12)}` : '';

  if (document.activeElement !== filterInput) {
    filterInput.value = app.state.filterQuery;
  }

  filterPrompt.classList.toggle('has-error', Boolean(app.state.filterError));
  filterStatus.className = 'filter-status';
  if (app.state.filterError) {
    filterStatus.classList.add('is-error');
    filterStatus.textContent = `ERR: ${app.state.filterError}`;
  } else if (app.state.filterQuery.trim()) {
    filterStatus.classList.add('is-ok');
    filterStatus.textContent = `${app.state.visibleIndices.length.toLocaleString('en-US')} MATCH (${app.state.filterElapsedMs.toFixed(1)}ms)`;
  } else {
    filterStatus.textContent = '';
  }

  const hiddenCount = app.state.hiddenColumns.length;
  btnRestoreCols.classList.toggle('hidden', hiddenCount === 0);
  if (hiddenCount > 0) {
    btnRestoreCols.innerHTML = `RESTORE (${hiddenCount}) <kbd>⇧X</kbd>`;
  }

  btnProfiler.setAttribute('aria-pressed', app.state.profilerOpen ? 'true' : 'false');
  btnPivot.setAttribute('aria-pressed', app.state.pivotOpen ? 'true' : 'false');

  // Status telemetry
  statusRows.textContent = `ROWS: ${app.state.visibleIndices.length.toLocaleString('en-US')} / ${app.state.rowCount.toLocaleString('en-US')}`;
  statusSelected.textContent = `SEL: ${app.state.selectedSourceRows.size.toLocaleString('en-US')}`;

  const visCols = app.getVisibleColumns();
  const activeColName = visCols[app.state.activeCol] || '—';
  const activeVec = app.state.columnStore.get(activeColName);
  const srcRow = app.state.visibleIndices[app.state.activeRow];
  statusCursor.textContent = srcRow !== undefined
    ? `CELL: R${srcRow + 1} · ${activeColName} (${activeVec?.type || ''})`
    : 'CELL: —';

  statusSort.textContent = app.state.sortPipeline.length === 0
    ? 'SORT: NONE'
    : `SORT: ${app.state.sortPipeline.map((s) => `${s.col} ${s.dir}`).join(', ')}`;

  const errCount = app.getTotalInvalidCount();
  statusErrors.classList.toggle('hidden', errCount === 0);
  statusErrors.textContent = `CAST ERR: ${errCount.toLocaleString('en-US')}`;

  statusTiming.textContent = `FILTER ${app.state.filterElapsedMs.toFixed(1)}ms · SORT ${app.state.sortElapsedMs.toFixed(1)}ms`;
  statusStorage.textContent = app.state.snapshotSaved
    ? 'STORAGE: VIEW + SNAPSHOT (<500KB)'
    : 'STORAGE: VIEW STATE ONLY (VOLATILE DATA)';
}

app.subscribe((_, reason) => {
  renderChrome();
  if (reason === 'dataset' || reason === 'presets') {
    renderPresets();
  }
  if (app.state.headers.length > 0) {
    if (reason === 'cursor' || reason === 'selection') {
      grid.renderHeader();
      grid.renderVisibleRows();
    } else {
      grid.renderAll();
    }
  }
  profiler.render();
  pivot.render();
});

// Button & Control Listeners
const openPicker = () => fileInput.click();
document.getElementById('btn-open').addEventListener('click', openPicker);
document.getElementById('empty-open').addEventListener('click', openPicker);
document.getElementById('btn-sample').addEventListener('click', loadSampleLedger);
document.getElementById('empty-sample').addEventListener('click', loadSampleLedger);
document.getElementById('btn-bench').addEventListener('click', loadBenchmark250k);
document.getElementById('empty-bench').addEventListener('click', loadBenchmark250k);
document.getElementById('btn-paste').addEventListener('click', modals.openPasteModal);
document.getElementById('empty-paste').addEventListener('click', modals.openPasteModal);
document.getElementById('btn-export').addEventListener('click', modals.openExportModal);
document.getElementById('btn-help').addEventListener('click', modals.toggleHelpModal);

btnRestoreCols.addEventListener('click', () => app.restoreAllColumns());

btnProfiler.addEventListener('click', () => {
  if (app.state.headers.length === 0) return;
  if (!app.state.profilerCol) app.state.profilerCol = app.getActiveColumnName();
  app.state.profilerOpen = !app.state.profilerOpen;
  app.emit('profiler');
});

btnPivot.addEventListener('click', () => {
  if (app.state.headers.length === 0) return;
  app.state.pivotOpen = !app.state.pivotOpen;
  app.emit('pivot');
});

fileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (file) {
    await ingestFile(file);
    fileInput.value = '';
  }
});

// Filter bar live AST parsing (debounced 40ms)
let filterTimer = null;
filterInput.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    app.setFilterQuery(filterInput.value);
  }, 40);
});

filterInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(filterTimer);
    app.setFilterQuery(filterInput.value);
    gridViewport.focus({ preventScroll: true });
  }
});

document.getElementById('btn-clear-filter').addEventListener('click', () => {
  filterInput.value = '';
  app.setFilterQuery('');
  gridViewport.focus({ preventScroll: true });
});

document.getElementById('btn-save-preset').addEventListener('click', () => {
  app.saveCurrentPreset();
});

presetSelect.addEventListener('change', () => {
  if (!presetSelect.value) return;
  filterInput.value = presetSelect.value;
  app.setFilterQuery(presetSelect.value);
  presetSelect.value = '';
  gridViewport.focus({ preventScroll: true });
});

// Global Drag & Drop
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    await ingestFile(file);
  }
});

// Global Ctrl/Cmd + V raw text paste when not focused inside an input/textarea
window.addEventListener('paste', async (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
    return;
  }
  const text = e.clipboardData?.getData('text/plain');
  if (text && text.trim()) {
    e.preventDefault();
    await ingestText(text, 'clipboard_paste.txt');
  }
});

attachKeyboardShortcuts(app, {
  grid,
  modals,
  filterInputEl: filterInput,
  gridViewportEl: gridViewport,
  openFilePicker: openPicker,
});

// Native Android WebView bridge helpers
window.__gridPulseHandleBack = () => {
  if (modals.hasOpenModal()) {
    modals.closeAllModals();
    return true;
  }
  if (app.state.profilerOpen) {
    app.state.profilerOpen = false;
    app.emit('profiler');
    return true;
  }
  if (app.state.pivotOpen) {
    app.state.pivotOpen = false;
    app.emit('pivot');
    return true;
  }
  return false;
};

window.__gridPulseLoadNativeFile = async (fileName, base64Data) => {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const hash = await sha256Hex(bytes);
  const parsed = await parseDatasetInput(bytes, fileName);
  const isText = parsed.format !== 'xlsx';
  const rawTextForSnapshot = isText && bytes.length < 480 * 1024
    ? new TextDecoder('utf-8').decode(bytes)
    : null;
  app.loadDataset({
    headers: parsed.headers,
    rows: parsed.rows,
    fileName,
    fileHash: hash,
    format: parsed.format,
    rawTextForSnapshot,
  });
};

// Initial Bootstrap: restore last cached small snapshot if available
(async function init() {
  renderChrome();
  const activeHash = app.state.workspace.activeFileHash;
  if (activeHash) {
    const snap = loadDatasetSnapshot(activeHash);
    if (snap && snap.text) {
      try {
        await ingestText(snap.text, snap.fileName || 'restored.csv');
      } catch {
        // Ignore corrupt snapshot
      }
    }
  }
})();
