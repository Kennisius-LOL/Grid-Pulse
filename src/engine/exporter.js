/**
 * Zero-dependency dataset exporter (.csv, .json, .xlsx) using Blob & URL.createObjectURL.
 */

import { buildXlsx } from './xlsx.js';
import { isNullishValue } from './schema.js';

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsv(headers, rows) {
  const lines = new Array(rows.length + 1);
  lines[0] = headers.map(escapeCsvCell).join(',');
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const cells = new Array(headers.length);
    for (let c = 0; c < headers.length; c++) {
      cells[c] = escapeCsvCell(row[c]);
    }
    lines[r + 1] = cells.join(',');
  }
  return lines.join('\r\n');
}

export function buildJson(headers, rows) {
  const records = new Array(rows.length);
  for (let r = 0; r < rows.length; r++) {
    const obj = {};
    const row = rows[r];
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c] === undefined ? null : row[c];
    }
    records[r] = obj;
  }
  return JSON.stringify(records, null, 2);
}

/**
 * Materialize typed export values for selected headers & row indices.
 */
export function materializeRows(columnStore, headers, rowIndices) {
  const vectors = headers.map((h) => columnStore.get(h));
  const rows = new Array(rowIndices.length);

  for (let idx = 0; idx < rowIndices.length; idx++) {
    const r = rowIndices[idx];
    const row = new Array(vectors.length);
    for (let c = 0; c < vectors.length; c++) {
      const vec = vectors[c];
      if (!vec) {
        row[c] = null;
        continue;
      }
      const raw = vec.rawValues[r];
      if (isNullishValue(raw)) {
        row[c] = null;
      } else if ((vec.type === 'INT' || vec.type === 'FLOAT') && vec.invalidMask[r] === 0 && !Number.isNaN(vec.numValues[r])) {
        row[c] = vec.numValues[r];
      } else if (vec.type === 'BOOLEAN' && vec.invalidMask[r] === 0 && !Number.isNaN(vec.numValues[r])) {
        row[c] = vec.numValues[r] === 1;
      } else {
        row[c] = vec.strValues[r] !== null ? vec.strValues[r] : String(raw);
      }
    }
    rows[idx] = row;
  }

  return rows;
}

export function exportDataset({ columnStore, headers, rowIndices, format, baseName = 'gridpulse_export', sheetName = 'Data' }) {
  const cleanBase = baseName.replace(/\.[^.]+$/, '') || 'gridpulse_export';
  const rows = materializeRows(columnStore, headers, rowIndices);

  if (format === 'xlsx') {
    const bytes = buildXlsx(headers, rows, sheetName);
    return {
      data: bytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `${cleanBase}.xlsx`,
    };
  }

  if (format === 'json') {
    const jsonStr = buildJson(headers, rows);
    return {
      data: jsonStr,
      mimeType: 'application/json;charset=utf-8',
      fileName: `${cleanBase}.json`,
    };
  }

  const csvStr = buildCsv(headers, rows);
  return {
    data: csvStr,
    mimeType: 'text/csv;charset=utf-8',
    fileName: `${cleanBase}.csv`,
  };
}

function toBase64(data) {
  const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function triggerDownload(data, mimeType, fileName) {
  if (typeof window !== 'undefined' && window.GridPulseAndroid?.saveFile) {
    window.GridPulseAndroid.saveFile(fileName, mimeType, toBase64(data));
    return;
  }

  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
