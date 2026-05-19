const zlib = require('zlib');
const XLSX = require('xlsx');

const STATE_CODES = {
  '01': 'JAMMU AND KASHMIR',
  '02': 'HIMACHAL PRADESH',
  '03': 'PUNJAB',
  '04': 'CHANDIGARH',
  '05': 'UTTARAKHAND',
  '06': 'HARYANA',
  '07': 'DELHI',
  '08': 'RAJASTHAN',
  '09': 'UTTAR PRADESH',
  '10': 'BIHAR',
  '11': 'SIKKIM',
  '12': 'ARUNACHAL PRADESH',
  '13': 'NAGALAND',
  '14': 'MANIPUR',
  '15': 'MIZORAM',
  '16': 'TRIPURA',
  '17': 'MEGHALAYA',
  '18': 'ASSAM',
  '19': 'WEST BENGAL',
  '20': 'JHARKHAND',
  '21': 'ODISHA',
  '22': 'CHHATTISGARH',
  '23': 'MADHYA PRADESH',
  '24': 'GUJARAT',
  '26': 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  '27': 'MAHARASHTRA',
  '29': 'KARNATAKA',
  '30': 'GOA',
  '31': 'LAKSHADWEEP',
  '32': 'KERALA',
  '33': 'TAMIL NADU',
  '34': 'PUDUCHERRY',
  '35': 'ANDAMAN AND NICOBAR ISLANDS',
  '36': 'TELANGANA',
  '37': 'ANDHRA PRADESH',
  '38': 'LADAKH',
};

const STATE_TO_CODE = Object.entries(STATE_CODES).reduce((acc, [code, state]) => {
  acc[state] = code;
  return acc;
}, {});

const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;

const numberValue = (value) => {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

const readCell = (row, key) => row[key] ?? row[String(key).toUpperCase()] ?? row[String(key).toLowerCase()] ?? '';

const formatDate = (value) => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const date = new Date(value);
  if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  return String(value);
};

const parseZipEntries = (buffer) => {
  const entries = {};
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP file');

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let offset = buffer.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid ZIP central directory');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const fileName = buffer.slice(offset + 46, offset + 46 + fileNameLength).toString('utf8');

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.slice(dataStart, dataStart + compressedSize);
    const data = method === 0 ? compressed : method === 8 ? zlib.inflateRawSync(compressed) : null;
    if (data) entries[fileName] = data;

    offset += 46 + fileNameLength + extraLength + commentLength;
  }

  return entries;
};

const workbookRows = (buffer) => {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false });
  const sheetName = workbook.SheetNames[0];
  return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
};

const gstBreakup = (gstin, state, taxAmount) => {
  const supplierCode = String(gstin || '').slice(0, 2);
  const stateCode = STATE_TO_CODE[String(state || '').trim().toUpperCase()] || '';
  const tax = round2(taxAmount);
  if (supplierCode && stateCode && supplierCode === stateCode) {
    return { igst: 0, cgst: round2(tax / 2), sgst: round2(tax / 2) };
  }
  return { igst: tax, cgst: 0, sgst: 0 };
};

const normalizeRow = (row, sourceType) => {
  const sign = sourceType === 'return' ? -1 : 1;
  const gstin = String(readCell(row, 'gstin') || '').trim().toUpperCase();
  const state = String(readCell(row, 'end_customer_state_new') || 'Unknown').trim().toUpperCase();
  const taxable = round2(numberValue(readCell(row, 'total_taxable_sale_value')) * sign);
  const tax = round2(numberValue(readCell(row, 'tax_amount')) * sign);
  const breakup = gstBreakup(gstin, state, tax);

  return {
    source_type: sourceType,
    supplier_name: String(readCell(row, 'sup_name') || '').trim(),
    gstin,
    order_id: String(readCell(row, 'sub_order_num') || '').trim(),
    order_date: formatDate(readCell(row, 'order_date')),
    return_date: formatDate(readCell(row, 'cancel_return_date')),
    manifest_date: formatDate(readCell(row, 'manifest_date')),
    hsn_code: String(readCell(row, 'hsn_code') || '').trim(),
    quantity: round2(numberValue(readCell(row, 'quantity')) * sign),
    gst_rate: round2(numberValue(readCell(row, 'gst_rate'))),
    taxable_value: taxable,
    tax_amount: tax,
    invoice_value: round2(numberValue(readCell(row, 'total_invoice_value')) * sign),
    taxable_shipping: round2(numberValue(readCell(row, 'taxable_shipping')) * sign),
    state,
    igst: breakup.igst,
    cgst: breakup.cgst,
    sgst: breakup.sgst,
    eco_tcs_gstin: String(readCell(row, 'eco_tcs_gstin') || '').trim().toUpperCase(),
    financial_year: String(readCell(row, 'financial_year') || '').trim(),
    month_number: String(readCell(row, 'month_number') || '').trim(),
    supplier_id: String(readCell(row, 'supplier_id') || '').trim(),
  };
};

