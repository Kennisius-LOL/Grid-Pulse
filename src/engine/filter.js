/**
 * Safe AST/Tokenizer Expression Filter Engine (ZERO eval() / new Function()).
 * Supports: ==, !=, >, <, >=, <=, CONTAINS, REGEX, ~=, IS NULL, IS NOT NULL,
 * AND / &&, OR / ||, NOT / !, parentheses, backtick identifiers, and standalone /regex/.
 */

import { isNullishValue } from './schema.js';

const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'IS', 'NULL', 'CONTAINS', 'REGEX', 'TRUE', 'FALSE']);

/**
 * Tokenize a filter query string into typed tokens.
 */
export function tokenizeFilter(input) {
  const tokens = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '(' || ch === ')') {
      tokens.push({ type: ch, value: ch, pos: i });
      i++;
      continue;
    }

    // Two-char operators
    const two = input.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<>' || two === '>=' || two === '<=' || two === '~=' || two === '&&' || two === '||') {
      let norm = two;
      if (two === '<>') norm = '!=';
      tokens.push({ type: 'OP', value: norm, pos: i });
      i += 2;
      continue;
    }

    if (ch === '=' || ch === '>' || ch === '<' || ch === '!') {
      const norm = ch === '=' ? '==' : ch;
      tokens.push({ type: 'OP', value: norm, pos: i });
      i++;
      continue;
    }

    // Backtick-quoted column identifier
    if (ch === '`') {
      let end = i + 1;
      let val = '';
      while (end < len && input[end] !== '`') {
        if (input[end] === '\\' && end + 1 < len) {
          val += input[end + 1];
          end += 2;
        } else {
          val += input[end];
          end++;
        }
      }
      if (end >= len) throw new SyntaxError(`Unterminated backtick identifier at position ${i}`);
      tokens.push({ type: 'IDENT', value: val, pos: i });
      i = end + 1;
      continue;
    }

    // String literal ('...' or "...")
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let end = i + 1;
      let val = '';
      while (end < len && input[end] !== quote) {
        if (input[end] === '\\' && end + 1 < len) {
          const esc = input[end + 1];
          val += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
          end += 2;
        } else {
          val += input[end];
          end++;
        }
      }
      if (end >= len) throw new SyntaxError(`Unterminated string literal at position ${i}`);
      tokens.push({ type: 'STRING', value: val, pos: i });
      i = end + 1;
      continue;
    }

    // Regex literal /pattern/flags
    if (ch === '/') {
      let end = i + 1;
      let pattern = '';
      let escaped = false;
      while (end < len) {
        const c = input[end];
        if (escaped) {
          pattern += c;
          escaped = false;
        } else if (c === '\\') {
          pattern += c;
          escaped = true;
        } else if (c === '/') {
          break;
        } else {
          pattern += c;
        }
        end++;
      }
      if (end >= len) throw new SyntaxError(`Unterminated regex literal at position ${i}`);
      end++;
      let flags = '';
      while (end < len && /[gimsuy]/.test(input[end])) {
        flags += input[end];
        end++;
      }
      tokens.push({ type: 'REGEX', value: pattern, flags, pos: i });
      i = end;
      continue;
    }

    // Number literal (including negative numbers)
    if (/[0-9]/.test(ch) || ((ch === '-' || ch === '+') && i + 1 < len && /[0-9.]/.test(input[i + 1]))) {
      const match = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(input.slice(i));
      if (!match) throw new SyntaxError(`Invalid number at position ${i}`);
      tokens.push({ type: 'NUMBER', value: Number(match[0]), raw: match[0], pos: i });
      i += match[0].length;
      continue;
    }

    // Identifier or Keyword
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(input.slice(i));
      const word = match[0];
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper)) {
        tokens.push({ type: 'KW', value: upper, raw: word, pos: i });
      } else {
        tokens.push({ type: 'IDENT', value: word, pos: i });
      }
      i += word.length;
      continue;
    }

    throw new SyntaxError(`Unexpected character '${ch}' at position ${i}`);
  }

  return tokens;
}

