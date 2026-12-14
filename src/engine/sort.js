/**
 * Multi-column stable sorting over row index pointers (Int32Array).
 * Never mutates the underlying column vectors. Nulls always sort last.
 */

import { isNullishValue } from './schema.js';

export function sortRowIndices(indices, sortPipeline, columnStore) {
  const start = performance.now();
  const len = indices.length;
  const out = new Int32Array(indices);

  if (!sortPipeline || sortPipeline.length === 0 || len <= 1) {
    return { indices: out, elapsedMs: performance.now() - start };
  }

  const keys = [];
  for (let i = 0; i < sortPipeline.length; i++) {
    const spec = sortPipeline[i];
    const vec = columnStore.get(spec.col);
    if (!vec) continue;
    keys.push({
      vec,
      dir: spec.dir === 'DESC' ? -1 : 1,
      isNumericLike: vec.type === 'INT' || vec.type === 'FLOAT' || vec.type === 'ISO_DATE' || vec.type === 'BOOLEAN',
    });
  }

  if (keys.length === 0) {
    return { indices: out, elapsedMs: performance.now() - start };
  }

  out.sort((a, b) => {
    for (let k = 0; k < keys.length; k++) {
      const { vec, dir, isNumericLike } = keys[k];
      const rawA = vec.rawValues[a];
      const rawB = vec.rawValues[b];
      const nullA = isNullishValue(rawA);
      const nullB = isNullishValue(rawB);

      if (nullA && nullB) continue;
      if (nullA) return 1; // Nulls always sort last
      if (nullB) return -1;

      if (isNumericLike) {
        const na = vec.numValues[a];
        const nb = vec.numValues[b];
        const validA = !Number.isNaN(na);
        const validB = !Number.isNaN(nb);

        if (validA && validB) {
          if (na < nb) return -1 * dir;
          if (na > nb) return 1 * dir;
          continue;
        }
        if (validA) return -1;
        if (validB) return 1;
      }

      const sa = vec.strValues[a] ?? '';
      const sb = vec.strValues[b] ?? '';
      if (sa < sb) return -1 * dir;
      if (sa > sb) return 1 * dir;
    }

    // Deterministic tie-breaker on original row index
    return a - b;
  });

  return { indices: out, elapsedMs: performance.now() - start };
}
