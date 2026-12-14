/**
 * Zero-dependency dataset parsers for CSV, TSV, JSON / NDJSON, and XLSX.
 * Handles UTF-8 BOM, RFC 4180 multiline quoted fields, ragged rows, and mixed encodings.
 */

import { parseXlsx } from './xlsx.js';

const textDecoder = new TextDecoder('utf-8');

export function stripBom(text) {
  if (!text) return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function deduplicateHeaders(rawHeaders) {
  const headers = [];
  const seen = new Set();
  for (let i = 0; i < rawHeaders.length; i++) {
    const raw = rawHeaders[i] !== null && rawHeaders[i] !== undefined ? String(rawHeaders[i]).trim() : '';
    const base = raw || `col_${i + 1}`;
    let candidate = base;
    let n = 2;
    while (seen.has(candidate)) {
      candidate = `${base}_${n++}`;
    }
    seen.add(candidate);
    headers.push(candidate);
  }
  return headers;
}

/**
 * Auto-detect file format from filename extension and content sniffing.
 */
export function detectFormat(textOrBytes, fileName = '') {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.tsv') || lower.endsWith('.tab')) return 'tsv';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.json') || lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) return 'json';

  if (textOrBytes instanceof Uint8Array || textOrBytes instanceof ArrayBuffer) {
    const bytes = textOrBytes instanceof Uint8Array ? textOrBytes : new Uint8Array(textOrBytes);
    // ZIP/XLSX magic signature PK\x03\x04
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return 'xlsx';
    }
    const sample = stripBom(textDecoder.decode(bytes.subarray(0, 4096)));
    return sniffTextFormat(sample);
  }

  return sniffTextFormat(stripBom(String(textOrBytes || '').slice(0, 4096)));
}

function sniffTextFormat(sample) {
  const trimmed = sample.trimStart();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return 'json';
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0] || '';
  let tabs = 0;
  let commas = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === '\t') tabs++;
      else if (ch === ',') commas++;
    }
  }
  if (tabs > commas && tabs > 0) return 'tsv';
  return 'csv';
}

/**
 * Linear single-pass RFC 4180 CSV/TSV parser.
 * Supports multiline quoted cells, "" escapes, and ragged rows (padded with null).
 */
export function parseDelimited(rawText, delimiter = ',') {
  const text = stripBom(rawText);
  if (!text || text.trim() === '') {
    return { headers: [], rows: [] };
  }

  const parsedRows = [];
  let currentRow = [];
  let fieldStart = 0;
  let inQuotes = false;
  let hadQuotes = false;
  let hasEscapedQuote = false;
  let currentField = '';
  const len = text.length;

  const pushField = (endIdx) => {
    let val;
    if (hadQuotes) {
      val = hasEscapedQuote ? currentField : text.slice(fieldStart, endIdx);
      if (val === '') val = '';
    } else {
      val = text.slice(fieldStart, endIdx);
      if (val === '') val = null;
    }
    currentRow.push(val);
    currentField = '';
    hadQuotes = false;
    hasEscapedQuote = false;
  };

  let i = 0;
  while (i < len) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          if (!hasEscapedQuote) {
            currentField = text.slice(fieldStart, i);
            hasEscapedQuote = true;
          }
          currentField += '"';
          i += 2;
          continue;
        } else {
          if (!hasEscapedQuote) {
            currentField = text.slice(fieldStart, i);
          }
          hasEscapedQuote = true; // signal currentField holds exact unescaped content
          inQuotes = false;
          i++;
          continue;
        }
      } else {
        if (hasEscapedQuote) currentField += ch;
        i++;
        continue;
      }
    }

    // Outside quotes
    if (ch === '"' && currentRow.length >= 0 && !hadQuotes && i === fieldStart) {
      inQuotes = true;
      hadQuotes = true;
      fieldStart = i + 1;
      i++;
      continue;
    }

    if (ch === delimiter) {
      pushField(i);
      fieldStart = i + 1;
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      pushField(i);
      if (ch === '\r' && i + 1 < len && text[i + 1] === '\n') {
        i += 2;
      } else {
        i++;
      }
      parsedRows.push(currentRow);
      currentRow = [];
      fieldStart = i;
      continue;
    }

    if (hasEscapedQuote) {
      // Unexpected trailing chars after closing quote: append verbatim
      currentField += ch;
    }
    i++;
  }

  // Flush final field/row unless we ended cleanly right after a trailing newline
  if (fieldStart < len || currentRow.length > 0 || hadQuotes) {
    pushField(len);
    parsedRows.push(currentRow);
  }

  // Drop trailing single empty line if present
  while (
    parsedRows.length > 0 &&
    parsedRows[parsedRows.length - 1].length === 1 &&
    parsedRows[parsedRows.length - 1][0] === null
  ) {
    parsedRows.pop();
  }

  if (parsedRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const rawHeaders = parsedRows[0];
  let maxCols = rawHeaders.length;
  for (let r = 1; r < parsedRows.length; r++) {
    if (parsedRows[r].length > maxCols) maxCols = parsedRows[r].length;
  }
  while (rawHeaders.length < maxCols) {
    rawHeaders.push(`col_${rawHeaders.length + 1}`);
  }

  const headers = deduplicateHeaders(rawHeaders);
  const rows = new Array(parsedRows.length - 1);
  for (let r = 1; r < parsedRows.length; r++) {
    const row = parsedRows[r];
    while (row.length < maxCols) row.push(null);
    rows[r - 1] = row;
  }

  return { headers, rows };
}

