/**
 * Quick Group-By / Pivot Engine.
 * Aggregates visible row indices by 1-2 categorical columns and computes
 * COUNT, SUM, AVG, MIN, MAX on a selected numeric column.
 */

import { isNullishValue } from './schema.js';

export function computePivot(columnStore, visibleIndices, options = {}) {
  const start = performance.now();
  const rawGroupCols = Array.isArray(options.groupCols) ? options.groupCols.filter(Boolean) : [];
  // Deduplicate group columns, limit to 2
  const groupCols = [];
  for (const col of rawGroupCols) {
    if (columnStore.has(col) && !groupCols.includes(col)) {
      groupCols.push(col);
      if (groupCols.length === 2) break;
    }
  }

  if (groupCols.length === 0) {
    return {
      groupCols: [],
      valueCol: null,
      rows: [],
      grandTotal: { count: 0, validCount: 0, sum: null, avg: null, min: null, max: null },
      elapsedMs: performance.now() - start,
    };
  }

  const g1 = columnStore.get(groupCols[0]);
  const g2 = groupCols[1] ? columnStore.get(groupCols[1]) : null;
  const valVec = options.valueCol && columnStore.has(options.valueCol) ? columnStore.get(options.valueCol) : null;
  const hasNumericVal = valVec && (valVec.type === 'INT' || valVec.type === 'FLOAT' || valVec.type === 'BOOLEAN' || valVec.type === 'ISO_DATE');

  const groups = new Map();
  let totalCount = 0;
  let totalValid = 0;
  let totalSum = 0;
  let totalMin = Infinity;
  let totalMax = -Infinity;

  const g1Str = g1.strValues;
  const g1Raw = g1.rawValues;
  const g2Str = g2 ? g2.strValues : null;
  const g2Raw = g2 ? g2.rawValues : null;
  const valNum = valVec ? valVec.numValues : null;

  for (let idx = 0; idx < visibleIndices.length; idx++) {
    const r = visibleIndices[idx];
    const k1 = isNullishValue(g1Raw[r]) ? null : (g1Str[r] ?? String(g1Raw[r]));
    const k2 = g2 ? (isNullishValue(g2Raw[r]) ? null : (g2Str[r] ?? String(g2Raw[r]))) : undefined;

    const mapKey = g2
      ? `${k1 === null ? '\x01NULL' : k1}\x00${k2 === null ? '\x01NULL' : k2}`
      : (k1 === null ? '\x01NULL' : k1);

    let acc = groups.get(mapKey);
    if (!acc) {
      acc = {
        keys: g2 ? [k1, k2] : [k1],
        count: 0,
        validCount: 0,
        sum: 0,
        min: Infinity,
        max: -Infinity,
      };
      groups.set(mapKey, acc);
    }

    acc.count++;
    totalCount++;

    if (hasNumericVal) {
      const n = valNum[r];
      if (!Number.isNaN(n) && Number.isFinite(n)) {
        acc.validCount++;
        acc.sum += n;
        if (n < acc.min) acc.min = n;
        if (n > acc.max) acc.max = n;

        totalValid++;
        totalSum += n;
        if (n < totalMin) totalMin = n;
        if (n > totalMax) totalMax = n;
      }
    }
  }

  const rows = [];
  for (const acc of groups.values()) {
    rows.push({
      keys: acc.keys,
      count: acc.count,
      validCount: acc.validCount,
      sum: hasNumericVal && acc.validCount > 0 ? acc.sum : null,
      avg: hasNumericVal && acc.validCount > 0 ? acc.sum / acc.validCount : null,
      min: hasNumericVal && acc.validCount > 0 ? acc.min : null,
      max: hasNumericVal && acc.validCount > 0 ? acc.max : null,
    });
  }

  const sortBy = options.sortBy || 'count';
  const sortDir = options.sortDir === 'ASC' ? 1 : -1;
  rows.sort((a, b) => {
    let va;
    let vb;
    if (sortBy === 'key0') {
      va = a.keys[0] ?? '';
      vb = b.keys[0] ?? '';
      return (va < vb ? -1 : va > vb ? 1 : 0) * sortDir;
    }
    if (sortBy === 'key1' && groupCols.length > 1) {
      va = a.keys[1] ?? '';
      vb = b.keys[1] ?? '';
      return (va < vb ? -1 : va > vb ? 1 : 0) * sortDir;
    }
    va = a[sortBy] ?? -Infinity;
    vb = b[sortBy] ?? -Infinity;
    if (va < vb) return -1 * sortDir;
    if (va > vb) return 1 * sortDir;
    return b.count - a.count;
  });

  const grandTotal = {
    count: totalCount,
    validCount: totalValid,
    sum: hasNumericVal && totalValid > 0 ? totalSum : null,
    avg: hasNumericVal && totalValid > 0 ? totalSum / totalValid : null,
    min: hasNumericVal && totalValid > 0 ? totalMin : null,
    max: hasNumericVal && totalValid > 0 ? totalMax : null,
  };

  return {
    groupCols,
    valueCol: hasNumericVal ? valVec.name : null,
    rows,
    grandTotal,
    elapsedMs: performance.now() - start,
  };
}
