/**
 * Column Profiler Engine.
 * Computes Count, Distinct, Null %, Mean, Median, Q1, Q3, StdDev, Min/Max,
 * 16-bin distribution histogram, and Top-10 frequency breakdown over visible indices.
 * Safe against all-null columns, 0-row views, and min === max (no NaN / div-by-zero).
 */

import { isNullishValue } from './schema.js';

function quantile(sortedArr, q) {
  const n = sortedArr.length;
  if (n === 0) return null;
  if (n === 1) return sortedArr[0];
  const pos = (n - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (base + 1 < n) {
    return sortedArr[base] + rest * (sortedArr[base + 1] - sortedArr[base]);
  }
  return sortedArr[base];
}

/**
 * Profile a single ColumnVector across visibleIndices.
 */
export function profileColumn(vector, visibleIndices) {
  const totalCount = visibleIndices.length;
  const isNumeric = vector.type === 'INT' || vector.type === 'FLOAT' || vector.type === 'ISO_DATE';
  const isBool = vector.type === 'BOOLEAN';

  let nullCount = 0;
  let invalidCount = 0;
  const distinctSet = new Set();
  const freqMap = new Map();

  // First pass: counts, frequencies, and valid numeric collection
  const validNumsTemp = isNumeric ? new Float64Array(totalCount) : null;
  let validNumCount = 0;
  let sum = 0;
  let numMin = Infinity;
  let numMax = -Infinity;
  let strMin = null;
  let strMax = null;

  const rawValues = vector.rawValues;
  const strValues = vector.strValues;
  const numValues = vector.numValues;
  const invalidMask = vector.invalidMask;

  for (let idx = 0; idx < totalCount; idx++) {
    const r = visibleIndices[idx];
    const raw = rawValues[r];

    if (isNullishValue(raw)) {
      nullCount++;
      const entry = freqMap.get('__NULL__');
      if (entry) entry.count++;
      else freqMap.set('__NULL__', { key: null, display: 'NULL', count: 1, isNull: true });
      continue;
    }

    if (invalidMask[r] === 1) invalidCount++;

    const disp = strValues[r] !== null && strValues[r] !== undefined ? String(strValues[r]) : String(raw);
    distinctSet.add(disp);

    const fKey = `v:${disp}`;
    const entry = freqMap.get(fKey);
    if (entry) {
      entry.count++;
    } else {
      freqMap.set(fKey, { key: disp, display: disp, count: 1, isNull: false });
    }

    if (isNumeric) {
      const nv = numValues[r];
      if (!Number.isNaN(nv) && Number.isFinite(nv)) {
        validNumsTemp[validNumCount++] = nv;
        sum += nv;
        if (nv < numMin) numMin = nv;
        if (nv > numMax) numMax = nv;
      }
    } else if (!isBool) {
      if (strMin === null || disp < strMin) strMin = disp;
      if (strMax === null || disp > strMax) strMax = disp;
    } else {
      if (strMin === null || disp < strMin) strMin = disp;
      if (strMax === null || disp > strMax) strMax = disp;
    }
  }

  const nonNullCount = totalCount - nullCount;
  const nullPct = totalCount > 0 ? (nullCount / totalCount) * 100 : 0;

  // Sort frequencies for Top-10 breakdown
  const allFreqs = Array.from(freqMap.values());
  allFreqs.sort((a, b) => b.count - a.count || (a.display < b.display ? -1 : a.display > b.display ? 1 : 0));
  const topValues = allFreqs.slice(0, 10).map((item) => ({
    ...item,
    pct: totalCount > 0 ? (item.count / totalCount) * 100 : 0,
  }));

  let min = null;
  let max = null;
  let mean = null;
  let median = null;
  let q1 = null;
  let q3 = null;
  let stdDev = null;
  let histogram = [];

  if (isNumeric && validNumCount > 0) {
    const validNums = validNumsTemp.subarray(0, validNumCount);
    min = numMin;
    max = numMax;
    mean = sum / validNumCount;

    // Two-pass variance for numerical stability
    let sqDiffSum = 0;
    for (let i = 0; i < validNumCount; i++) {
      const d = validNums[i] - mean;
      sqDiffSum += d * d;
    }
    stdDev = Math.sqrt(sqDiffSum / validNumCount);

    // Sort copy for quartiles
    const sorted = new Float64Array(validNums);
    sorted.sort();
    q1 = quantile(sorted, 0.25);
    median = quantile(sorted, 0.5);
    q3 = quantile(sorted, 0.75);

    // Build 16-bin histogram (safe against min === max)
    const span = max - min;
    if (span === 0) {
      histogram = [{ x0: min, x1: max, count: validNumCount, pct: 100 }];
    } else {
      const binCount = Math.min(16, Math.max(4, Math.ceil(Math.sqrt(validNumCount))));
      const actualBins = Math.min(16, binCount);
      const bins = new Int32Array(actualBins);
      const step = span / actualBins;
      for (let i = 0; i < validNumCount; i++) {
        let b = Math.floor((validNums[i] - min) / step);
        if (b >= actualBins) b = actualBins - 1;
        if (b < 0) b = 0;
        bins[b]++;
      }
      let maxBin = 0;
      for (let b = 0; b < actualBins; b++) {
        if (bins[b] > maxBin) maxBin = bins[b];
      }
      histogram = [];
      for (let b = 0; b < actualBins; b++) {
        histogram.push({
          x0: min + b * step,
          x1: b === actualBins - 1 ? max : min + (b + 1) * step,
          count: bins[b],
          pct: maxBin > 0 ? (bins[b] / maxBin) * 100 : 0,
        });
      }
    }
  } else if (!isNumeric && nonNullCount > 0) {
    min = strMin;
    max = strMax;
  }

  return {
    column: vector.name,
    type: vector.type,
    inferredType: vector.inferredType,
    totalCount,
    nonNullCount,
    nullCount,
    nullPct,
    distinctCount: distinctSet.size,
    invalidCount,
    validNumericCount: validNumCount,
    min,
    max,
    mean,
    median,
    q1,
    q3,
    stdDev,
    histogram,
    topValues,
  };
}
