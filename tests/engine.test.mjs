import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDelimited, parseJsonDataset, parseDatasetInput, detectFormat } from '../src/engine/parsers.js';
import { buildColumnStore, castColumn, updateCellValue } from '../src/engine/schema.js';
import { filterRows } from '../src/engine/filter.js';
import { sortRowIndices } from '../src/engine/sort.js';
import { profileColumn } from '../src/engine/profiler.js';
import { computePivot } from '../src/engine/pivot.js';
import { exportDataset, buildCsv, buildJson } from '../src/engine/exporter.js';
import { buildXlsx, parseXlsx } from '../src/engine/xlsx.js';
import {
  sha256Hex,
  loadWorkspace,
  saveWorkspace,
  upsertRecentFile,
  saveDatasetSnapshot,
  loadDatasetSnapshot,
  MAX_SNAPSHOT_BYTES,
} from '../src/engine/storage.js';
import { generateBenchmarkDataset } from '../src/engine/sampleData.js';

function createMockStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

test('CSV parser handles UTF-8 BOM, multiline quotes, escaped quotes, and ragged rows', () => {
  const csv = '\uFEFFid,name,notes,amount\r\n1,"Alice ""A""","Line 1\nLine 2",100\r\n2,Bob\r\n3,Charlie,OK,300,EXTRA\r\n';
  const parsed = parseDelimited(csv, ',');
  assert.deepEqual(parsed.headers, ['id', 'name', 'notes', 'amount', 'col_5']);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0][1], 'Alice "A"');
  assert.equal(parsed.rows[0][2], 'Line 1\nLine 2');
  assert.equal(parsed.rows[1][2], null);
  assert.equal(parsed.rows[1][3], null);
  assert.equal(parsed.rows[1][4], null);
  assert.equal(parsed.rows[2][4], 'EXTRA');
});

test('TSV and JSON / NDJSON parsing and format detection', async () => {
  const tsv = 'col_a\tcol_b\n10\ttrue\n20\tfalse\n';
  assert.equal(detectFormat(tsv), 'tsv');
  const tsvParsed = await parseDatasetInput(tsv, 'sample.tsv');
  assert.deepEqual(tsvParsed.headers, ['col_a', 'col_b']);
  assert.equal(tsvParsed.rows.length, 2);

  const ndjson = '{"id":1,"status":"PAID"}\n{"id":2,"status":"VOID","extra":true}\n';
  const jsonParsed = parseJsonDataset(ndjson);
  assert.deepEqual(jsonParsed.headers, ['id', 'status', 'extra']);
  assert.equal(jsonParsed.rows[0][2], null);
  assert.equal(jsonParsed.rows[1][2], true);
});

test('Schema inference & manual cast validation errors + cell edit', () => {
  const headers = ['id', 'price', 'active', 'dt', 'mixed'];
  const rows = [
    ['1', '12.50', 'true', '2026-12-01', '100'],
    ['2', '99.95', 'false', '2026-12-02', 'oops'],
    ['3', null, 'true', '2026-12-03', '300'],
  ];
  const store = buildColumnStore(headers, rows);
  assert.equal(store.get('id').type, 'INT');
  assert.equal(store.get('price').type, 'FLOAT');
  assert.equal(store.get('price').nullable, true);
  assert.equal(store.get('active').type, 'BOOLEAN');
  assert.equal(store.get('dt').type, 'ISO_DATE');
  assert.equal(store.get('mixed').type, 'STRING');

  castColumn(store.get('mixed'), 'INT');
  assert.equal(store.get('mixed').type, 'INT');
  assert.equal(store.get('mixed').invalidCount, 1);
  assert.deepEqual(Array.from(store.get('mixed').invalidMask), [0, 1, 0]);

  updateCellValue(store.get('mixed'), 1, '200');
  assert.equal(store.get('mixed').invalidCount, 0);
  assert.equal(store.get('mixed').numValues[1], 200);
});

