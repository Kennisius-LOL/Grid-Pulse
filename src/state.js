/**
 * Central Application State Manager for GRID-PULSE v1.0.
 */

import { buildColumnStore, castColumn, updateCellValue } from './engine/schema.js';
import { filterRows } from './engine/filter.js';
import { sortRowIndices } from './engine/sort.js';
import {
  loadWorkspace,
  saveWorkspace,
  upsertRecentFile,
  getViewState,
  saveDatasetSnapshot,
} from './engine/storage.js';

export function createAppState() {
  const listeners = new Set();

  const state = {
    workspace: loadWorkspace(),
    fileName: null,
    fileHash: null,
    format: null,
    headers: [],
    rowCount: 0,
    columnStore: new Map(),
    visibleIndices: new Int32Array(0),

    filterQuery: '',
    filterError: null,
    filterElapsedMs: 0,
    sortElapsedMs: 0,

    sortPipeline: [],
    hiddenColumns: [],
    pinnedLeft: [],
    columnWidths: {},
    manualTypes: {},
    savedPresets: [],

    selectedSourceRows: new Set(),
    activeRow: 0,
    activeCol: 0,

    profilerOpen: false,
    profilerCol: null,
    pivotOpen: false,
    pivotConfig: {
      groupCols: [],
      valueCol: '',
      sortBy: 'count',
      sortDir: 'DESC',
    },

    undoStack: [],
    snapshotSaved: false,
  };

  function emit(reason = 'update') {
    for (const fn of listeners) {
      fn(state, reason);
    }
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function getVisibleColumns() {
    const hiddenSet = new Set(state.hiddenColumns);
    const pinned = [];
    for (const col of state.pinnedLeft) {
      if (state.columnStore.has(col) && !hiddenSet.has(col) && !pinned.includes(col)) {
        pinned.push(col);
      }
    }
    const rest = [];
    for (const col of state.headers) {
      if (!hiddenSet.has(col) && !pinned.includes(col)) {
        rest.push(col);
      }
    }
    return pinned.concat(rest);
  }

  function getColumnWidth(colName) {
    if (state.columnWidths[colName]) return state.columnWidths[colName];
    const vec = state.columnStore.get(colName);
    if (!vec) return 140;
    if (vec.type === 'BOOLEAN') return 105;
    if (vec.type === 'INT') return 120;
    if (vec.type === 'FLOAT') return 135;
    if (vec.type === 'ISO_DATE') return 145;
    return 175;
  }

  function persistViewState() {
    if (!state.fileHash) return;
    state.workspace.viewStateByHash[state.fileHash] = {
      filterQuery: state.filterQuery,
      sortPipeline: state.sortPipeline,
      hiddenColumns: state.hiddenColumns,
      columnWidths: state.columnWidths,
      pinnedLeft: state.pinnedLeft,
      manualTypes: state.manualTypes,
      savedPresets: state.savedPresets,
    };
    saveWorkspace(state.workspace);
  }

  function recomputeView({ resetCursor = false } = {}) {
    if (state.headers.length === 0) {
      state.visibleIndices = new Int32Array(0);
      emit('view');
      return;
    }

    const filt = filterRows(state.filterQuery, state.columnStore, state.rowCount);
    state.filterError = filt.error;
    state.filterElapsedMs = filt.elapsedMs;

    const sorted = sortRowIndices(filt.indices, state.sortPipeline, state.columnStore);
    state.visibleIndices = sorted.indices;
    state.sortElapsedMs = sorted.elapsedMs;

    if (resetCursor) {
      state.activeRow = 0;
    } else if (state.activeRow >= state.visibleIndices.length) {
      state.activeRow = Math.max(0, state.visibleIndices.length - 1);
    }

    const visCols = getVisibleColumns();
    if (state.activeCol >= visCols.length) {
      state.activeCol = Math.max(0, visCols.length - 1);
    }

    persistViewState();
    emit('view');
  }

  function loadDataset({ headers, rows, fileName, fileHash, hash, format, rawTextForSnapshot = null }) {
    const resolvedHash = fileHash || hash || '';
    state.fileName = fileName;
    state.fileHash = resolvedHash;
    state.format = format;
    state.headers = headers;
    state.rowCount = rows.length;
    state.selectedSourceRows.clear();
    state.undoStack = [];

    const view = getViewState(state.workspace, resolvedHash);
    state.filterQuery = view.filterQuery;
    state.sortPipeline = view.sortPipeline.filter((s) => headers.includes(s.col));
    state.hiddenColumns = view.hiddenColumns.filter((c) => headers.includes(c));
    state.pinnedLeft = view.pinnedLeft.filter((c) => headers.includes(c));
    state.columnWidths = { ...view.columnWidths };
    state.manualTypes = { ...view.manualTypes };
    state.savedPresets = [...view.savedPresets];

    state.columnStore = buildColumnStore(headers, rows, state.manualTypes);

    // Default pivot suggestions
    const firstStr = headers.find((h) => state.columnStore.get(h)?.type === 'STRING') || headers[0] || '';
    const firstNum = headers.find((h) => {
      const t = state.columnStore.get(h)?.type;
      return t === 'FLOAT' || t === 'INT';
    }) || '';
    state.pivotConfig = {
      groupCols: firstStr ? [firstStr] : [],
      valueCol: firstNum,
      sortBy: firstNum ? 'sum' : 'count',
      sortDir: 'DESC',
    };

    state.activeRow = 0;
    state.activeCol = 0;
    state.profilerCol = getVisibleColumns()[0] || null;

    upsertRecentFile(state.workspace, {
      hash: resolvedHash,
      fileName,
      rowCount: rows.length,
      colCount: headers.length,
    });

    state.snapshotSaved = rawTextForSnapshot
      ? saveDatasetSnapshot(resolvedHash, fileName, rawTextForSnapshot)
      : false;

    recomputeView({ resetCursor: true });
    emit('dataset');
  }

  function setFilterQuery(query) {
    state.filterQuery = query;
    recomputeView({ resetCursor: true });
  }

  function appendFilterCondition(clause) {
    const cur = state.filterQuery.trim();
    if (!cur) {
      state.filterQuery = clause;
    } else if (cur.includes(clause)) {
      return;
    } else {
      state.filterQuery = `(${cur}) && ${clause}`;
    }
    recomputeView({ resetCursor: true });
  }

  function saveCurrentPreset() {
    const q = state.filterQuery.trim();
    if (!q) return false;
    if (!state.savedPresets.includes(q)) {
      state.savedPresets.unshift(q);
      state.savedPresets = state.savedPresets.slice(0, 15);
      persistViewState();
      emit('presets');
    }
    return true;
  }

  function cycleSort(colName, additive = false) {
    if (!state.columnStore.has(colName)) return;
    const idx = state.sortPipeline.findIndex((s) => s.col === colName);
    let nextPipeline = additive ? [...state.sortPipeline] : [];

    if (idx === -1) {
      if (additive) {
        nextPipeline.push({ col: colName, dir: 'ASC' });
      } else {
        nextPipeline = [{ col: colName, dir: 'ASC' }];
      }
    } else {
      const currentDir = state.sortPipeline[idx].dir;
      if (currentDir === 'ASC') {
        if (additive) {
          nextPipeline[idx] = { col: colName, dir: 'DESC' };
        } else {
          nextPipeline = [{ col: colName, dir: 'DESC' }];
        }
      } else {
        if (additive) {
          nextPipeline.splice(idx, 1);
        } else {
          nextPipeline = [];
        }
      }
    }

    state.sortPipeline = nextPipeline;
    recomputeView();
  }

  function hideColumn(colName) {
    const vis = getVisibleColumns();
    if (vis.length <= 1 || !state.columnStore.has(colName)) return false;
    if (state.hiddenColumns.includes(colName)) return false;

    state.undoStack.push({ kind: 'hide', prevHidden: [...state.hiddenColumns] });
    state.hiddenColumns = [...state.hiddenColumns, colName];

    const newVis = getVisibleColumns();
    if (state.activeCol >= newVis.length) {
      state.activeCol = Math.max(0, newVis.length - 1);
    }
    if (state.profilerCol === colName) {
      state.profilerCol = newVis[state.activeCol] || newVis[0] || null;
    }

    persistViewState();
    emit('columns');
    return true;
  }

  function restoreAllColumns() {
    if (state.hiddenColumns.length === 0) return false;
    state.undoStack.push({ kind: 'hide', prevHidden: [...state.hiddenColumns] });
    state.hiddenColumns = [];
    persistViewState();
    emit('columns');
    return true;
  }

  function togglePinColumn(colName) {
    if (!state.columnStore.has(colName)) return;
    if (state.pinnedLeft.includes(colName)) {
      state.pinnedLeft = state.pinnedLeft.filter((c) => c !== colName);
    } else {
      state.pinnedLeft = [...state.pinnedLeft, colName];
    }
    persistViewState();
    emit('columns');
  }

  function setColumnWidth(colName, width) {
    state.columnWidths[colName] = Math.max(70, Math.min(640, Math.round(width)));
    persistViewState();
    emit('layout');
  }

  function setColumnType(colName, targetType, recordUndo = true) {
    const vec = state.columnStore.get(colName);
    if (!vec) return;
    if (recordUndo) {
      state.undoStack.push({ kind: 'cast', col: colName, prevType: vec.type });
    }
    if (targetType === 'AUTO') {
      delete state.manualTypes[colName];
      castColumn(vec, vec.inferredType);
    } else {
      state.manualTypes[colName] = targetType;
      castColumn(vec, targetType);
    }
    recomputeView();
  }

  function editCell(colName, sourceRowIdx, newVal, recordUndo = true) {
    const vec = state.columnStore.get(colName);
    if (!vec || sourceRowIdx < 0 || sourceRowIdx >= state.rowCount) return;
    const prevRaw = vec.rawValues[sourceRowIdx];
    if (String(prevRaw ?? '') === String(newVal ?? '')) return;

    if (recordUndo) {
      state.undoStack.push({ kind: 'edit', col: colName, rowIdx: sourceRowIdx, prevRaw });
    }
    updateCellValue(vec, sourceRowIdx, newVal);
    recomputeView();
  }

  function undo() {
    const action = state.undoStack.pop();
    if (!action) return false;

    if (action.kind === 'edit') {
      const vec = state.columnStore.get(action.col);
      if (vec) {
        updateCellValue(vec, action.rowIdx, action.prevRaw);
        recomputeView();
      }
      return true;
    }

    if (action.kind === 'cast') {
      setColumnType(action.col, action.prevType, false);
      return true;
    }

    if (action.kind === 'hide') {
      state.hiddenColumns = action.prevHidden;
      persistViewState();
      emit('columns');
      return true;
    }

    return false;
  }

  function setCursor(row, col) {
    const visCols = getVisibleColumns();
    const maxRow = Math.max(0, state.visibleIndices.length - 1);
    const maxCol = Math.max(0, visCols.length - 1);
    state.activeRow = Math.max(0, Math.min(maxRow, row));
    state.activeCol = Math.max(0, Math.min(maxCol, col));
    if (visCols[state.activeCol]) {
      state.profilerCol = visCols[state.activeCol];
    }
    emit('cursor');
  }

  function toggleRowSelection(sourceRowIdx) {
    if (state.selectedSourceRows.has(sourceRowIdx)) {
      state.selectedSourceRows.delete(sourceRowIdx);
    } else {
      state.selectedSourceRows.add(sourceRowIdx);
    }
    emit('selection');
  }

  function toggleSelectAllVisible(checked) {
    if (checked) {
      for (let i = 0; i < state.visibleIndices.length; i++) {
        state.selectedSourceRows.add(state.visibleIndices[i]);
      }
    } else {
      for (let i = 0; i < state.visibleIndices.length; i++) {
        state.selectedSourceRows.delete(state.visibleIndices[i]);
      }
    }
    emit('selection');
  }

  function getActiveColumnName() {
    const visCols = getVisibleColumns();
    return visCols[state.activeCol] || visCols[0] || null;
  }

  function getTotalInvalidCount() {
    let total = 0;
    for (const vec of state.columnStore.values()) {
      total += vec.invalidCount;
    }
    return total;
  }

  return {
    state,
    subscribe,
    emit,
    getVisibleColumns,
    getColumnWidth,
    persistViewState,
    recomputeView,
    loadDataset,
    setFilterQuery,
    appendFilterCondition,
    saveCurrentPreset,
    cycleSort,
    hideColumn,
    restoreAllColumns,
    togglePinColumn,
    setColumnWidth,
    setColumnType,
    editCell,
    undo,
    setCursor,
    toggleRowSelection,
    toggleSelectAllVisible,
    getActiveColumnName,
    getTotalInvalidCount,
  };
}
