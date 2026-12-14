/**
 * Typed Column Store (Map<string, ColumnVector>) & Schema Inference Engine.
 * Samples up to 1,000 rows to infer INT, FLOAT, BOOLEAN, ISO_DATE, or STRING (+ nullable),
 * and supports manual per-column casting with live validation error tracking.
 */

export const COLUMN_TYPES = ['INT', 'FLOAT', 'BOOLEAN', 'ISO_DATE', 'STRING'];

export const isNumericType = (type) => type === 'INT' || type === 'FLOAT';
export const isContinuousType = (type) => type === 'INT' || type === 'FLOAT' || type === 'ISO_DATE';
export const isOrderableNumericType = (type) =>
  type === 'INT' || type === 'FLOAT' || type === 'ISO_DATE' || type === 'BOOLEAN';
export const isAggregatableType = (type) => type === 'INT' || type === 'FLOAT' || type === 'BOOLEAN';

const INT_RE = /^[+-]?\d+$/;
const FLOAT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function isNullishValue(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' || t.toUpperCase() === 'NULL';
  }
  return false;
}

export function normalizeCellValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (trimmed === '') return null;
    return v;
  }
  return v;
}

/**
 * Parse a non-null raw value according to targetType.
 * Returns { valid: boolean, num: number, display: string }.
 */
export function parseAsType(raw, targetType) {
  if (isNullishValue(raw)) {
    return { valid: true, num: NaN, display: null };
  }

  if (targetType === 'STRING') {
    const s = String(raw);
    return { valid: true, num: NaN, display: s };
  }

  if (targetType === 'INT') {
    if (typeof raw === 'number') {
      if (Number.isInteger(raw) && Number.isSafeInteger(raw)) {
        return { valid: true, num: raw, display: String(raw) };
      }
      return { valid: false, num: NaN, display: String(raw) };
    }
    const s = String(raw).trim();
    if (INT_RE.test(s)) {
      const n = Number(s);
      if (Number.isSafeInteger(n)) {
        return { valid: true, num: n, display: s };
      }
    }
    return { valid: false, num: NaN, display: String(raw) };
  }

  if (targetType === 'FLOAT') {
    if (typeof raw === 'number') {
      return Number.isFinite(raw)
        ? { valid: true, num: raw, display: String(raw) }
        : { valid: false, num: NaN, display: String(raw) };
    }
    const s = String(raw).trim();
    if (FLOAT_RE.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) {
        return { valid: true, num: n, display: s };
      }
    }
    return { valid: false, num: NaN, display: String(raw) };
  }

  if (targetType === 'BOOLEAN') {
    if (typeof raw === 'boolean') {
      return { valid: true, num: raw ? 1 : 0, display: raw ? 'true' : 'false' };
    }
    const s = String(raw).trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes') {
      return { valid: true, num: 1, display: 'true' };
    }
    if (s === 'false' || s === '0' || s === 'no') {
      return { valid: true, num: 0, display: 'false' };
    }
    return { valid: false, num: NaN, display: String(raw) };
  }

  if (targetType === 'ISO_DATE') {
    const s = String(raw).trim();
    if (ISO_DATE_RE.test(s)) {
      const ms = Date.parse(s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s);
      if (Number.isFinite(ms)) {
        return { valid: true, num: ms, display: s };
      }
    }
    return { valid: false, num: NaN, display: String(raw) };
  }

  return { valid: true, num: NaN, display: String(raw) };
}

/**
 * Infer column type from the first sampleLimit rows (default 1,000).
 */