test('AST Filter Engine handles all operators, regex, backticks, IS NULL, and syntax errors without eval', () => {
  const headers = ['invoice_id', 'client name', 'amount', 'status', 'tax_exempt'];
  const rows = [
    ['INV-2026-001', 'Kuroda Corp', '65000', 'PAID', 'false'],
    ['INV-2026-002', 'Vanguard AG', '12000', 'VOID', 'true'],
    ['INV-2025-003', 'Sato Robotics', null, 'PENDING', 'false'],
    ['INV-2026-004', 'Helios Grid', '180000', 'PAID', 'false'],
  ];
  const store = buildColumnStore(headers, rows);

  let res = filterRows('amount > 50000 && status != "VOID"', store, rows.length);
  assert.equal(res.error, null);
  assert.deepEqual(Array.from(res.indices), [0, 3]);

  res = filterRows('`client name` CONTAINS "sato" OR amount IS NULL', store, rows.length);
  assert.equal(res.error, null);
  assert.deepEqual(Array.from(res.indices), [2]);

  res = filterRows('invoice_id REGEX /^INV-2026/ AND tax_exempt == false', store, rows.length);
  assert.equal(res.error, null);
  assert.deepEqual(Array.from(res.indices), [0, 3]);

  res = filterRows('/Helios/i', store, rows.length);
  assert.equal(res.error, null);
  assert.deepEqual(Array.from(res.indices), [3]);

  res = filterRows('amount >', store, rows.length);
  assert.ok(res.error && res.error.length > 0);
});

test('Multi-column stable sorting keeps nulls last without mutating source', () => {
  const headers = ['group', 'score'];
  const rows = [
    ['B', '10'],
    ['A', null],
    ['A', '30'],
    ['A', '20'],
    ['B', '50'],
  ];
  const store = buildColumnStore(headers, rows);
  const base = new Int32Array([0, 1, 2, 3, 4]);
  const sorted = sortRowIndices(base, [
    { col: 'group', dir: 'ASC' },
    { col: 'score', dir: 'DESC' },
  ], store);
  assert.deepEqual(Array.from(sorted.indices), [2, 3, 1, 4, 0]);
  assert.deepEqual(Array.from(base), [0, 1, 2, 3, 4]);
});

test('Profiler handles numeric quartiles, histogram, and 100% null columns safely', () => {
  const headers = ['vals', 'empty_num', 'constant'];
  const rows = [
    ['10', null, '42'],
    ['20', null, '42'],
    ['30', null, '42'],
    ['40', null, '42'],
    [null, null, '42'],
  ];
  const store = buildColumnStore(headers, rows);
  castColumn(store.get('empty_num'), 'FLOAT');
  const indices = new Int32Array([0, 1, 2, 3, 4]);

  const pVals = profileColumn(store.get('vals'), indices);
  assert.equal(pVals.totalCount, 5);
  assert.equal(pVals.nullCount, 1);
  assert.equal(pVals.mean, 25);
  assert.equal(pVals.median, 25);
  assert.equal(pVals.min, 10);
  assert.equal(pVals.max, 40);
  assert.ok(pVals.histogram.length >= 4);

  const pEmpty = profileColumn(store.get('empty_num'), indices);
  assert.equal(pEmpty.nullPct, 100);
  assert.equal(pEmpty.mean, null);
  assert.equal(pEmpty.median, null);
  assert.equal(pEmpty.stdDev, null);
  assert.equal(pEmpty.histogram.length, 0);

  const pConst = profileColumn(store.get('constant'), indices);
  assert.equal(pConst.stdDev, 0);
  assert.equal(pConst.histogram.length, 1);
  assert.equal(pConst.histogram[0].count, 5);
});

test('Pivot / Group-By aggregates 1 and 2 categorical columns', () => {
  const headers = ['region', 'status', 'total'];
  const rows = [
    ['APAC', 'PAID', '100'],
    ['APAC', 'PAID', '200'],
    ['APAC', 'VOID', '50'],
    ['EMEA', 'PAID', '300'],
  ];
  const store = buildColumnStore(headers, rows);
  const indices = new Int32Array([0, 1, 2, 3]);

  const pivot1 = computePivot(store, indices, { groupCols: ['region'], valueCol: 'total' });
  assert.equal(pivot1.rows.length, 2);
  const apac = pivot1.rows.find((r) => r.keys[0] === 'APAC');
  assert.equal(apac.count, 3);
  assert.equal(apac.sum, 350);
  assert.equal(pivot1.grandTotal.sum, 650);

  const pivot2 = computePivot(store, indices, { groupCols: ['region', 'status'], valueCol: 'total' });
  assert.equal(pivot2.rows.length, 3);
  const apacPaid = pivot2.rows.find((r) => r.keys[0] === 'APAC' && r.keys[1] === 'PAID');
  assert.equal(apacPaid.avg, 150);
});

