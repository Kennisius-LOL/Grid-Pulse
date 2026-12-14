/**
 * Built-in Sample & Benchmark Dataset Generators.
 */

const CLIENTS = [
  'Kuroda Heavy Industries',
  'Vanguard Logistics AG',
  'Sato Precision Robotics',
  'Helios Energy Grid',
  'Aether Semiconductor',
  'Nordic Freight Systems',
  'Obsidian Cloud Corp',
  'Kyoto Microelectronics',
  'Basalt Capital Partners',
  'Strata Infrastructure',
];

const REGIONS = ['APAC-EAST', 'EMEA-CENTRAL', 'NA-WEST', 'NA-EAST', 'APAC-SOUTH'];
const CATEGORIES = ['HARDWARE', 'CLOUD_COMPUTE', 'MAINTENANCE', 'LICENSING', 'LOGISTICS'];
const STATUSES = ['PAID', 'PAID', 'PAID', 'PENDING', 'OVERDUE', 'VOID'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates realistic ledger_q4_2026.csv (~2,500 rows, < 350 KB so localStorage snapshot works).
 */
export function generateLedgerSampleCsv(rowCount = 2500) {
  const rand = mulberry32(20261214);
  const lines = new Array(rowCount + 1);
  lines[0] = 'invoice_id,date,client_name,region,category,status,units,unit_price,total,tax_exempt,notes,internal_uuid';

  for (let i = 0; i < rowCount; i++) {
    const inv = `INV-2026-${String(10001 + i).padStart(5, '0')}`;
    const month = 10 + Math.floor(rand() * 3); // 10, 11, 12
    const day = 1 + Math.floor(rand() * 28);
    const date = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const client = CLIENTS[Math.floor(rand() * CLIENTS.length)];
    const region = REGIONS[Math.floor(rand() * REGIONS.length)];
    const cat = CATEGORIES[Math.floor(rand() * CATEGORIES.length)];
    const status = STATUSES[Math.floor(rand() * STATUSES.length)];
    const units = 1 + Math.floor(rand() * 140);
    const unitPrice = Math.round((150 + rand() * 3400) * 100) / 100;
    const total = Math.round(units * unitPrice * 100) / 100;
    const taxExempt = rand() < 0.28 ? 'true' : 'false';
    const notes = rand() < 0.08 ? '' : (rand() < 0.12 ? `"Expedited batch, Q4"` : 'Standard settlement');
    const uuid = `u-${(i + 1000).toString(16)}-${Math.floor(rand() * 0xffff).toString(16).padStart(4, '0')}`;

    lines[i + 1] = `${inv},${date},"${client}",${region},${cat},${status},${units},${unitPrice},${total},${taxExempt},${notes},${uuid}`;
  }

  return lines.join('\n');
}

/**
 * Generates an in-memory 250,000-row benchmark dataset directly for instant stress testing.
 */
export function generateBenchmarkDataset(rowCount = 250000) {
  const rand = mulberry32(990123);
  const headers = ['row_id', 'invoice_id', 'date', 'region', 'category', 'status', 'units', 'total', 'active'];
  const rows = new Array(rowCount);

  for (let i = 0; i < rowCount; i++) {
    const month = 10 + (i % 3);
    const day = 1 + (i % 28);
    const units = 1 + Math.floor(rand() * 100);
    const total = Math.round((units * (250 + rand() * 2800)) * 100) / 100;
    rows[i] = [
      i + 1,
      `INV-2026-${String(i + 1).padStart(6, '0')}`,
      `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      REGIONS[i % REGIONS.length],
      CATEGORIES[(i * 3) % CATEGORIES.length],
      STATUSES[i % STATUSES.length],
      units,
      total,
      i % 4 !== 0,
    ];
  }

  return {
    headers,
    rows,
    format: 'benchmark',
    rowCount,
    colCount: headers.length,
    fileName: `benchmark_${rowCount}_rows.csv`,
  };
}