export function inferTypeFromSample(rawValues, sampleLimit = 1000) {
  const limit = Math.min(rawValues.length, sampleLimit);
  let nonNull = 0;
  let nullable = false;

  let canInt = true;
  let canFloat = true;
  let canBool = true;
  let canDate = true;

  for (let i = 0; i < limit; i++) {
    const raw = rawValues[i];
    if (isNullishValue(raw)) {
      nullable = true;
      continue;
    }
    nonNull++;

    if (typeof raw === 'boolean') {
      canInt = false;
      canFloat = false;
      canDate = false;
      continue;
    }

    if (typeof raw === 'number') {
      canBool = false;
      canDate = false;
      if (!Number.isInteger(raw) || !Number.isSafeInteger(raw)) canInt = false;
      if (!Number.isFinite(raw)) canFloat = false;
      continue;
    }

    const s = String(raw).trim();
    if (canInt && !INT_RE.test(s)) canInt = false;
    if (canFloat && !FLOAT_RE.test(s)) canFloat = false;
    if (canBool) {
      const low = s.toLowerCase();
      if (low !== 'true' && low !== 'false') canBool = false;
    }
    if (canDate) {
      if (!ISO_DATE_RE.test(s) || !Number.isFinite(Date.parse(s.replace(' ', 'T')))) {
        canDate = false;
      }
    }

    if (!canInt && !canFloat && !canBool && !canDate) break;
  }

  let type = 'STRING';
  if (nonNull > 0) {
    if (canBool) type = 'BOOLEAN';
    else if (canInt) type = 'INT';
    else if (canFloat) type = 'FLOAT';
    else if (canDate) type = 'ISO_DATE';
  }

  return { type, nullable };
}

/**
 * Populate typed backing arrays for a ColumnVector according to targetType.
 */
export function castColumn(vector, targetType) {
  const effectiveType = targetType === 'AUTO' ? vector.inferredType : targetType;
  const len = vector.rawValues.length;
  const numValues = new Float64Array(len);
  const invalidMask = new Uint8Array(len);
  const strValues = new Array(len);
  let invalidCount = 0;
  let nullable = false;

  for (let i = 0; i < len; i++) {
    const raw = vector.rawValues[i];
    if (isNullishValue(raw)) {
      nullable = true;
      numValues[i] = NaN;
      invalidMask[i] = 0;
      strValues[i] = null;
      continue;
    }
    const parsed = parseAsType(raw, effectiveType);
    numValues[i] = parsed.num;
    strValues[i] = parsed.display;
    if (!parsed.valid) {
      invalidMask[i] = 1;
      invalidCount++;
    } else {
      invalidMask[i] = 0;
    }
  }

  vector.type = effectiveType;
  vector.nullable = nullable;
  vector.numValues = numValues;
  vector.invalidMask = invalidMask;
  vector.invalidCount = invalidCount;
  vector.strValues = strValues;
  return vector;
}

/**
 * Update a single cell in a ColumnVector and keep validation state consistent.
 */
export function updateCellValue(vector, rowIndex, newRaw) {
  const normalized = normalizeCellValue(newRaw);
  vector.rawValues[rowIndex] = normalized;

  const wasInvalid = vector.invalidMask[rowIndex] === 1;
  if (isNullishValue(normalized)) {
    vector.numValues[rowIndex] = NaN;
    vector.strValues[rowIndex] = null;
    vector.invalidMask[rowIndex] = 0;
    vector.nullable = true;
    if (wasInvalid) vector.invalidCount--;
    return;
  }

  const parsed = parseAsType(normalized, vector.type);
  vector.numValues[rowIndex] = parsed.num;
  vector.strValues[rowIndex] = parsed.display;
  const isInvalid = parsed.valid ? 0 : 1;
  vector.invalidMask[rowIndex] = isInvalid;
  if (wasInvalid && !isInvalid) vector.invalidCount--;
  else if (!wasInvalid && isInvalid) vector.invalidCount++;
}

/**
 * Build an in-memory typed column store: Map<string, ColumnVector>.
 */
export function buildColumnStore(headers, rows, manualTypes = {}) {
  const store = new Map();
  const rowCount = rows.length;

  for (let c = 0; c < headers.length; c++) {
    const name = headers[c];
    const rawValues = new Array(rowCount);
    for (let r = 0; r < rowCount; r++) {
      rawValues[r] = normalizeCellValue(rows[r][c]);
    }

    const { type: inferredType, nullable } = inferTypeFromSample(rawValues, 1000);
    const vector = {
      name,
      colIndex: c,
      inferredType,
      type: inferredType,
      nullable,
      rawValues,
      numValues: new Float64Array(rowCount),
      invalidMask: new Uint8Array(rowCount),
      strValues: new Array(rowCount),
      invalidCount: 0,
    };

    const override = manualTypes[name];
    castColumn(vector, override && COLUMN_TYPES.includes(override) ? override : inferredType);
    store.set(name, vector);
  }

  return store;
}