test('XLSX OOXML export and roundtrip import (including special XML chars and UTF-8)', async () => {
  const headers = ['id', 'label & notes', 'amount', 'active'];
  const rows = [
    [1, 'Alpha <Beta> & "Gamma"', 1234.56, true],
    [2, '日本語テスト', 0, false],
    [3, null, 99, true],
  ];
  const xlsxBytes = buildXlsx(headers, rows, 'Ledger_Q4');
  const parsed = await parseXlsx(xlsxBytes);
  assert.equal(parsed.sheetName, 'Ledger_Q4');
  assert.deepEqual(parsed.headers, headers);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0][1], 'Alpha <Beta> & "Gamma"');
  assert.equal(parsed.rows[0][2], 1234.56);
  assert.equal(parsed.rows[0][3], true);
  assert.equal(parsed.rows[1][1], '日本語テスト');
  assert.equal(parsed.rows[2][1], null);

  // Also test exporter wrapper
  const store = buildColumnStore(headers, rows);
  const exported = exportDataset({
    columnStore: store,
    headers,
    rowIndices: new Int32Array([0, 1]),
    format: 'xlsx',
    baseName: 'test_out',
  });
  assert.equal(exported.fileName, 'test_out.xlsx');
  assert.ok(exported.data instanceof Uint8Array);
  assert.ok(buildCsv(headers, rows).includes('"Alpha <Beta> & ""Gamma"""'));
  assert.ok(JSON.parse(buildJson(headers, rows)).length === 3);
});

test('Storage SHA-256 and <500 KB snapshot quota protection', async () => {
  const hash = await sha256Hex('test');
  assert.equal(hash, '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08');

  const mockStorage = createMockStorage();
  const ws = loadWorkspace(mockStorage);
  upsertRecentFile(ws, { hash, fileName: 'small.csv', rowCount: 10, colCount: 2 });
  assert.equal(saveWorkspace(ws, mockStorage), true);
  assert.equal(loadWorkspace(mockStorage).activeFileHash, hash);

  assert.equal(saveDatasetSnapshot(hash, 'small.csv', 'a,b\n1,2\n', mockStorage), true);
  assert.equal(loadDatasetSnapshot(hash, mockStorage).fileName, 'small.csv');

  // Large payload >= 500 KB must be rejected
  const huge = 'x'.repeat(MAX_SNAPSHOT_BYTES + 100);
  assert.equal(saveDatasetSnapshot('hugehash', 'huge.csv', huge, mockStorage), false);
  assert.equal(loadDatasetSnapshot('hugehash', mockStorage), null);
});

test('250,000-row benchmark: schema + filter + sort performance', () => {
  const data = generateBenchmarkDataset(250000);
  const t0 = performance.now();
  const store = buildColumnStore(data.headers, data.rows);
  const buildMs = performance.now() - t0;

  const filt = filterRows('status == "PAID" && total >= 150000', store, data.rowCount);
  assert.equal(filt.error, null);
  assert.ok(filt.indices.length > 0);

  const sorted = sortRowIndices(filt.indices, [{ col: 'total', dir: 'DESC' }], store);
  assert.equal(sorted.indices.length, filt.indices.length);

  console.log(`250k benchmark -> store: ${buildMs.toFixed(1)}ms, filter: ${filt.elapsedMs.toFixed(1)}ms (${filt.indices.length} matches), sort: ${sorted.elapsedMs.toFixed(1)}ms`);
  assert.ok(filt.elapsedMs < 250, `Filter took too long: ${filt.elapsedMs}ms`);
});
