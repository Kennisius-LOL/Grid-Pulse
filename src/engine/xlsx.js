/**
 * Zero-dependency pure-JS OOXML (.xlsx) reader & writer, ZIP archive builder/reader,
 * and lightweight XML parser/serializer (works identically in Browser & Node).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

// Precompute IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Strip illegal XML 1.0 control characters and escape entities
// eslint-disable-next-line no-control-regex
const ILLEGAL_XML_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

export function escapeXml(value) {
  const str = String(value).replace(ILLEGAL_XML_RE, '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str;
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity) => {
    switch (entity) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default:
        if (entity.startsWith('#x')) {
          return String.fromCodePoint(parseInt(entity.slice(2), 16));
        }
        return String.fromCodePoint(parseInt(entity.slice(1), 10));
    }
  });
}

/**
 * Lightweight pure-JS XML parser returning a DOM-like node tree:
 * { tag, attrs, children, text }
 */
export function parseXml(xml) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const len = xml.length;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      const tail = xml.slice(i);
      if (tail) stack[stack.length - 1].text += decodeXmlEntities(tail);
      break;
    }

    if (lt > i) {
      const txt = xml.slice(i, lt);
      stack[stack.length - 1].text += decodeXmlEntities(txt);
    }

    if (xml.startsWith('<!--', lt)) {
      const endComment = xml.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    if (xml.startsWith('<![CDATA[', lt)) {
      const endCdata = xml.indexOf(']]>', lt + 9);
      if (endCdata === -1) {
        stack[stack.length - 1].text += xml.slice(lt + 9);
        break;
      }
      stack[stack.length - 1].text += xml.slice(lt + 9, endCdata);
      i = endCdata + 3;
      continue;
    }

    if (xml.startsWith('<?', lt) || xml.startsWith('<!', lt)) {
      const endPi = xml.indexOf('>', lt + 2);
      i = endPi === -1 ? len : endPi + 1;
      continue;
    }

    // Find closing '>' outside quoted attribute values
    let gt = -1;
    let quote = null;
    for (let k = lt + 1; k < len; k++) {
      const ch = xml[k];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = k;
        break;
      }
    }
    if (gt === -1) break;

    const rawTag = xml.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (rawTag.startsWith('/')) {
      const closeName = stripNamespace(rawTag.slice(1).trim());
      while (stack.length > 1) {
        const popped = stack.pop();
        if (popped.tag === closeName) break;
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = tagBody.search(/\s/);
    const fullName = spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx);
    const tag = stripNamespace(fullName);
    const attrs = {};

    if (spaceIdx !== -1) {
      const attrStr = tagBody.slice(spaceIdx + 1);
      const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let m;
      while ((m = attrRe.exec(attrStr)) !== null) {
        const key = stripNamespace(m[1]);
        attrs[key] = decodeXmlEntities(m[2] !== undefined ? m[2] : m[3]);
      }
    }

    const node = { tag, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function stripNamespace(name) {
  const colon = name.indexOf(':');
  return colon === -1 ? name : name.slice(colon + 1);
}

function findChildren(node, tag) {
  const out = [];
  for (let i = 0; i < node.children.length; i++) {
    if (node.children[i].tag === tag) out.push(node.children[i]);
  }
  return out;
}

function findChild(node, tag) {
  for (let i = 0; i < node.children.length; i++) {
    if (node.children[i].tag === tag) return node.children[i];
  }
  return null;
}

function collectText(node) {
  let out = node.text || '';
  for (let i = 0; i < node.children.length; i++) {
    out += collectText(node.children[i]);
  }
  return out;
}

/**
 * Convert 0-based column index to Excel column letters (0 -> A, 25 -> Z, 26 -> AA).
 */
export function colIndexToLetters(index) {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/**
 * Convert Excel cell reference (e.g. "AB12") to 0-based { col, row }.
 */
export function parseCellRef(ref) {
  const match = /^([A-Za-z]+)(\d+)$/.exec(ref || '');
  if (!match) return null;
  const colStr = match[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < colStr.length; i++) {
    col = col * 26 + (colStr.charCodeAt(i) - 64);
  }
  return { col: col - 1, row: parseInt(match[2], 10) - 1 };
}

/**
 * Build a valid uncompressed (STORE) ZIP archive from [{ name, data: Uint8Array }].
 * Uses UTF-8 byte lengths throughout so filenames with non-ASCII chars never corrupt offsets.
 */
export function buildZip(entries) {
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const prepared = entries.map((e) => {
    const nameBytes = textEncoder.encode(e.name);
    const dataBytes = e.data instanceof Uint8Array ? e.data : textEncoder.encode(String(e.data));
    const crc = crc32(dataBytes);
    return { nameBytes, dataBytes, crc };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.dataBytes.length;
    cdTotal += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + cdTotal + 22);
  const view = new DataView(out.buffer);
  let offset = 0;
  const offsets = [];

  for (const item of prepared) {
    offsets.push(offset);
    // Local file header signature
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true); // version needed
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 8, 0, true); // compression: STORE
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.dataBytes.length, true);
    view.setUint32(offset + 22, item.dataBytes.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // extra length
    out.set(item.nameBytes, offset + 30);
    out.set(item.dataBytes, offset + 30 + item.nameBytes.length);
    offset += 30 + item.nameBytes.length + item.dataBytes.length;
  }

  const cdStart = offset;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true); // version made by
    view.setUint16(offset + 6, 20, true); // version needed
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // STORE
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.dataBytes.length, true);
    view.setUint32(offset + 24, item.dataBytes.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // extra len
    view.setUint16(offset + 32, 0, true); // comment len
    view.setUint16(offset + 34, 0, true); // disk number
    view.setUint16(offset + 36, 0, true); // internal attrs
    view.setUint32(offset + 38, 0, true); // external attrs
    view.setUint32(offset + 42, offsets[i], true);
    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  // End of Central Directory (EOCD)
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, cdTotal, true);
  view.setUint32(offset + 16, cdStart, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('Deflate decompression is not supported in this runtime');
}

/**
 * Read a ZIP archive (STORE and DEFLATE) into Map<path, Uint8Array>.
 */
export async function readZip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate EOCD signature 0x06054b50 scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP/XLSX archive: EOCD signature not found');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const files = new Map();

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error('Corrupt ZIP Central Directory header');
    }
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const lfhOffset = view.getUint32(cdOffset + 42, true);

    const name = textDecoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (view.getUint32(lfhOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupt Local File Header for ${name}`);
    }
    const lfhNameLen = view.getUint16(lfhOffset + 26, true);
    const lfhExtraLen = view.getUint16(lfhOffset + 28, true);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

    let fileBytes;
    if (method === 0) {
      fileBytes = new Uint8Array(rawSlice);
    } else if (method === 8) {
      fileBytes = await inflateRaw(rawSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }

    files.set(name, fileBytes);
  }

  return files;
}

/**
 * Build a standards-compliant OOXML .xlsx file as a Uint8Array.
 * @param {string[]} headers
 * @param {Array<Array<unknown>>} rows
 * @param {string} [sheetName]
 */
export function buildXlsx(headers, rows, sheetName = 'Data') {
  const safeSheetName = escapeXml(String(sheetName).slice(0, 31) || 'Data');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="JetBrains Mono"/></font>
    <font><b/><sz val="11"/><name val="JetBrains Mono"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
</styleSheet>`;

  const colLetters = headers.map((_, idx) => colIndexToLetters(idx));
  const sheetChunks = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">\n<sheetData>\n',
  ];

  // Header row (row 1)
  let headerXml = '<row r="1">';
  for (let c = 0; c < headers.length; c++) {
    const ref = `${colLetters[c]}1`;
    headerXml += `<c r="${ref}" t="inlineStr" s="1"><is><t>${escapeXml(headers[c])}</t></is></c>`;
  }
  headerXml += '</row>\n';
  sheetChunks.push(headerXml);

  // Data rows
  for (let r = 0; r < rows.length; r++) {
    const rowNum = r + 2;
    const row = rows[r];
    let rowXml = `<row r="${rowNum}">`;
    for (let c = 0; c < headers.length; c++) {
      const val = row[c];
      if (val === null || val === undefined || val === '') continue;
      const ref = `${colLetters[c]}${rowNum}`;
      if (typeof val === 'number' && Number.isFinite(val)) {
        rowXml += `<c r="${ref}" t="n"><v>${val}</v></c>`;
      } else if (typeof val === 'boolean') {
        rowXml += `<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`;
      } else {
        const str = String(val);
        const preserve = /^\s|\s$/.test(str) ? ' xml:space="preserve"' : '';
        rowXml += `<c r="${ref}" t="inlineStr"><is><t${preserve}>${escapeXml(str)}</t></is></c>`;
      }
    }
    rowXml += '</row>\n';
    sheetChunks.push(rowXml);
  }

  sheetChunks.push('</sheetData>\n</worksheet>');

  return buildZip([
    { name: '[Content_Types].xml', data: textEncoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: textEncoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: textEncoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: textEncoder.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: textEncoder.encode(sheetChunks.join('')) },
  ]);
}