/**
 * Parse token stream into an AST.
 */
export function parseFilterAst(tokens) {
  let cursor = 0;

  const peek = () => tokens[cursor] || null;
  const next = () => tokens[cursor++] || null;

  function parseOr() {
    let left = parseAnd();
    while (peek() && ((peek().type === 'KW' && peek().value === 'OR') || (peek().type === 'OP' && peek().value === '||'))) {
      next();
      const right = parseAnd();
      left = { kind: 'OR', left, right };
    }
    return left;
  }

  function parseAnd() {
    let left = parseNot();
    while (peek() && ((peek().type === 'KW' && peek().value === 'AND') || (peek().type === 'OP' && peek().value === '&&'))) {
      next();
      const right = parseNot();
      left = { kind: 'AND', left, right };
    }
    return left;
  }

  function parseNot() {
    const tok = peek();
    if (tok && ((tok.type === 'KW' && tok.value === 'NOT') || (tok.type === 'OP' && tok.value === '!'))) {
      next();
      return { kind: 'NOT', expr: parseNot() };
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new SyntaxError('Unexpected end of filter expression');

    if (tok.type === '(') {
      next();
      const inner = parseOr();
      const close = next();
      if (!close || close.type !== ')') {
        throw new SyntaxError(`Expected ')' matching '(' at position ${tok.pos}`);
      }
      return inner;
    }

    if (tok.type === 'REGEX') {
      next();
      return { kind: 'ANY_REGEX', pattern: tok.value, flags: tok.flags };
    }

    if (tok.type === 'IDENT' || tok.type === 'KW') {
      // Allow column names that happen to match keywords if followed by an operator
      const colTok = next();
      const colName = colTok.raw || colTok.value;
      const opTok = next();
      if (!opTok) {
        throw new SyntaxError(`Expected operator after column '${colName}' at position ${colTok.pos}`);
      }

      if (opTok.type === 'KW' && opTok.value === 'IS') {
        let negated = false;
        if (peek() && peek().type === 'KW' && peek().value === 'NOT') {
          next();
          negated = true;
        }
        const nullTok = next();
        if (!nullTok || nullTok.type !== 'KW' || nullTok.value !== 'NULL') {
          throw new SyntaxError(`Expected NULL after IS${negated ? ' NOT' : ''}`);
        }
        return { kind: 'IS_NULL', col: colName, negated };
      }

      let op = null;
      if (opTok.type === 'OP' && ['==', '!=', '>', '<', '>=', '<=', '~='].includes(opTok.value)) {
        op = opTok.value === '~=' ? 'REGEX' : opTok.value;
      } else if (opTok.type === 'KW' && (opTok.value === 'CONTAINS' || opTok.value === 'REGEX')) {
        op = opTok.value;
      } else {
        throw new SyntaxError(`Unsupported operator '${opTok.value}' after '${colName}' at position ${opTok.pos}`);
      }

      const valTok = next();
      if (!valTok) {
        throw new SyntaxError(`Expected value after operator '${op}'`);
      }

      if (op === 'REGEX') {
        if (valTok.type === 'REGEX') {
          return { kind: 'CMP', col: colName, op: 'REGEX', value: valTok.value, flags: valTok.flags };
        }
        if (valTok.type === 'STRING') {
          return { kind: 'CMP', col: colName, op: 'REGEX', value: valTok.value, flags: 'i' };
        }
        throw new SyntaxError(`REGEX operator expects a /pattern/ or string at position ${valTok.pos}`);
      }

      if (valTok.type === 'STRING') {
        return { kind: 'CMP', col: colName, op, valueType: 'STRING', value: valTok.value };
      }
      if (valTok.type === 'NUMBER') {
        return { kind: 'CMP', col: colName, op, valueType: 'NUMBER', value: valTok.value };
      }
      if (valTok.type === 'KW' && (valTok.value === 'TRUE' || valTok.value === 'FALSE')) {
        return { kind: 'CMP', col: colName, op, valueType: 'BOOLEAN', value: valTok.value === 'TRUE' };
      }
      if (valTok.type === 'KW' && valTok.value === 'NULL') {
        if (op === '==') return { kind: 'IS_NULL', col: colName, negated: false };
        if (op === '!=') return { kind: 'IS_NULL', col: colName, negated: true };
        throw new SyntaxError(`Cannot use '${op}' with NULL; use ==, !=, or IS NULL`);
      }

      throw new SyntaxError(`Unexpected literal '${valTok.value}' at position ${valTok.pos}`);
    }

    throw new SyntaxError(`Unexpected token '${tok.value}' at position ${tok.pos}`);
  }

  const ast = parseOr();
  if (cursor < tokens.length) {
    const leftover = tokens[cursor];
    throw new SyntaxError(`Unexpected token '${leftover.value}' at position ${leftover.pos}`);
  }
  return ast;
}

function resolveColumn(columnStore, colName) {
  if (columnStore.has(colName)) return columnStore.get(colName);
  const lower = colName.toLowerCase();
  for (const [k, vec] of columnStore.entries()) {
    if (k.toLowerCase() === lower) return vec;
  }
  throw new Error(`Unknown column '${colName}'`);
}

function makeRegex(pattern, flags) {
  const safeFlags = (flags || '').replace(/g/g, '');
  try {
    return new RegExp(pattern, safeFlags);
  } catch (err) {
    throw new SyntaxError(`Invalid regex /${pattern}/${flags || ''}: ${err.message}`);
  }
}

/**
 * Compile an AST node into a fast row predicate closure `(rowIdx: number) => boolean`.
 */
function compileNode(node, columnStore, allVectors) {
  switch (node.kind) {
    case 'AND': {
      const l = compileNode(node.left, columnStore, allVectors);
      const r = compileNode(node.right, columnStore, allVectors);
      return (i) => l(i) && r(i);
    }
    case 'OR': {
      const l = compileNode(node.left, columnStore, allVectors);
      const r = compileNode(node.right, columnStore, allVectors);
      return (i) => l(i) || r(i);
    }
    case 'NOT': {
      const inner = compileNode(node.expr, columnStore, allVectors);
      return (i) => !inner(i);
    }
    case 'IS_NULL': {
      const vec = resolveColumn(columnStore, node.col);
      const raw = vec.rawValues;
      return node.negated
        ? (i) => !isNullishValue(raw[i])
        : (i) => isNullishValue(raw[i]);
    }
    case 'ANY_REGEX': {
      const re = makeRegex(node.pattern, node.flags);
      const colCount = allVectors.length;
      return (i) => {
        for (let c = 0; c < colCount; c++) {
          const s = allVectors[c].strValues[i];
          if (s !== null && re.test(s)) return true;
        }
        return false;
      };
    }
    case 'CMP': {
      const vec = resolveColumn(columnStore, node.col);
      const raw = vec.rawValues;
      const num = vec.numValues;
      const str = vec.strValues;
      const colType = vec.type;

      if (node.op === 'REGEX') {
        const re = makeRegex(node.value, node.flags);
        return (i) => {
          const s = str[i];
          return s !== null && re.test(s);
        };
      }

      if (node.op === 'CONTAINS') {
        const needle = String(node.value).toLowerCase();
        return (i) => {
          const s = str[i];
          return s !== null && s.toLowerCase().includes(needle);
        };
      }

      // Numeric comparison
      if (node.valueType === 'NUMBER') {
        const target = node.value;
        switch (node.op) {
          case '==': return (i) => !Number.isNaN(num[i]) && num[i] === target;
          case '!=': return (i) => !isNullishValue(raw[i]) && (Number.isNaN(num[i]) || num[i] !== target);
          case '>': return (i) => num[i] > target;
          case '<': return (i) => num[i] < target;
          case '>=': return (i) => num[i] >= target;
          case '<=': return (i) => num[i] <= target;
        }
      }

      // Boolean comparison
      if (node.valueType === 'BOOLEAN') {
        const targetNum = node.value ? 1 : 0;
        const targetStr = node.value ? 'true' : 'false';
        if (colType === 'BOOLEAN') {
          return node.op === '=='
            ? (i) => num[i] === targetNum
            : (i) => !isNullishValue(raw[i]) && num[i] !== targetNum;
        }
        return node.op === '=='
          ? (i) => str[i] !== null && str[i].toLowerCase() === targetStr
          : (i) => str[i] !== null && str[i].toLowerCase() !== targetStr;
      }

      // String / ISO_DATE comparison
      const targetStr = String(node.value);
      if (colType === 'ISO_DATE') {
        const targetMs = Date.parse(targetStr.replace(' ', 'T'));
        if (Number.isFinite(targetMs)) {
          switch (node.op) {
            case '==': return (i) => num[i] === targetMs;
            case '!=': return (i) => !isNullishValue(raw[i]) && num[i] !== targetMs;
            case '>': return (i) => num[i] > targetMs;
            case '<': return (i) => num[i] < targetMs;
            case '>=': return (i) => num[i] >= targetMs;
            case '<=': return (i) => num[i] <= targetMs;
          }
        }
      }

      switch (node.op) {
        case '==': return (i) => str[i] !== null && str[i] === targetStr;
        case '!=': return (i) => str[i] !== null && str[i] !== targetStr;
        case '>': return (i) => str[i] !== null && str[i] > targetStr;
        case '<': return (i) => str[i] !== null && str[i] < targetStr;
        case '>=': return (i) => str[i] !== null && str[i] >= targetStr;
        case '<=': return (i) => str[i] !== null && str[i] <= targetStr;
      }
    }
  }
  throw new Error(`Unsupported AST node: ${node.kind}`);
}

export function compileFilter(query, columnStore) {
  const trimmed = (query || '').trim();
  if (!trimmed) return null;
  const tokens = tokenizeFilter(trimmed);
  if (tokens.length === 0) return null;
  const ast = parseFilterAst(tokens);
  const allVectors = Array.from(columnStore.values());
  return compileNode(ast, columnStore, allVectors);
}

/**
 * Filter rows without mutating source data; returns Int32Array of matching row indices.
 */
export function filterRows(query, columnStore, rowCount) {
  const start = performance.now();
  const trimmed = (query || '').trim();

  if (!trimmed) {
    const all = new Int32Array(rowCount);
    for (let i = 0; i < rowCount; i++) all[i] = i;
    return { indices: all, error: null, elapsedMs: performance.now() - start };
  }

  let predicate;
  try {
    predicate = compileFilter(trimmed, columnStore);
  } catch (err) {
    const all = new Int32Array(rowCount);
    for (let i = 0; i < rowCount; i++) all[i] = i;
    return { indices: all, error: err.message, elapsedMs: performance.now() - start };
  }

  const out = new Int32Array(rowCount);
  let count = 0;
  for (let i = 0; i < rowCount; i++) {
    if (predicate(i)) {
      out[count++] = i;
    }
  }

  return {
    indices: out.subarray(0, count),
    error: null,
    elapsedMs: performance.now() - start,
  };
}

export function formatFilterIdent(colName) {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(colName) ? colName : `\`${colName.replace(/`/g, '\\`')}\``;
}

export function buildEqualsFilterExpr(colName, vec, value, isNull = false) {
  const ident = formatFilterIdent(colName);
  if (isNull || value === null || value === undefined) {
    return `${ident} IS NULL`;
  }
  const strVal = String(value);
  if (vec && (vec.type === 'INT' || vec.type === 'FLOAT') && /^-?\d+(\.\d+)?$/.test(strVal.trim())) {
    return `${ident} == ${strVal.trim()}`;
  }
  if (vec && vec.type === 'BOOLEAN' && (strVal === 'true' || strVal === 'false')) {
    return `${ident} == ${strVal}`;
  }
  return `${ident} == "${strVal.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