const sumRows = (rows) => rows.reduce((acc, row) => {
  acc.count += 1;
  acc.quantity = round2(acc.quantity + numberValue(row.quantity));
  acc.taxable_value = round2(acc.taxable_value + numberValue(row.taxable_value));
  acc.tax_amount = round2(acc.tax_amount + numberValue(row.tax_amount));
  acc.invoice_value = round2(acc.invoice_value + numberValue(row.invoice_value));
  acc.taxable_shipping = round2(acc.taxable_shipping + numberValue(row.taxable_shipping));
  acc.igst = round2(acc.igst + numberValue(row.igst));
  acc.cgst = round2(acc.cgst + numberValue(row.cgst));
  acc.sgst = round2(acc.sgst + numberValue(row.sgst));
  return acc;
}, {
  count: 0,
  quantity: 0,
  taxable_value: 0,
  tax_amount: 0,
  invoice_value: 0,
  taxable_shipping: 0,
  igst: 0,
  cgst: 0,
  sgst: 0,
});

const groupRows = (rows, keys) => {
  const map = new Map();
  rows.forEach((row) => {
    const key = keys.map((name) => row[name] || '').join('||');
    if (!map.has(key)) {
      map.set(key, keys.reduce((acc, name) => ({ ...acc, [name]: row[name] || '' }), {}));
    }
    const current = map.get(key);
    current.count = (current.count || 0) + 1;
    current.taxable_value = round2(numberValue(current.taxable_value) + numberValue(row.taxable_value));
    current.tax_amount = round2(numberValue(current.tax_amount) + numberValue(row.tax_amount));
    current.invoice_value = round2(numberValue(current.invoice_value) + numberValue(row.invoice_value));
    current.igst = round2(numberValue(current.igst) + numberValue(row.igst));
    current.cgst = round2(numberValue(current.cgst) + numberValue(row.cgst));
    current.sgst = round2(numberValue(current.sgst) + numberValue(row.sgst));
  });
  return [...map.values()].sort((a, b) =>
    String(a.state || '').localeCompare(String(b.state || '')) ||
    Number(a.gst_rate || 0) - Number(b.gst_rate || 0)
  );
};

const toCsv = (rows) => {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers.join(','), ...rows.map((row) => headers.map((key) => escape(row[key])).join(','))].join('\r\n');
};

const createReports = (salesRows, returnRows) => {
  const combinedRows = [...salesRows, ...returnRows];
  const filingRows = groupRows(combinedRows, ['state', 'gst_rate']).map((row) => ({
    section: 'B2CS_ECOM_NET',
    place_of_supply: row.state,
    gst_rate: row.gst_rate,
    taxable_value: row.taxable_value,
    igst: row.igst,
    cgst: row.cgst,
    sgst: row.sgst,
    total_tax: row.tax_amount,
    invoice_value: row.invoice_value,
    row_count: row.count,
  }));
  const gstr3bRows = [
    { table: '3.1(a) Outward taxable supplies', ...sumRows(combinedRows) },
    { table: 'Sales only', ...sumRows(salesRows) },
    { table: 'Returns only', ...sumRows(returnRows) },
  ];

  return {
    summary: {
      sales: sumRows(salesRows),
      returns: sumRows(returnRows),
      net: sumRows(combinedRows),
      by_state: groupRows(combinedRows, ['state']),
      by_rate: groupRows(combinedRows, ['gst_rate']),
      filing_rows: filingRows,
    },
    rows: {
      sales: salesRows,
      returns: returnRows,
      combined: combinedRows,
    },
    exports: {
      tcs_sales_csv: toCsv(salesRows),
      tcs_return_csv: toCsv(returnRows),
      gst_filing_summary_csv: toCsv(filingRows),
      gstr3b_summary_csv: toCsv(gstr3bRows),
      full_net_data_csv: toCsv(combinedRows),
    },
  };
};

const parseGstBuffer = (buffer, filename = '') => {
  const lowerName = String(filename || '').toLowerCase();
  const entries = lowerName.endsWith('.zip') ? parseZipEntries(buffer) : { [filename]: buffer };
  const salesRows = [];
  const returnRows = [];

  Object.entries(entries).forEach(([name, data]) => {
    const lower = name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) return;
    const sourceType = lower.includes('return') || lower.includes('retun') ? 'return' : 'sale';
    const rows = workbookRows(data).map((row) => normalizeRow(row, sourceType)).filter((row) => row.order_id);
    if (sourceType === 'return') returnRows.push(...rows);
    else salesRows.push(...rows);
  });

  if (!salesRows.length && !returnRows.length) {
    throw new Error('No TCS sales or return rows found in file');
  }

  return createReports(salesRows, returnRows);
};

const uploadGstReport = async (req, res) => {
  try {
    const file = req.files?.file;
    if (!file) return res.status(400).json({ status: false, message: 'GST ZIP/XLSX file is required' });

    const report = parseGstBuffer(file.data, file.name);
    return res.json({
      status: true,
      message: `GST report ready: ${report.summary.sales.count} sales, ${report.summary.returns.count} returns`,
      file_name: file.name,
      ...report,
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const emptySummary = async (req, res) => {
  return res.json({
    total_taxable: 0,
    total_igst: 0,
    total_cgst: 0,
    total_sgst: 0,
    total_tax: 0,
    by_state: [],
    by_rate: [],
  });
};

module.exports = {
  uploadGstReport,
  emptySummary,
  parseGstBuffer,
};
