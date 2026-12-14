/**
 * Quick Group-By / Pivot Panel UI.
 */

import { computePivot } from '../engine/pivot.js';
import { buildCsv, triggerDownload } from '../engine/exporter.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatNum(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function formatIdent(colName) {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(colName) ? colName : `\`${colName.replace(/`/g, '\\`')}\``;
}

export function createPivotController(app, {
  panelEl,
  group1Sel,
  group2Sel,
  valueSel,
  metaEl,
  tableWrapEl,
  exportBtn,
  closeBtn,
  onFilterApplied,
}) {
  let lastResult = null;

  function syncSelectOptions() {
    const headers = app.state.headers;
    const cfg = app.state.pivotConfig;

    group1Sel.innerHTML = headers
      .map((h) => `<option value="${escapeHtml(h)}" ${cfg.groupCols[0] === h ? 'selected' : ''}>${escapeHtml(h)}</option>`)
      .join('');

    group2Sel.innerHTML =
      `<option value="">— NONE —</option>` +
      headers
        .map((h) => `<option value="${escapeHtml(h)}" ${cfg.groupCols[1] === h ? 'selected' : ''}>${escapeHtml(h)}</option>`)
        .join('');

    const numCols = headers.filter((h) => {
      const t = app.state.columnStore.get(h)?.type;
      return t === 'INT' || t === 'FLOAT' || t === 'BOOLEAN';
    });

    valueSel.innerHTML =
      `<option value="">— COUNT ONLY —</option>` +
      numCols
        .map((h) => `<option value="${escapeHtml(h)}" ${cfg.valueCol === h ? 'selected' : ''}>${escapeHtml(h)}</option>`)
        .join('');
  }

  function render() {
    if (!app.state.pivotOpen || app.state.headers.length === 0) {
      panelEl.classList.add('hidden');
      return;
    }
    panelEl.classList.remove('hidden');
    syncSelectOptions();

    const cfg = app.state.pivotConfig;
    if (!cfg.groupCols[0] && app.state.headers.length > 0) {
      cfg.groupCols = [app.state.headers[0]];
    }

    const result = computePivot(app.state.columnStore, app.state.visibleIndices, cfg);
    lastResult = result;
    metaEl.textContent = `${result.rows.length.toLocaleString('en-US')} GROUPS // ${result.elapsedMs.toFixed(1)}ms`;

    const hasMeasure = Boolean(result.valueCol);
    const gHeaders = result.groupCols.map((g, idx) =>
      `<th data-sort-key="key${idx}">${escapeHtml(g)}</th>`
    ).join('');

    const measureHeaders = hasMeasure
      ? `<th class="is-num" data-sort-key="sum">SUM(${escapeHtml(result.valueCol)})</th>
         <th class="is-num" data-sort-key="avg">AVG</th>
         <th class="is-num" data-sort-key="min">MIN</th>
         <th class="is-num" data-sort-key="max">MAX</th>`
      : '';

    const displayLimit = 500;
    const rowsSlice = result.rows.slice(0, displayLimit);

    const bodyRows = rowsSlice.map((r, rIdx) => {
      const kCells = r.keys
        .map((k) => `<td>${k === null ? '<em style="color:var(--text-dim)">NULL</em>' : escapeHtml(k)}</td>`)
        .join('');
      const mCells = hasMeasure
        ? `<td class="is-num">${formatNum(r.sum)}</td>
           <td class="is-num">${formatNum(r.avg)}</td>
           <td class="is-num">${formatNum(r.min)}</td>
           <td class="is-num">${formatNum(r.max)}</td>`
        : '';
      return `<tr data-pivot-row="${rIdx}" title="Click to filter grid by this group">${kCells}<td class="is-num">${r.count.toLocaleString('en-US')}</td>${mCells}</tr>`;
    }).join('');

    const gtKeyCells = result.groupCols
      .map((_, i) => `<td>${i === 0 ? 'TOTAL' : ''}</td>`)
      .join('');
    const gtMeasureCells = hasMeasure
      ? `<td class="is-num">${formatNum(result.grandTotal.sum)}</td>
         <td class="is-num">${formatNum(result.grandTotal.avg)}</td>
         <td class="is-num">${formatNum(result.grandTotal.min)}</td>
         <td class="is-num">${formatNum(result.grandTotal.max)}</td>`
      : '';

    tableWrapEl.innerHTML = `
      <table class="pivot-table">
        <thead>
          <tr>
            ${gHeaders}
            <th class="is-num" data-sort-key="count">COUNT</th>
            ${measureHeaders}
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
        <tfoot>
          <tr>
            ${gtKeyCells}
            <td class="is-num">${result.grandTotal.count.toLocaleString('en-US')}</td>
            ${gtMeasureCells}
          </tr>
        </tfoot>
      </table>
    `;

    tableWrapEl.querySelectorAll('th[data-sort-key]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sortKey;
        if (cfg.sortBy === key) {
          cfg.sortDir = cfg.sortDir === 'DESC' ? 'ASC' : 'DESC';
        } else {
          cfg.sortBy = key;
          cfg.sortDir = key.startsWith('key') ? 'ASC' : 'DESC';
        }
        render();
      });
    });

    tableWrapEl.querySelectorAll('tbody tr[data-pivot-row]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const idx = parseInt(tr.dataset.pivotRow, 10);
        const row = rowsSlice[idx];
        if (!row) return;
        const clauses = result.groupCols.map((col, i) => {
          const val = row.keys[i];
          const ident = formatIdent(col);
          if (val === null) return `${ident} IS NULL`;
          const vec = app.state.columnStore.get(col);
          if (vec && (vec.type === 'INT' || vec.type === 'FLOAT')) {
            return `${ident} == ${val}`;
          }
          return `${ident} == "${String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
        });
        app.appendFilterCondition(clauses.join(' && '));
        onFilterApplied?.();
      });
    });
  }

  group1Sel.addEventListener('change', () => {
    const g1 = group1Sel.value;
    const g2 = group2Sel.value && group2Sel.value !== g1 ? group2Sel.value : '';
    app.state.pivotConfig.groupCols = g2 ? [g1, g2] : [g1];
    render();
  });

  group2Sel.addEventListener('change', () => {
    const g1 = group1Sel.value;
    const g2 = group2Sel.value && group2Sel.value !== g1 ? group2Sel.value : '';
    app.state.pivotConfig.groupCols = g2 ? [g1, g2] : [g1];
    render();
  });

  valueSel.addEventListener('change', () => {
    app.state.pivotConfig.valueCol = valueSel.value;
    app.state.pivotConfig.sortBy = valueSel.value ? 'sum' : 'count';
    render();
  });

  exportBtn.addEventListener('click', () => {
    if (!lastResult || lastResult.groupCols.length === 0) return;
    const headers = [...lastResult.groupCols, 'COUNT'];
    if (lastResult.valueCol) {
      headers.push(
        `SUM(${lastResult.valueCol})`,
        `AVG(${lastResult.valueCol})`,
        `MIN(${lastResult.valueCol})`,
        `MAX(${lastResult.valueCol})`
      );
    }
    const rows = lastResult.rows.map((r) => {
      const base = [...r.keys, r.count];
      if (lastResult.valueCol) base.push(r.sum, r.avg, r.min, r.max);
      return base;
    });
    const csv = buildCsv(headers, rows);
    const baseName = (app.state.fileName || 'pivot').replace(/\.[^.]+$/, '');
    triggerDownload(csv, 'text/csv;charset=utf-8', `${baseName}_pivot.csv`);
  });

  closeBtn.addEventListener('click', () => {
    app.state.pivotOpen = false;
    app.emit('pivot');
  });

  return { render };
}