function normalizeJsonCell(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'object') return JSON.stringify(val);
  return val;
}

/**
 * Parse JSON (array of objects, array of arrays, { data/rows: [...] }, or NDJSON).
 */
export function parseJsonDataset(rawText) {
  const text = stripBom(rawText).trim();
  if (!text) return { headers: [], rows: [] };

  let records;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      records = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const arrayProp = ['data', 'rows', 'records', 'items', 'results'].find((k) => Array.isArray(parsed[k]));
      records = arrayProp ? parsed[arrayProp] : [parsed];
    } else {
      throw new Error('JSON root must be an array of records or an object');
    }
  } catch (primaryErr) {
    // Fallback: try NDJSON / JSONL
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    if (lines.length === 0) throw primaryErr;
    records = [];
    for (let i = 0; i < lines.length; i++) {
      try {
        records.push(JSON.parse(lines[i]));
      } catch {
        throw new Error(`Invalid JSON / NDJSON near line ${i + 1}: ${primaryErr.message}`);
      }
    }
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  // Array of arrays
  if (Array.isArray(records[0])) {
    const rawHeaders = records[0].map((v, i) => (v !== null && v !== undefined && String(v).trim() !== '' ? String(v) : `col_${i + 1}`));
    let maxCols = rawHeaders.length;
    for (let r = 1; r < records.length; r++) {
      if (Array.isArray(records[r]) && records[r].length > maxCols) maxCols = records[r].length;
    }
    while (rawHeaders.length < maxCols) rawHeaders.push(`col_${rawHeaders.length + 1}`);
    const headers = deduplicateHeaders(rawHeaders);
    const rows = [];
    for (let r = 1; r < records.length; r++) {
      const rec = Array.isArray(records[r]) ? records[r] : [records[r]];
      const row = new Array(maxCols);
      for (let c = 0; c < maxCols; c++) {
        row[c] = c < rec.length ? normalizeJsonCell(rec[c]) : null;
      }
      rows.push(row);
    }
    return { headers, rows };
  }

  // Array of objects: preserve key discovery order across all rows
  const keyIndex = new Map();
  const rawKeys = [];
  for (let r = 0; r < records.length; r++) {
    const rec = records[r];
    if (rec && typeof rec === 'object' && !Array.isArray(rec)) {
      const keys = Object.keys(rec);
      for (let k = 0; k < keys.length; k++) {
        if (!keyIndex.has(keys[k])) {
          keyIndex.set(keys[k], rawKeys.length);
          rawKeys.push(keys[k]);
        }
      }
    }
  }

  const headers = deduplicateHeaders(rawKeys);
  const colCount = headers.length;
  const rows = new Array(records.length);

  for (let r = 0; r < records.length; r++) {
    const rec = records[r];
    const row = new Array(colCount).fill(null);
    if (rec && typeof rec === 'object' && !Array.isArray(rec)) {
      for (let c = 0; c < rawKeys.length; c++) {
        const key = rawKeys[c];
        if (Object.prototype.hasOwnProperty.call(rec, key)) {
          row[c] = normalizeJsonCell(rec[key]);
        }
      }
    }
    rows[r] = row;
  }

  return { headers, rows };
}

/**
 * Unified async entry point for parsing File/ArrayBuffer/Uint8Array/string datasets.
 */
export async function parseDatasetInput(input, fileName = 'pasted_data.csv') {
  const format = detectFormat(input, fileName);

  if (format === 'xlsx') {
    const buffer = input instanceof ArrayBuffer || input instanceof Uint8Array
      ? input
      : new TextEncoder().encode(String(input));
    const { headers, rows, sheetName } = await parseXlsx(buffer);
    return {
      headers,
      rows,
      format: 'xlsx',
      sheetName,
      rowCount: rows.length,
      colCount: headers.length,
    };
  }

  const text = input instanceof ArrayBuffer || input instanceof Uint8Array
    ? textDecoder.decode(input)
    : String(input || '');

  let parsed;
  if (format === 'json') {
    parsed = parseJsonDataset(text);
  } else if (format === 'tsv') {
    parsed = parseDelimited(text, '\t');
  } else {
    parsed = parseDelimited(text, ',');
  }

  return {
    headers: parsed.headers,
    rows: parsed.rows,
    format,
    rowCount: parsed.rows.length,
    colCount: parsed.headers.length,
  };
}
