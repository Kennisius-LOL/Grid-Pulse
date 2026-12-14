/**
 * Column Profiler Drawer UI.
 * Renders KPI stats, manual type cast control, SVG histogram, and Top-10 frequency bars
 * with click-to-filter integration.
 */

import { profileColumn } from '../engine/profiler.js';
import { COLUMN_TYPES } from '../engine/schema.js';

function formatIdent(colName) {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(colName) ? colName : `\`${colName.replace(/`/g, '\\`')}\``;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatStat(val, type, isDelta = false) {
  if (val === null || val === undefined || (typeof val === 'number' && !Number.isFinite(val))) {
    return 'N/A';
  }
  if (type === 'ISO_DATE') {
    if (isDelta) {
      const days = val / 86400000;
      return `${days.toFixed(1)}d`;
    }
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? 'N/A' : d.toISOString().slice(0, 10);
  }
  if (typeof val === 'number') {
    if (type === 'INT' && Number.isInteger(val)) {
      return val.toLocaleString('en-US');
    }
    return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return String(val);
}

function buildFilterExpr(colName, vec, item) {
  const ident = formatIdent(colName);
  if (item.isNull) {
    return `${ident} IS NULL`;
  }
  if ((vec.type === 'INT' || vec.type === 'FLOAT') && /^-?\d+(\.\d+)?$/.test(String(item.key).trim())) {
    return `${ident} == ${String(item.key).trim()}`;
  }
  if (vec.type === 'BOOLEAN' && (item.key === 'true' || item.key === 'false')) {
    return `${ident} == ${item.key}`;
  }
  const escaped = String(item.key).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `${ident} == "${escaped}"`;
}

export function createProfilerController(app, { drawerEl, colNameEl, contentEl, closeBtn, onFilterApplied }) {
  function render() {
    if (!app.state.profilerOpen || app.state.headers.length === 0) {
      drawerEl.classList.add('hidden');
      return;
    }
    drawerEl.classList.remove('hidden');

    const colName = app.state.profilerCol || app.getActiveColumnName();
    const vec = colName ? app.state.columnStore.get(colName) : null;
    if (!vec) {
      colNameEl.textContent = '—';
      contentEl.innerHTML = '<div class="panel-meta">No active column selected.</div>';
      return;
    }

    colNameEl.textContent = colName;
    const stats = profileColumn(vec, app.state.visibleIndices);

    const isManual = Boolean(app.state.manualTypes[colName]);
    const typeOptions = ['AUTO', ...COLUMN_TYPES]
      .map((t) => {
        const selected = t === 'AUTO' ? !isManual : (isManual && vec.type === t);
        const label = t === 'AUTO' ? `AUTO (${vec.inferredType})` : t;
        return `<option value="${t}" ${selected ? 'selected' : ''}>${label}</option>`;
      })
      .join('');

    const isNumericLike = vec.type === 'INT' || vec.type === 'FLOAT' || vec.type === 'ISO_DATE';

    let histHtml = '';
    if (isNumericLike && stats.histogram.length > 0) {
      const w = 320;
      const h = 104;
      const padBottom = 16;
      const plotH = h - padBottom;
      const count = stats.histogram.length;
      const barW = Math.max(4, (w - (count - 1) * 2) / count);

      const bars = stats.histogram
        .map((bin, idx) => {
          const barH = Math.max(2, (bin.pct / 100) * (plotH - 6));
          const x = idx * (barW + 2);
          const y = plotH - barH;
          const x0Str = formatStat(bin.x0, vec.type);
          const x1Str = formatStat(bin.x1, vec.type);
          return `<rect class="histo-bar" data-bin-idx="${idx}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}"><title>[${escapeHtml(x0Str)} .. ${escapeHtml(x1Str)}]: ${bin.count} rows</title></rect>`;
        })
        .join('');

      histHtml = `
        <svg class="histogram-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Distribution Histogram">
          <line x1="0" y1="${plotH}" x2="${w}" y2="${plotH}" stroke="#2A2826" stroke-width="1"/>
          ${bars}
          <text x="0" y="${h - 2}" fill="#847D75" font-size="9">${escapeHtml(formatStat(stats.min, vec.type))}</text>
          <text x="${w}" y="${h - 2}" fill="#847D75" font-size="9" text-anchor="end">${escapeHtml(formatStat(stats.max, vec.type))}</text>
        </svg>
      `;
    } else if (isNumericLike) {
      histHtml = `<div class="panel-meta">N/A — 100% NULL OR NO VALID NUMERIC VALUES</div>`;
    } else {
      histHtml = `<div class="panel-meta">CATEGORICAL / STRING DISTRIBUTION SHOWN BELOW</div>`;
    }

    const freqHtml = stats.topValues.length === 0
      ? '<div class="panel-meta">NO ROWS IN CURRENT VIEW</div>'
      : stats.topValues
          .map((item, idx) => {
            const pctStr = item.pct.toFixed(1);
            return `
              <button type="button" class="freq-row" data-freq-idx="${idx}" title="Click to append filter: ${escapeHtml(buildFilterExpr(colName, vec, item))}">
                <span class="freq-bar-bg" style="width:${pctStr}%"></span>
                <span class="freq-label">${item.isNull ? '<em>NULL</em>' : escapeHtml(item.display)}</span>
                <span class="freq-count">${item.count.toLocaleString('en-US')} (${pctStr}%)</span>
              </button>
            `;
          })
          .join('');

    contentEl.innerHTML = `
      <div class="profiler-section">
        <div class="profiler-section-title">
          <span>SCHEMA &amp; TYPE CAST</span>
          <span>${stats.invalidCount > 0 ? `<strong style="color:var(--danger)">${stats.invalidCount} ERRORS</strong>` : 'VALID'}</span>
        </div>
        <select id="profiler-type-select" class="select-brutal" style="width:100%">
          ${typeOptions}
        </select>
      </div>

      <div class="profiler-section">
        <div class="profiler-section-title"><span>SUMMARY TELEMETRY</span><span>N=${stats.totalCount.toLocaleString('en-US')}</span></div>
        <div class="stat-grid">
          <div class="stat-cell"><div class="stat-label">COUNT</div><div class="stat-value">${stats.nonNullCount.toLocaleString('en-US')}</div></div>
          <div class="stat-cell"><div class="stat-label">DISTINCT</div><div class="stat-value">${stats.distinctCount.toLocaleString('en-US')}</div></div>
          <div class="stat-cell"><div class="stat-label">NULLS</div><div class="stat-value ${stats.nullCount > 0 ? 'is-warn' : ''}">${stats.nullCount.toLocaleString('en-US')} (${stats.nullPct.toFixed(1)}%)</div></div>
          <div class="stat-cell"><div class="stat-label">CAST ERR</div><div class="stat-value ${stats.invalidCount > 0 ? 'is-warn' : ''}">${stats.invalidCount.toLocaleString('en-US')}</div></div>
          <div class="stat-cell"><div class="stat-label">MIN</div><div class="stat-value">${escapeHtml(formatStat(stats.min, vec.type))}</div></div>
          <div class="stat-cell"><div class="stat-label">MAX</div><div class="stat-value">${escapeHtml(formatStat(stats.max, vec.type))}</div></div>
          <div class="stat-cell"><div class="stat-label">MEAN</div><div class="stat-value">${escapeHtml(formatStat(stats.mean, vec.type))}</div></div>
          <div class="stat-cell"><div class="stat-label">MEDIAN</div><div class="stat-value">${escapeHtml(formatStat(stats.median, vec.type))}</div></div>
          <div class="stat-cell"><div class="stat-label">Q1 / Q3</div><div class="stat-value">${escapeHtml(formatStat(stats.q1, vec.type))} / ${escapeHtml(formatStat(stats.q3, vec.type))}</div></div>
          <div class="stat-cell"><div class="stat-label">STDDEV</div><div class="stat-value">${escapeHtml(formatStat(stats.stdDev, vec.type, true))}</div></div>
        </div>
      </div>

      <div class="profiler-section">
        <div class="profiler-section-title"><span>DISTRIBUTION HISTOGRAM</span><span>${isNumericLike ? 'CLICK BAR TO FILTER' : vec.type}</span></div>
        ${histHtml}
      </div>

      <div class="profiler-section">
        <div class="profiler-section-title"><span>TOP 10 FREQUENCIES</span><span>CLICK TO FILTER</span></div>
        <div class="freq-list">${freqHtml}</div>
      </div>
    `;

    const typeSel = contentEl.querySelector('#profiler-type-select');
    typeSel?.addEventListener('change', (e) => {
      app.setColumnType(colName, e.target.value);
    });

    contentEl.querySelectorAll('.freq-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.freqIdx, 10);
        const item = stats.topValues[idx];
        if (!item) return;
        const expr = buildFilterExpr(colName, vec, item);
        app.appendFilterCondition(expr);
        onFilterApplied?.();
      });
    });

    contentEl.querySelectorAll('.histo-bar').forEach((bar) => {
      bar.addEventListener('click', () => {
        const idx = parseInt(bar.dataset.binIdx, 10);
        const bin = stats.histogram[idx];
        if (!bin) return;
        const ident = formatIdent(colName);
        let expr;
        if (vec.type === 'ISO_DATE') {
          const d0 = formatStat(bin.x0, 'ISO_DATE');
          const d1 = formatStat(bin.x1, 'ISO_DATE');
          expr = `${ident} >= "${d0}" && ${ident} <= "${d1}"`;
        } else {
          const v0 = Number(bin.x0.toFixed(4));
          const v1 = Number(bin.x1.toFixed(4));
          expr = `${ident} >= ${v0} && ${ident} <= ${v1}`;
        }
        app.appendFilterCondition(expr);
        onFilterApplied?.();
      });
    });
  }

  closeBtn.addEventListener('click', () => {
    app.state.profilerOpen = false;
    app.emit('profiler');
  });

  return { render };
}
