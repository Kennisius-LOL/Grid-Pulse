/**
 * Modals & Column Schema Popover Controllers.
 */

import { COLUMN_TYPES } from '../engine/schema.js';
import { exportDataset, triggerDownload } from '../engine/exporter.js';

export function createModalsController(app, { onIngestText }) {
  const exportModal = document.getElementById('export-modal');
  const exportFilename = document.getElementById('export-filename');
  const exportFilteredLabel = document.getElementById('export-filtered-label');
  const exportFullLabel = document.getElementById('export-full-label');
  const confirmExportBtn = document.getElementById('btn-confirm-export');

  const pasteModal = document.getElementById('paste-modal');
  const pasteTextarea = document.getElementById('paste-textarea');
  const confirmPasteBtn = document.getElementById('btn-confirm-paste');

  const helpModal = document.getElementById('help-modal');

  const colPopover = document.getElementById('col-popover');
  const popoverTitle = document.getElementById('popover-col-title');
  const popoverTypeList = document.getElementById('popover-type-list');
  const popoverClose = document.getElementById('popover-close');
  const popoverPin = document.getElementById('popover-pin');
  const popoverProfile = document.getElementById('popover-profile');
  const popoverHide = document.getElementById('popover-hide');

  let popoverColName = null;

  function closeAllModals() {
    exportModal.classList.add('hidden');
    pasteModal.classList.add('hidden');
    helpModal.classList.add('hidden');
    colPopover.classList.add('hidden');
  }

  function hasOpenModal() {
    return (
      !exportModal.classList.contains('hidden') ||
      !pasteModal.classList.contains('hidden') ||
      !helpModal.classList.contains('hidden')
    );
  }

  function openExportModal() {
    if (app.state.headers.length === 0) return;
    closeAllModals();
    const base = (app.state.fileName || 'gridpulse_export').replace(/\.[^.]+$/, '');
    exportFilename.value = base;
    exportFilteredLabel.textContent = `FILTERED VIEW (${app.state.visibleIndices.length.toLocaleString('en-US')} ROWS)`;
    exportFullLabel.textContent = `FULL DATASET (${app.state.rowCount.toLocaleString('en-US')} ROWS)`;
    exportModal.classList.remove('hidden');
    exportFilename.focus();
    exportFilename.select();
  }

  function openPasteModal() {
    closeAllModals();
    pasteTextarea.value = '';
    pasteModal.classList.remove('hidden');
    pasteTextarea.focus();
  }

  function toggleHelpModal() {
    const isHidden = helpModal.classList.contains('hidden');
    closeAllModals();
    if (isHidden) {
      helpModal.classList.remove('hidden');
    }
  }

  function openColPopover(colName, anchorRect) {
    const vec = app.state.columnStore.get(colName);
    if (!vec) return;
    popoverColName = colName;
    popoverTitle.textContent = colName;

    const isManual = Boolean(app.state.manualTypes[colName]);
    popoverTypeList.innerHTML = '';

    for (const t of ['AUTO', ...COLUMN_TYPES]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      const active = t === 'AUTO' ? !isManual : (isManual && vec.type === t);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = t === 'AUTO' ? `AUTO (${vec.inferredType})` : t;
      btn.addEventListener('click', () => {
        app.setColumnType(colName, t);
        colPopover.classList.add('hidden');
      });
      popoverTypeList.appendChild(btn);
    }

    const isPinned = app.state.pinnedLeft.includes(colName);
    popoverPin.textContent = isPinned ? 'UNPIN COLUMN' : 'PIN COLUMN LEFT';

    colPopover.classList.remove('hidden');
    const left = Math.min(window.innerWidth - 252, Math.max(8, anchorRect.left));
    const top = Math.min(window.innerHeight - 280, anchorRect.bottom + 4);
    colPopover.style.left = `${left}px`;
    colPopover.style.top = `${top}px`;
  }

  // Modal Close Buttons & Backdrop clicks
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal)?.classList.add('hidden');
    });
  });

  [exportModal, pasteModal, helpModal].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  confirmExportBtn.addEventListener('click', () => {
    const format = document.querySelector('input[name="export-format"]:checked')?.value || 'xlsx';
    const scope = document.querySelector('input[name="export-scope"]:checked')?.value || 'filtered';
    const colsMode = document.querySelector('input[name="export-cols"]:checked')?.value || 'visible';
    const headers = colsMode === 'visible' ? app.getVisibleColumns() : [...app.state.headers];

    let rowIndices;
    if (scope === 'filtered') {
      rowIndices = app.state.visibleIndices;
    } else {
      rowIndices = new Int32Array(app.state.rowCount);
      for (let i = 0; i < app.state.rowCount; i++) rowIndices[i] = i;
    }

    const res = exportDataset({
      columnStore: app.state.columnStore,
      headers,
      rowIndices,
      format,
      baseName: exportFilename.value.trim() || 'gridpulse_export',
    });

    triggerDownload(res.data, res.mimeType, res.fileName);
    exportModal.classList.add('hidden');
  });

  confirmPasteBtn.addEventListener('click', async () => {
    const text = pasteTextarea.value;
    if (!text.trim()) return;
    pasteModal.classList.add('hidden');
    await onIngestText(text, 'pasted_data.txt');
  });

  popoverClose.addEventListener('click', () => colPopover.classList.add('hidden'));
  popoverPin.addEventListener('click', () => {
    if (popoverColName) app.togglePinColumn(popoverColName);
    colPopover.classList.add('hidden');
  });
  popoverProfile.addEventListener('click', () => {
    if (popoverColName) {
      app.state.profilerCol = popoverColName;
      app.state.profilerOpen = true;
      app.emit('profiler');
    }
    colPopover.classList.add('hidden');
  });
  popoverHide.addEventListener('click', () => {
    if (popoverColName) app.hideColumn(popoverColName);
    colPopover.classList.add('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!colPopover.classList.contains('hidden') && !colPopover.contains(e.target)) {
      colPopover.classList.add('hidden');
    }
  });

  return {
    openExportModal,
    openPasteModal,
    toggleHelpModal,
    openColPopover,
    closeAllModals,
    hasOpenModal,
  };
}