function isExcelDateFormat(numFmtId, customCode) {
  if ((numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47)) {
    return true;
  }
  if (!customCode) return false;
  // Strip quoted literals and bracketed tokens like [Red]
  const cleaned = customCode
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .toLowerCase();
  return /[ymd]/.test(cleaned);
}

function excelSerialToIso(serial) {
  // Excel epoch is 1899-12-30 (accounting for 1900 leap year bug)
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return String(serial);
  const iso = d.toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19);
}

/**
 * Parse an .xlsx ArrayBuffer/Uint8Array into { headers, rows, sheetName }.
 */
export async function parseXlsx(buffer) {
  const files = await readZip(buffer);

  // Shared strings
  const sharedStrings = [];
  const ssBytes = files.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssTree = parseXml(textDecoder.decode(ssBytes));
    const sst = findChild(ssTree, 'sst');
    if (sst) {
      for (const si of findChildren(sst, 'si')) {
        sharedStrings.push(collectText(si));
      }
    }
  }

  // Date style detection
  const dateStyleIndices = new Set();
  const stylesBytes = files.get('xl/styles.xml');
  if (stylesBytes) {
    const stylesTree = parseXml(textDecoder.decode(stylesBytes));
    const sheet = findChild(stylesTree, 'styleSheet');
    if (sheet) {
      const customFmts = new Map();
      const numFmts = findChild(sheet, 'numFmts');
      if (numFmts) {
        for (const nf of findChildren(numFmts, 'numFmt')) {
          customFmts.set(parseInt(nf.attrs.numFmtId, 10), nf.attrs.formatCode || '');
        }
      }
      const cellXfs = findChild(sheet, 'cellXfs');
      if (cellXfs) {
        const xfs = findChildren(cellXfs, 'xf');
        for (let idx = 0; idx < xfs.length; idx++) {
          const numFmtId = parseInt(xfs[idx].attrs.numFmtId || '0', 10);
          if (isExcelDateFormat(numFmtId, customFmts.get(numFmtId))) {
            dateStyleIndices.add(idx);
          }
        }
      }
    }
  }

  // Resolve first worksheet path
  let sheetName = 'Sheet1';
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wbBytes = files.get('xl/workbook.xml');
  const wbRelsBytes = files.get('xl/_rels/workbook.xml.rels');

  if (wbBytes) {
    const wbTree = parseXml(textDecoder.decode(wbBytes));
    const wb = findChild(wbTree, 'workbook');
    const sheets = wb ? findChild(wb, 'sheets') : null;
    const firstSheet = sheets ? findChildren(sheets, 'sheet')[0] : null;
    if (firstSheet) {
      if (firstSheet.attrs.name) sheetName = firstSheet.attrs.name;
      const rId = firstSheet.attrs.id || firstSheet.attrs['r:id'];
      if (rId && wbRelsBytes) {
        const relsTree = parseXml(textDecoder.decode(wbRelsBytes));
        const rels = findChild(relsTree, 'Relationships');
        if (rels) {
          for (const rel of findChildren(rels, 'Relationship')) {
            if (rel.attrs.Id === rId && rel.attrs.Target) {
              const target = rel.attrs.Target.replace(/^\/+/, '');
              sheetPath = target.startsWith('xl/') ? target : `xl/${target}`;
              break;
            }
          }
        }
      }
    }
  }

  const sheetBytes = files.get(sheetPath) || [...files.entries()].find(([k]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))?.[1];
  if (!sheetBytes) {
    throw new Error('No worksheet XML found inside .xlsx archive');
  }

  const sheetTree = parseXml(textDecoder.decode(sheetBytes));
  const ws = findChild(sheetTree, 'worksheet');
  const sheetData = ws ? findChild(ws, 'sheetData') : null;
  if (!sheetData) {
    return { headers: [], rows: [], sheetName };
  }

  const rawRows = [];
  let maxCol = 0;

  for (const rowNode of findChildren(sheetData, 'row')) {
    const rowArr = [];
    let fallbackCol = 0;

    for (const cNode of findChildren(rowNode, 'c')) {
      const parsedRef = parseCellRef(cNode.attrs.r);
      const colIdx = parsedRef ? parsedRef.col : fallbackCol;
      fallbackCol = colIdx + 1;
      if (colIdx + 1 > maxCol) maxCol = colIdx + 1;

      while (rowArr.length <= colIdx) rowArr.push(null);

      const cellType = cNode.attrs.t || 'n';
      const styleIdx = cNode.attrs.s !== undefined ? parseInt(cNode.attrs.s, 10) : -1;
      const vNode = findChild(cNode, 'v');
      const isNode = findChild(cNode, 'is');

      let val = null;
      if (cellType === 'inlineStr') {
        val = isNode ? collectText(isNode) : '';
      } else if (cellType === 's') {
        if (vNode) {
          const ssIdx = parseInt(vNode.text, 10);
          val = ssIdx >= 0 && ssIdx < sharedStrings.length ? sharedStrings[ssIdx] : '';
        }
      } else if (cellType === 'b') {
        if (vNode) val = vNode.text === '1' || vNode.text.toLowerCase() === 'true';
      } else if (cellType === 'str' || cellType === 'e') {
        val = vNode ? vNode.text : '';
      } else {
        if (vNode && vNode.text !== '') {
          const num = Number(vNode.text);
          if (Number.isFinite(num)) {
            val = dateStyleIndices.has(styleIdx) ? excelSerialToIso(num) : num;
          } else {
            val = vNode.text;
          }
        }
      }

      rowArr[colIdx] = val === '' ? null : val;
    }

    rawRows.push(rowArr);
  }

  if (rawRows.length === 0) {
    return { headers: [], rows: [], sheetName };
  }

  // Normalize headers from first row
  const rawHeaderRow = rawRows[0];
  const headers = [];
  const used = new Set();
  for (let c = 0; c < maxCol; c++) {
    const base = rawHeaderRow[c] !== null && rawHeaderRow[c] !== undefined && String(rawHeaderRow[c]).trim() !== ''
      ? String(rawHeaderRow[c]).trim()
      : `col_${c + 1}`;
    let name = base;
    let suffix = 2;
    while (used.has(name)) {
      name = `${base}_${suffix++}`;
    }
    used.add(name);
    headers.push(name);
  }

  const rows = [];
  for (let r = 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    while (row.length < maxCol) row.push(null);
    rows.push(row);
  }

  return { headers, rows, sheetName };
}
