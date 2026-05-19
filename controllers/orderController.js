const XLSX = require('xlsx');
const pdfParse = require('pdf-parse');
const con = require('../config/database');
const { getHspDBName } = require('../function/dbFuncation');

const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const PLATFORMS = {
  '1': { slug: 'amazon', name: 'Amazon' },
  '2': { slug: 'meesho', name: 'Meesho' },
  '3': { slug: 'flipkart', name: 'Flipkart' },
  '5': { slug: 'shopsy', name: 'Shopsy' },
};

const allowedPlatformIds = (user) =>
  String(user?.platform_id || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

const tenantDbName = (req) => {
  if (!req.user?.prectice_id) throw new Error('prectice_id is required in token');
  return getHspDBName(req.user.prectice_id).replace(/\.$/, '');
};

const selectedPlatformId = (req) => {
  const requested = String(req.headers['x-platform-id'] || '').trim();
  const allowed = allowedPlatformIds(req.user);

  if (requested && allowed.includes(requested)) return requested;
  if (!requested && allowed.length > 0) return allowed[0];
  if (req.user?.role === 'admin' && requested) return requested;
  return null;
};

const orderTable = (req, platformId) => {
  const platform = PLATFORMS[platformId];
  if (!platform) throw new Error('Invalid platform selected');
  return `\`${tenantDbName(req)}\`.\`${platform.slug}_orders\``;
};

const productTable = (req) => `\`${tenantDbName(req)}\`.\`products\``;
const stockMovementTable = (req) => `\`${tenantDbName(req)}\`.\`inventory_stock_movement\``;
const productStockLinkTable = (req) => `\`${tenantDbName(req)}\`.\`product_stock_links\``;

const ensureOrderTable = async (req, platformId) => {
  await q(`CREATE DATABASE IF NOT EXISTS \`${tenantDbName(req)}\``);
  await q(`
    CREATE TABLE IF NOT EXISTS ${orderTable(req, platformId)} (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id bigint(20) UNSIGNED NOT NULL,
      platform_id varchar(20) NOT NULL,
      order_id varchar(191) NOT NULL,
      order_date datetime DEFAULT NULL,
      dispatch_date datetime DEFAULT NULL,
      payment_date datetime DEFAULT NULL,
      sale_amount decimal(12,2) NOT NULL DEFAULT 0,
      settlement_amount decimal(12,2) NOT NULL DEFAULT 0,
      claim_amount decimal(12,2) NOT NULL DEFAULT 0,
      claim_approved_amount decimal(12,2) NOT NULL DEFAULT 0,
      claim_status varchar(50) NOT NULL DEFAULT 'PENDING',
      claim_reason varchar(500) DEFAULT NULL,
      recovery_reason varchar(500) DEFAULT NULL,
      state varchar(100) DEFAULT NULL,
      order_status varchar(100) DEFAULT NULL,
      sku_id varchar(191) DEFAULT NULL,
      product_name varchar(500) DEFAULT NULL,
      quantity decimal(12,2) NOT NULL DEFAULT 1,
      payment_status varchar(100) DEFAULT NULL,
      transaction_id varchar(191) DEFAULT NULL,
      bank_statement_price decimal(12,2) NOT NULL DEFAULT 0,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_orders_user_platform_order (user_id, platform_id, order_id),
      KEY idx_orders_date (order_date),
      KEY idx_orders_search (order_id, sku_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);

  await ensureOrderColumns(req, platformId);
};

const ensureCatalogTables = async (req) => {
  await q(`CREATE DATABASE IF NOT EXISTS \`${tenantDbName(req)}\``);
  await q(`
    CREATE TABLE IF NOT EXISTS ${productTable(req)} (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id bigint(20) UNSIGNED NOT NULL,
      platform_id varchar(20) NOT NULL,
      sku varchar(191) NOT NULL,
      product_name varchar(500) NOT NULL,
      cost_price decimal(12,2) NOT NULL DEFAULT 0,
      current_stock decimal(12,2) NOT NULL DEFAULT 0,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_products_user_platform_sku (user_id, platform_id, sku),
      KEY idx_products_user_platform (user_id, platform_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ${stockMovementTable(req)} (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id bigint(20) UNSIGNED NOT NULL,
      platform_id varchar(20) NOT NULL,
      sku varchar(191) NOT NULL,
      qty decimal(12,2) NOT NULL DEFAULT 0,
      movement_type varchar(30) NOT NULL,
      note varchar(500) DEFAULT NULL,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_stock_movements_user_platform (user_id, platform_id),
      KEY idx_stock_movements_sku (sku)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ${productStockLinkTable(req)} (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id bigint(20) UNSIGNED NOT NULL,
      platform_id varchar(20) NOT NULL,
      parent_sku varchar(191) NOT NULL,
      component_sku varchar(191) NOT NULL,
      component_qty decimal(12,2) NOT NULL DEFAULT 1,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_product_stock_links (user_id, platform_id, parent_sku, component_sku),
      KEY idx_product_stock_links_parent (user_id, platform_id, parent_sku),
      KEY idx_product_stock_links_component (user_id, platform_id, component_sku)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);

  await ensureCatalogNumericColumns(req);
};

const ensureColumn = async (req, platformId, column, ddl) => {
  const dbName = tenantDbName(req);
  const rawTable = `${PLATFORMS[platformId].slug}_orders`;
  const rows = await q(
    `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?
      LIMIT 1`,
    [dbName, rawTable, column]
  );

  if (rows.length === 0) {
    await q(`ALTER TABLE ${orderTable(req, platformId)} ADD COLUMN ${ddl}`);
  }
};

const ensureDecimalColumn = async (req, tableName, columnName, precision = '12,2') => {
  const rows = await q(
    `SELECT data_type, numeric_scale
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?
      LIMIT 1`,
    [tenantDbName(req), tableName, columnName]
  );
  const column = rows[0];

  if (!column || (column.data_type === 'numeric' && Number(column.numeric_scale) === 2)) return;

  await q(
    `ALTER TABLE \`${tenantDbName(req)}\`.\`${tableName}\`
       ALTER COLUMN ${columnName} TYPE decimal(${precision})
       USING NULLIF(${columnName}::text, '')::decimal(${precision})`
  );
};

const ensureOrderNumericColumns = async (req, platformId) => {
  const tableName = `${PLATFORMS[platformId].slug}_orders`;
  await ensureDecimalColumn(req, tableName, 'sale_amount');
  await ensureDecimalColumn(req, tableName, 'settlement_amount');
  await ensureDecimalColumn(req, tableName, 'claim_amount');
  await ensureDecimalColumn(req, tableName, 'claim_approved_amount');
  await ensureDecimalColumn(req, tableName, 'bank_statement_price');
  await ensureDecimalColumn(req, tableName, 'quantity');
};

const ensureCatalogNumericColumns = async (req) => {
  await ensureDecimalColumn(req, 'products', 'current_stock');
  await ensureDecimalColumn(req, 'inventory_stock_movement', 'qty');
  await ensureDecimalColumn(req, 'product_stock_links', 'component_qty');
};

const ensureOrderColumns = async (req, platformId) => {
  await ensureColumn(req, platformId, 'dispatch_date', 'dispatch_date datetime DEFAULT NULL AFTER order_date');
  await ensureColumn(req, platformId, 'payment_date', 'payment_date datetime DEFAULT NULL AFTER dispatch_date');
  await ensureColumn(req, platformId, 'sale_amount', 'sale_amount decimal(12,2) NOT NULL DEFAULT 0 AFTER payment_date');
  await ensureColumn(req, platformId, 'settlement_amount', 'settlement_amount decimal(12,2) NOT NULL DEFAULT 0 AFTER sale_amount');
  await ensureColumn(req, platformId, 'claim_amount', 'claim_amount decimal(12,2) NOT NULL DEFAULT 0 AFTER settlement_amount');
  await ensureColumn(req, platformId, 'claim_approved_amount', 'claim_approved_amount decimal(12,2) NOT NULL DEFAULT 0 AFTER claim_amount');
  await ensureColumn(req, platformId, 'claim_status', "claim_status varchar(50) NOT NULL DEFAULT 'PENDING' AFTER claim_approved_amount");
  await ensureColumn(req, platformId, 'claim_reason', 'claim_reason varchar(500) DEFAULT NULL AFTER claim_amount');
  await ensureColumn(req, platformId, 'recovery_reason', 'recovery_reason varchar(500) DEFAULT NULL AFTER claim_reason');
  await ensureColumn(req, platformId, 'state', 'state varchar(100) DEFAULT NULL AFTER recovery_reason');
  await ensureColumn(req, platformId, 'order_status', 'order_status varchar(100) DEFAULT NULL AFTER state');
  await backfillColumn(req, platformId, 'state', 'customer_state');
  await backfillColumn(req, platformId, 'order_status', 'order_state');
  await ensureColumn(req, platformId, 'sku_id', 'sku_id varchar(191) DEFAULT NULL AFTER order_status');
  await ensureColumn(req, platformId, 'product_name', 'product_name varchar(500) DEFAULT NULL AFTER sku_id');
  await ensureColumn(req, platformId, 'quantity', 'quantity decimal(12,2) NOT NULL DEFAULT 1 AFTER product_name');
  await ensureColumn(req, platformId, 'payment_status', 'payment_status varchar(100) DEFAULT NULL AFTER quantity');
  await ensureColumn(req, platformId, 'transaction_id', 'transaction_id varchar(191) DEFAULT NULL AFTER payment_status');
  await ensureColumn(req, platformId, 'bank_statement_price', 'bank_statement_price decimal(12,2) NOT NULL DEFAULT 0 AFTER transaction_id');
  await ensureOrderNumericColumns(req, platformId);
};

const backfillColumn = async (req, platformId, targetColumn, sourceColumn) => {
  const dbName = tenantDbName(req);
  const rawTable = `${PLATFORMS[platformId].slug}_orders`;
  const rows = await q(
    `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?
      LIMIT 1`,
    [dbName, rawTable, sourceColumn]
  );

  if (rows.length > 0) {
    await q(`
      UPDATE ${orderTable(req, platformId)}
         SET ${targetColumn} = ${sourceColumn}
       WHERE (${targetColumn} IS NULL OR ${targetColumn} = '')
         AND ${sourceColumn} IS NOT NULL
         AND ${sourceColumn} <> ''
    `);
  }
};

const requirePlatform = (req, res) => {
  const platformId = selectedPlatformId(req);
  if (!platformId || !PLATFORMS[platformId]) {
    res.status(403).json({ status: false, message: 'Selected platform is not active for this account' });
    return null;
  }
  return platformId;
};

const normalizeHeader = (value) =>
  String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const readCell = (row, aliases) => {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const wanted = normalizeHeader(alias);
    const entry = entries.find(([key]) => normalizeHeader(key) === wanted);
    if (entry && entry[1] !== '') return entry[1];
  }
  return '';
};

const numberValue = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : fallback;
};

const dateValue = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatDateTime = (date) => {
  if (!date) return null;
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const workbook = (file) => XLSX.read(file.data, { type: 'buffer', cellDates: true, raw: false });

const sheetRows = (workbookData, wantedSheet = null) => {
  const sheetName = wantedSheet && workbookData.SheetNames.includes(wantedSheet)
    ? wantedSheet
    : workbookData.SheetNames.includes('Order Payments')
      ? 'Order Payments'
      : workbookData.SheetNames[0];
  const sheet = workbookData.Sheets[sheetName];
  const range = ['Order Payments', 'Ads Cost', 'Referral Payments', 'Compensation and Recovery'].includes(sheetName) ? 1 : 0;
  return XLSX.utils.sheet_to_json(sheet, { defval: '', range });
};

const workbookRows = (file, wantedSheet = null) => {
  return sheetRows(workbook(file), wantedSheet);
};

const normalizeGst = (value) => String(value || '').trim().toUpperCase();

const detectCompany = (text = '', filename = '') => {
  const haystack = `${filename} ${text}`.toLowerCase();
  if (haystack.includes('meesho') || haystack.includes('sub_order') || haystack.includes('purchase order no')) return 'Meesho';
  if (haystack.includes('flipkart')) return 'Flipkart';
  if (haystack.includes('amazon')) return 'Amazon';
  if (haystack.includes('shopsy')) return 'Shopsy';
  return 'Unknown';
};

const detectCompanyPlatformId = (company) => {
  const normalized = String(company || '').toLowerCase();
  return Object.entries(PLATFORMS).find(([, platform]) => platform.name.toLowerCase() === normalized)?.[0] || null;
};

const extractGst = (text = '') => {
  const matches = text.match(/[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]/gi) || [];
  return normalizeGst(matches[0] || '');
};

const cleanPdfText = (text = '') => String(text || '')
  .replace(/\r/g, '\n')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n');

const DELIVERY_COMPANIES = [
  'Shadowfax',
  'Delhivery',
  'Xpressbees',
  'Ecom Express',
  'Blue Dart',
  'Bluedart',
  'DTDC',
  'Ekart',
  'Valmo',
];

const extractDeliveryCompany = (text = '') => {
  const company = DELIVERY_COMPANIES.find((name) => {
    const pattern = name.replace(/\s+/g, '\\s+');
    return new RegExp(`\\b${pattern}\\b`, 'i').test(text);
  });
  return company || 'Unknown';
};

const parseSkuLine = (line = '') => {
  const compact = String(line || '').trim();
  if (!compact) return null;
  const orderMatch = compact.match(/(\d{12,}(?:_\d+)?)\s*$/);
  if (!orderMatch) return null;
  const orderId = orderMatch[1].replace(/_\d+$/, '');
  const beforeOrder = compact.slice(0, orderMatch.index).trim();
  const qtyMatch = beforeOrder.match(/(.+?)(?:Free Size|FreeSize|One Size|OneSize|XS|S|M|L|XL|XXL|XXXL)?\s*([1-9]\d*)[A-Za-z ]*$/i);
  if (!qtyMatch) return null;
  const sku = qtyMatch[1].trim();
  const qty = Math.max(numberValue(qtyMatch[2], 1), 1);
  if (!sku || sku.toLowerCase().includes('sku')) return null;
  return { order_id: orderId, sku, qty };
};

const parsePdfLabelRows = (text = '', filename = '') => {
  const cleaned = cleanPdfText(text);
  const company = detectCompany(cleaned, filename);
  const gst = extractGst(cleaned);
  const chunks = cleaned.split(/Customer Address/i).filter((chunk) => chunk.includes('Product Details') || chunk.includes('Purchase Order No'));
  const rows = [];
  const seen = new Set();

  for (const chunk of chunks) {
    const lines = chunk.split('\n').map((line) => line.trim()).filter(Boolean);
    const purchaseOrder = (chunk.match(/Purchase Order No\.\s*\n?\s*(\d{12,})/i) || [])[1] || '';
    const state = ((chunk.match(/Place of Supply:\s*([A-Za-z ]+)/i) || [])[1] || '').trim();
    const customerName = (lines[0] || '').replace(/[-,].*$/, '').trim();
    const deliveryCompany = extractDeliveryCompany(chunk);
    const headerIndex = lines.findIndex((line) => /SKU.*Qty.*Order No/i.test(line));
    const skuCandidate = headerIndex >= 0 ? lines[headerIndex + 1] : '';
    const parsed = parseSkuLine(skuCandidate);
    const orderId = parsed?.order_id || purchaseOrder;
    if (!parsed || !orderId) continue;

    const key = `${orderId}::${parsed.sku}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      order_id: orderId,
      sku: parsed.sku,
      qty: parsed.qty,
      customer_name: customerName,
      state,
      delivery_company: deliveryCompany,
    });
  }

  return { company, gst, rows };
};

const pdfPreviewResponse = (batch, rows) => {
  const skuSummary = Object.values(rows.reduce((acc, row) => {
    if (!acc[row.sku]) {
      acc[row.sku] = {
        sku: row.sku,
        order_count: 0,
        total_qty: 0,
        current_stock: row.current_stock,
        stock_after: row.stock_after,
        valid: true,
        error_message: '',
      };
    }
    acc[row.sku].order_count += 1;
    acc[row.sku].total_qty += Number(row.qty || 0);
    acc[row.sku].current_stock = row.current_stock;
    acc[row.sku].stock_after = row.stock_after;
    if (!Number(row.valid)) {
      acc[row.sku].valid = false;
      acc[row.sku].error_message = row.error_message || acc[row.sku].error_message;
    }
    return acc;
  }, {}));
  const deliverySummary = Object.values(rows.reduce((acc, row) => {
    const deliveryCompany = row.delivery_company || 'Unknown';
    if (!acc[deliveryCompany]) {
      acc[deliveryCompany] = { delivery_company: deliveryCompany, order_count: 0 };
    }
    acc[deliveryCompany].order_count += 1;
    return acc;
  }, {}));

  return {
    batch,
    rows,
    sku_summary: skuSummary,
    delivery_summary: deliverySummary,
    can_import: rows.length > 0 && rows.every((row) => Number(row.valid) === 1) && batch?.status === 'PREVIEW',
  };
};

const stockPlanForSkuQty = async (req, platformId, skuQty) => {
  const parentSkus = Object.keys(skuQty);
  if (parentSkus.length === 0) {
    return { availability: {}, componentNeeds: {}, products: new Map() };
  }

  const links = await q(
    `SELECT parent_sku, component_sku, component_qty
       FROM ${productStockLinkTable(req)}
      WHERE user_id = ? AND platform_id = ? AND parent_sku IN (${parentSkus.map(() => '?').join(',')})`,
    [req.user.id, platformId, ...parentSkus]
  );
  const linkMap = links.reduce((acc, link) => {
    if (!acc[link.parent_sku]) acc[link.parent_sku] = [];
    acc[link.parent_sku].push({
      component_sku: link.component_sku,
      component_qty: Math.max(numberValue(link.component_qty, 1), 1),
    });
    return acc;
  }, {});

  const stockSkus = new Set(parentSkus);
  links.forEach((link) => stockSkus.add(link.component_sku));
  const allSkus = [...stockSkus];
  const products = await q(
    `SELECT sku, product_name, cost_price, current_stock
       FROM ${productTable(req)}
      WHERE user_id = ? AND platform_id = ? AND sku IN (${allSkus.map(() => '?').join(',')})`,
    [req.user.id, platformId, ...allSkus]
  );
  const productMap = new Map(products.map((product) => [product.sku, product]));
  const availability = {};
  const componentNeeds = {};

  for (const sku of parentSkus) {
    const totalQty = Number(skuQty[sku] || 0);
    const components = linkMap[sku] || [];
    if (components.length === 0) {
      const product = productMap.get(sku);
      const currentStock = product ? Number(product.current_stock || 0) : null;
      availability[sku] = {
        current_stock: currentStock,
        stock_after: currentStock === null ? null : currentStock - totalQty,
        valid: !!product && currentStock >= totalQty,
        error_message: !product ? 'SKU not found in inventory' : currentStock < totalQty ? 'Insufficient stock' : '',
        stock_components: [],
      };
      if (product) componentNeeds[sku] = (componentNeeds[sku] || 0) + totalQty;
      continue;
    }

    let currentStock = Infinity;
    let valid = true;
    let errorMessage = '';
    for (const component of components) {
      const product = productMap.get(component.component_sku);
      if (!product) {
        valid = false;
        errorMessage = `Component SKU not found: ${component.component_sku}`;
        currentStock = null;
        break;
      }
      const componentAvailable = Math.floor(Number(product.current_stock || 0) / component.component_qty);
      currentStock = Math.min(currentStock, componentAvailable);
      componentNeeds[component.component_sku] = (componentNeeds[component.component_sku] || 0) + (totalQty * component.component_qty);
    }

    if (currentStock !== null && currentStock !== Infinity && currentStock < totalQty) {
      valid = false;
      errorMessage = 'Insufficient component stock';
    }

    availability[sku] = {
      current_stock: currentStock === Infinity ? null : currentStock,
      stock_after: currentStock === null || currentStock === Infinity ? null : currentStock - totalQty,
      valid,
      error_message: errorMessage,
      stock_components: components,
    };
  }

  return { availability, componentNeeds, products: productMap };
};

const rowToOrder = (row) => {
  const orderId = String(readCell(row, [
    'Sub Order No',
    'Order ID',
    'Order Id',
    'order_id',
  ]) || '').trim();

  const productName = String(readCell(row, ['Product Name', 'product_name']) || '').trim();
  const sku = String(readCell(row, ['Supplier SKU', 'SKU', 'sku_id']) || '').trim();
  const orderStatus = String(readCell(row, [
    'Live Order Status',
    'Reason for Credit Entry',
    'Order Status',
    'order_status',
    'order_state',
  ]) || '').trim();

  if (!orderId || orderId.toLowerCase() === 'sub order no') return null;

  return {
    order_id: orderId,
    order_date: formatDateTime(dateValue(readCell(row, ['Order Date', 'order_date']))),
    dispatch_date: formatDateTime(dateValue(readCell(row, ['Dispatch Date', 'dispatch_date']))),
    payment_date: formatDateTime(dateValue(readCell(row, ['Payment Date', 'payment_date']))),
    sale_amount: numberValue(readCell(row, [
      'Supplier Discounted Price (Incl GST and Commision)',
      'Supplier Listed Price (Incl. GST + Commission)',
      'Total Sale Amount (Incl. Shipping & GST)',
      'Listing Price (Incl. taxes)',
      'sale_amount',
    ]), 0),
    settlement_amount: numberValue(readCell(row, ['Final Settlement Amount', 'settlement_amount']), 0),
    claim_amount: numberValue(readCell(row, ['Claims', 'Compensation']), 0),
    claim_reason: String(readCell(row, ['Claims Reason', 'Compensation Reason']) || '').trim(),
    recovery_reason: String(readCell(row, ['Recovery Reason']) || '').trim(),
    state: String(readCell(row, ['State', 'Customer State', 'Buyer State']) || '').trim(),
    order_status: orderStatus,
    sku_id: sku,
    product_name: productName,
    quantity: numberValue(readCell(row, ['Quantity', 'Qty']), 1),
    payment_status: String(readCell(row, ['Payment Status']) || 'UPCOMING').trim(),
    transaction_id: String(readCell(row, ['Transaction ID', 'Transaction Id', 'transaction_id']) || '').trim(),
    bank_statement_price: numberValue(readCell(row, ['Final Settlement Amount']), 0),
  };
};

const rowToPayment = (row) => {
  const orderId = String(readCell(row, [
    'Sub Order No',
    'Order ID',
    'Order Id',
    'order_id',
  ]) || '').trim();

  if (!orderId || orderId.toLowerCase() === 'sub order no') return null;

  const finalSettlementAmount = numberValue(readCell(row, ['Final Settlement Amount']), 0);
  const claims = numberValue(readCell(row, ['Claims']), 0);
  const claimReason = String(readCell(row, ['Claims Reason']) || '').trim();
  const recoveryReason = String(readCell(row, ['Recovery Reason']) || '').trim();
  const paymentDate = readCell(row, ['Payment Date', 'Transaction Date', 'Date']);
  const transactionId = String(readCell(row, ['Transaction ID', 'Transaction Id', 'transaction_id']) || '').trim();

  return {
    order_id: orderId,
    dispatch_date: formatDateTime(dateValue(readCell(row, ['Dispatch Date', 'dispatch_date']))),
    payment_date: formatDateTime(dateValue(paymentDate)),
    settlement_amount: finalSettlementAmount,
    transaction_id: transactionId,
    bank_statement_price: finalSettlementAmount,
    claim_amount: claims,
    claim_reason: claimReason,
    recovery_reason: recoveryReason,
    order_status: String(readCell(row, ['Live Order Status', 'Order Status', 'Reason for Credit Entry']) || '').trim(),
    payment_status: paymentDate || transactionId || finalSettlementAmount !== 0 ? 'PAID' : 'PENDING',
  };
};

const upsertOrder = async (req, platformId, order) => {
  const existingRows = await q(
    `SELECT id
       FROM ${orderTable(req, platformId)}
      WHERE user_id = ? AND platform_id = ? AND order_id = ?
      ORDER BY id ASC
      LIMIT 1`,
    [req.user.id, platformId, order.order_id]
  );

  if (existingRows.length > 0) {
    await q(
      `UPDATE ${orderTable(req, platformId)}
          SET order_date = COALESCE(?, order_date),
              dispatch_date = COALESCE(?, dispatch_date),
              payment_date = COALESCE(?, payment_date),
              sale_amount = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE sale_amount END,
              settlement_amount = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE settlement_amount END,
              claim_amount = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE claim_amount END,
              claim_reason = COALESCE(NULLIF(?, ''), claim_reason),
              recovery_reason = COALESCE(NULLIF(?, ''), recovery_reason),
              state = COALESCE(NULLIF(?, ''), state),
              order_status = COALESCE(NULLIF(?, ''), order_status),
              sku_id = COALESCE(NULLIF(?, ''), sku_id),
              product_name = COALESCE(NULLIF(?, ''), product_name),
              quantity = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE quantity END,
              payment_status = COALESCE(NULLIF(?, ''), payment_status),
              transaction_id = COALESCE(NULLIF(?, ''), transaction_id),
              bank_statement_price = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE bank_statement_price END,
              updatedate = NOW()
        WHERE id = ?`,
      [
        order.order_date,
        order.dispatch_date,
        order.payment_date,
        order.sale_amount,
        order.sale_amount,
        order.settlement_amount,
        order.settlement_amount,
        order.claim_amount,
        order.claim_amount,
        order.claim_reason,
        order.recovery_reason,
        order.state,
        order.order_status,
        order.sku_id,
        order.product_name,
        order.quantity,
        order.quantity,
        order.payment_status,
        order.transaction_id,
        order.bank_statement_price,
        order.bank_statement_price,
        existingRows[0].id,
      ]
    );
    return 'updated';
  }

  await q(
    `INSERT INTO ${orderTable(req, platformId)}
      (user_id, platform_id, order_id, order_date, dispatch_date, payment_date,
       sale_amount, settlement_amount, claim_amount, claim_reason, recovery_reason, state,
       order_status, sku_id, product_name, quantity, payment_status,
       transaction_id, bank_statement_price,
       createdate, updatedate)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [
      req.user.id,
      platformId,
      order.order_id,
      order.order_date,
      order.dispatch_date,
      order.payment_date,
      order.sale_amount,
      order.settlement_amount,
      order.claim_amount,
      order.claim_reason,
      order.recovery_reason,
      order.state,
      order.order_status,
      order.sku_id,
      order.product_name,
      order.quantity,
      order.payment_status,
      order.transaction_id,
      order.bank_statement_price,
    ]
  );
  return 'inserted';
};

const cleanupDuplicateOrders = async (req, platformId) => {
  const result = await q(
    `DELETE FROM ${orderTable(req, platformId)} AS duplicate_order
      USING ${orderTable(req, platformId)} AS keep_order
      WHERE keep_order.user_id = duplicate_order.user_id
        AND keep_order.platform_id = duplicate_order.platform_id
        AND keep_order.order_id = duplicate_order.order_id
        AND keep_order.id < duplicate_order.id
        AND duplicate_order.user_id = ?
        AND duplicate_order.platform_id = ?`,
    [req.user.id, platformId]
  );

  return result?.affectedRows || 0;
};

const applyPaymentToOrder = async (req, platformId, payment) => {
  await ensureOrderNumericColumns(req, platformId);

  const rows = await q(
    `SELECT id
       FROM ${orderTable(req, platformId)}
      WHERE user_id = ? AND platform_id = ? AND order_id = ?
      LIMIT 1`,
    [req.user.id, platformId, payment.order_id]
  );

  if (rows.length === 0) return false;

  await q(
    `UPDATE ${orderTable(req, platformId)}
        SET payment_date = COALESCE(?, payment_date),
            dispatch_date = COALESCE(?, dispatch_date),
            transaction_id = COALESCE(NULLIF(?, ''), transaction_id),
            settlement_amount = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE settlement_amount END,
            claim_amount = CASE WHEN CAST(? AS decimal(12,2)) <> 0 THEN CAST(? AS decimal(12,2)) ELSE claim_amount END,
            claim_reason = COALESCE(NULLIF(?, ''), claim_reason),
            recovery_reason = COALESCE(NULLIF(?, ''), recovery_reason),
            order_status = COALESCE(NULLIF(?, ''), order_status),
            bank_statement_price = CAST(? AS decimal(12,2)),
            payment_status = COALESCE(NULLIF(?, ''), payment_status),
            updatedate = NOW()
      WHERE id = ?`,
    [
      payment.payment_date,
      payment.dispatch_date,
      payment.transaction_id,
      payment.bank_statement_price,
      payment.bank_statement_price,
      payment.claim_amount,
      payment.claim_amount,
      payment.claim_reason,
      payment.recovery_reason,
      payment.order_status,
      payment.bank_statement_price,
      payment.payment_status,
      rows[0].id,
    ]
  );

  return true;
};

const listOrders = async (req, res) => {
  try {
    const platformId = requirePlatform(req, res);
    if (!platformId) return;
    await ensureOrderTable(req, platformId);

    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 25), 1), 100);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const month = String(req.query.month || '').trim();
    const status = String(req.query.status || '').trim();
    const paymentStatus = String(req.query.payment_status || '').trim().toUpperCase();
    const claimStatus = String(req.query.claim_status || '').trim().toUpperCase();

    const where = ['user_id = ?', 'platform_id = ?'];
    const params = [req.user.id, platformId];
    const summaryWhere = ['user_id = ?', 'platform_id = ?'];
    const summaryParams = [req.user.id, platformId];

    if (month) {
      where.push('DATE_FORMAT(order_date, "%Y-%m") = ?');
      params.push(month);
      summaryWhere.push('DATE_FORMAT(order_date, "%Y-%m") = ?');
      summaryParams.push(month);
    }
    if (status) {
      where.push('order_status = ?');
      params.push(status);
    }
    if (paymentStatus === 'PAID') {
      where.push('UPPER(payment_status) = ?');
      params.push('PAID');
      where.push("UPPER(COALESCE(order_status, '')) NOT IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')");
    }
    if (paymentStatus === 'UPCOMING') {
      where.push("(payment_status IS NULL OR payment_status = '' OR UPPER(payment_status) IN ('UPCOMING', 'PENDING'))");
      where.push("UPPER(COALESCE(order_status, '')) NOT IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')");
    }
    if (claimStatus === 'APPROVED') {
      where.push("UPPER(COALESCE(claim_status, 'PENDING')) = 'APPROVED'");
    }
    if (claimStatus === 'PENDING') {
      where.push("(claim_amount > 0 AND UPPER(COALESCE(claim_status, 'PENDING')) <> 'APPROVED')");
    }
    if (claimStatus === 'HAS_CLAIM') {
      where.push('claim_amount > 0');
    }
    if (search) {
      where.push('(order_id LIKE ? OR sku_id LIKE ? OR product_name LIKE ? OR state LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      summaryWhere.push('(order_id LIKE ? OR sku_id LIKE ? OR product_name LIKE ? OR state LIKE ?)');
      summaryParams.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }

    const whereSql = where.join(' AND ');
    const summaryWhereSql = summaryWhere.join(' AND ');
    const [countRows, summaryRows, rows] = await Promise.all([
      q(`SELECT COUNT(*) AS total FROM ${orderTable(req, platformId)} WHERE ${whereSql}`, params),
      q(
        `SELECT
           COUNT(*) AS total_orders,
           SUM(CASE WHEN UPPER(COALESCE(order_status, '')) IN ('CANCELLED', 'CANCEL') THEN 1 ELSE 0 END) AS cancelled_orders,
           SUM(CASE WHEN UPPER(COALESCE(order_status, '')) IN ('RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS return_orders,
           SUM(CASE WHEN UPPER(COALESCE(order_status, '')) = 'RTO' THEN 1 ELSE 0 END) AS rto_orders,
           SUM(CASE
             WHEN UPPER(COALESCE(payment_status, '')) = 'PAID'
              AND UPPER(COALESCE(order_status, '')) NOT IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')
             THEN 1 ELSE 0
           END) AS paid_orders,
           SUM(CASE
             WHEN (payment_status IS NULL OR payment_status = '' OR UPPER(payment_status) IN ('UPCOMING', 'PENDING'))
              AND UPPER(COALESCE(order_status, '')) NOT IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')
             THEN 1 ELSE 0
           END) AS upcoming_payment_orders
         FROM ${orderTable(req, platformId)}
         WHERE ${summaryWhereSql}`,
        summaryParams
      ),
      q(
        `SELECT id, order_id, order_date, dispatch_date, payment_date,
                sale_amount, settlement_amount, claim_amount, claim_approved_amount, claim_status, claim_reason, recovery_reason,
                state, order_status, sku_id, product_name, quantity,
                payment_status, transaction_id, bank_statement_price,
                platform_id, createdate, updatedate
           FROM ${orderTable(req, platformId)}
          WHERE ${whereSql}
          ORDER BY order_date DESC, id DESC
          LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);

    return res.json({
      data: rows,
      summary: summaryRows[0] || {},
      pagination: {
        page,
        limit,
        total: countRows[0]?.total || 0,
        total_pages: Math.ceil((countRows[0]?.total || 0) / limit),
      },
    });
  } catch (err) {
    console.error('[listOrders]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const bulkUploadOrders = async (req, res) => {
  try {
    const platformId = requirePlatform(req, res);
    if (!platformId) return;
    await ensureOrderTable(req, platformId);

    const file = req.files?.file;
    if (!file) {
      return res.status(400).json({ status: false, message: 'file is required' });
    }

    const rows = workbookRows(file);
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const seenOrders = new Set();

    for (const row of rows) {
      const order = rowToOrder(row);
      if (!order) {
        skipped += 1;
        continue;
      }
      if (seenOrders.has(order.order_id)) {
        skipped += 1;
        continue;
      }
      seenOrders.add(order.order_id);
      const result = await upsertOrder(req, platformId, order);
      if (result === 'updated') updated += 1;
      else imported += 1;
    }

    const duplicatesDeleted = await cleanupDuplicateOrders(req, platformId);
    const duplicateText = duplicatesDeleted ? `, removed ${duplicatesDeleted} duplicate rows` : '';

    return res.json({
      status: true,
      message: `Imported ${imported} new orders, updated ${updated} existing orders${duplicateText}`,
      imported,
      updated,
      skipped,
      duplicates_deleted: duplicatesDeleted,
      platform: PLATFORMS[platformId].name,
    });
  } catch (err) {
    console.error('[bulkUploadOrders]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const bulkUploadPayments = async (req, res) => {
  try {
    const platformId = requirePlatform(req, res);
    if (!platformId) return;
    await ensureOrderTable(req, platformId);

    const file = req.files?.file;
    if (!file) {
      return res.status(400).json({ status: false, message: 'file is required' });
    }

    const rows = workbookRows(file, 'Order Payments');
    let matched = 0;
    let unmatched = 0;
    let skipped = 0;

    for (const row of rows) {
      const payment = rowToPayment(row);
      if (!payment) {
        skipped += 1;
        continue;
      }

      payment.source_file = file.name || '';
      const didMatch = await applyPaymentToOrder(req, platformId, payment);
      if (didMatch) {
        matched += 1;
      } else {
        unmatched += 1;
      }
    }

    return res.json({
      status: true,
      message: `Matched ${matched} payments`,
      matched,
      unmatched,
      skipped,
      platform: PLATFORMS[platformId].name,
    });
  } catch (err) {
    console.error('[bulkUploadPayments]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteOrdersByMonth = async (req, res) => {
  try {
    const platformId = requirePlatform(req, res);
    if (!platformId) return;
    await ensureOrderTable(req, platformId);

    const month = String(req.query.month || req.body?.month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ status: false, message: 'Valid month YYYY-MM is required' });
    }

    const result = await q(
      `DELETE FROM ${orderTable(req, platformId)}
        WHERE user_id = ? AND platform_id = ? AND DATE_FORMAT(order_date, "%Y-%m") = ?`,
      [req.user.id, platformId, month]
    );

    const deleted = result?.affectedRows || 0;
    return res.json({
      status: true,
      message: `Deleted ${deleted} orders for ${month}`,
      deleted,
      month,
      platform: PLATFORMS[platformId].name,
    });
  } catch (err) {
    console.error('[deleteOrdersByMonth]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const approveClaim = async (req, res) => {
  try {
    const platformId = requirePlatform(req, res);
    if (!platformId) return;
    await ensureOrderTable(req, platformId);

    const orderId = Number(req.params.id || 0);
    const approvedAmount = numberValue(req.body?.approved_amount, 0);

    if (!orderId) {
      return res.status(400).json({ status: false, message: 'order id is required' });
    }

    const rows = await q(
      `SELECT claim_amount
         FROM ${orderTable(req, platformId)}
        WHERE id = ? AND user_id = ? AND platform_id = ?
        LIMIT 1`,
      [orderId, req.user.id, platformId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'Order not found' });
    }

    const finalAmount = approvedAmount || Number(rows[0].claim_amount || 0);

    await q(
      `UPDATE ${orderTable(req, platformId)}
          SET claim_approved_amount = ?,
              claim_status = 'APPROVED',
              updatedate = NOW()
        WHERE id = ? AND user_id = ? AND platform_id = ?`,
      [finalAmount, orderId, req.user.id, platformId]
    );

    return res.json({
      status: true,
      message: `Claim approved for ${finalAmount}`,
      approved_amount: finalAmount,
    });
  } catch (err) {
    console.error('[approveClaim]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const previewPdfOrders = async (req, res) => {
  try {
    let platformId = requirePlatform(req, res);
    if (!platformId) return;
    await ensureOrderTable(req, platformId);
    await ensureCatalogTables(req);

    const file = req.files?.file;
    if (!file) return res.status(400).json({ status: false, message: 'PDF file is required' });
    if (!String(file.name || '').toLowerCase().endsWith('.pdf')) {
      return res.status(400).json({ status: false, message: 'Only PDF files are supported' });
    }

    const parsedPdf = await pdfParse(file.data);
    const text = cleanPdfText(parsedPdf.text || '');
    if (text.trim().length < 50) {
      return res.status(400).json({ status: false, message: 'Text PDF required. Scanned/image PDF is not supported yet.' });
    }

    const parsed = parsePdfLabelRows(text, file.name);
    const userGst = normalizeGst(req.user?.gst_id);
    if (!userGst) {
      return res.status(400).json({ status: false, message: 'Add GST number in Account before uploading PDF labels' });
    }
    if (!parsed.gst) {
      return res.status(400).json({ status: false, message: 'GST number not found in PDF' });
    }
    if (parsed.gst !== userGst) {
      return res.status(400).json({ status: false, message: `GST mismatch. PDF GST ${parsed.gst} does not match account GST ${userGst}` });
    }
    if (parsed.rows.length === 0) {
      return res.status(400).json({ status: false, message: 'No order/SKU rows could be extracted from this PDF' });
    }

    const detectedPlatformId = detectCompanyPlatformId(parsed.company);
    if (detectedPlatformId && allowedPlatformIds(req.user).includes(detectedPlatformId)) {
      platformId = detectedPlatformId;
      await ensureOrderTable(req, platformId);
    }

    const skuQty = parsed.rows.reduce((acc, row) => {
      acc[row.sku] = (acc[row.sku] || 0) + Number(row.qty || 0);
      return acc;
    }, {});
    const skus = Object.keys(skuQty);
    const stockPlan = await stockPlanForSkuQty(req, platformId, skuQty);
    const validatedRows = parsed.rows.map((row) => {
      const availability = stockPlan.availability[row.sku] || {
        current_stock: null,
        stock_after: null,
        valid: false,
        error_message: 'SKU not found in inventory',
        stock_components: [],
      };

      return {
        ...row,
        current_stock: availability.current_stock,
        stock_after: availability.stock_after,
        valid: availability.valid,
        error_message: availability.error_message,
        stock_components: availability.stock_components,
      };
    });
    const invalidCount = validatedRows.filter((row) => !row.valid).length;
    const batch = {
      platform_id: platformId,
      filename: file.name,
      detected_company: parsed.company,
      extracted_gst: parsed.gst,
      order_count: parsed.rows.length,
      sku_count: skus.length,
      invalid_count: invalidCount,
      status: 'PREVIEW',
    };

    return res.json({
      status: true,
      message: invalidCount ? `PDF parsed with ${invalidCount} stock issue(s)` : `PDF parsed: ${parsed.rows.length} orders ready`,
      ...pdfPreviewResponse(batch, validatedRows),
    });
  } catch (err) {
    console.error('[previewPdfOrders]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const importPdfOrders = async (req, res) => {
  try {
    const batch = req.body?.batch || {};
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) return res.status(400).json({ status: false, message: 'Preview rows are required' });
    await ensureCatalogTables(req);

    const platformId = String(batch.platform_id || selectedPlatformId(req) || '');
    if (!platformId || !PLATFORMS[platformId] || !allowedPlatformIds(req.user).includes(platformId)) {
      return res.status(403).json({ status: false, message: 'Selected platform is not active for this account' });
    }
    await ensureOrderTable(req, platformId);

    const sanitizedRows = rows.map((row) => ({
      order_id: String(row.order_id || '').trim(),
      sku: String(row.sku || '').trim(),
      qty: Math.max(numberValue(row.qty, 1), 1),
      state: String(row.state || '').trim(),
    })).filter((row) => row.order_id && row.sku);
    if (sanitizedRows.length === 0) {
      return res.status(400).json({ status: false, message: 'No valid PDF rows found for import' });
    }

    const skuQty = sanitizedRows.reduce((acc, row) => {
      acc[row.sku] = (acc[row.sku] || 0) + Number(row.qty || 0);
      return acc;
    }, {});
    const stockPlan = await stockPlanForSkuQty(req, platformId, skuQty);
    for (const [sku, qty] of Object.entries(skuQty)) {
      const availability = stockPlan.availability[sku];
      if (!availability?.valid) {
        return res.status(400).json({ status: false, message: availability?.error_message || `Insufficient stock for SKU ${sku}` });
      }
    }

    let inserted = 0;
    let updated = 0;
    let stockReduced = 0;
    const stockByParentSku = {};

    for (const row of sanitizedRows) {
      const existing = await q(
        `SELECT id FROM ${orderTable(req, platformId)}
          WHERE user_id = ? AND platform_id = ? AND order_id = ?
          LIMIT 1`,
        [req.user.id, platformId, row.order_id]
      );
      const result = await upsertOrder(req, platformId, {
        order_id: row.order_id,
        order_date: null,
        dispatch_date: null,
        payment_date: null,
        sale_amount: 0,
        settlement_amount: 0,
        claim_amount: 0,
        claim_reason: '',
        recovery_reason: '',
        state: row.state || '',
        order_status: 'LABEL_UPLOADED',
        sku_id: row.sku,
        product_name: row.sku,
        quantity: Number(row.qty || 1),
        payment_status: 'UPCOMING',
        transaction_id: '',
        bank_statement_price: 0,
      });
      if (result === 'updated') updated += 1;
      else inserted += 1;
      if (existing.length === 0) {
        stockByParentSku[row.sku] = (stockByParentSku[row.sku] || 0) + Number(row.qty || 0);
      }
    }

    const reducePlan = await stockPlanForSkuQty(req, platformId, stockByParentSku);
    const stockBySku = reducePlan.componentNeeds;
    for (const [sku, qty] of Object.entries(stockBySku)) {
      if (!qty) continue;
      await q(
        `UPDATE ${productTable(req)}
            SET current_stock = current_stock - ?, updatedate = NOW()
          WHERE user_id = ? AND platform_id = ? AND sku = ?`,
        [qty, req.user.id, platformId, sku]
      );
      await q(
        `INSERT INTO ${stockMovementTable(req)}
          (user_id, platform_id, sku, qty, movement_type, note, createdate)
         VALUES (?, ?, ?, ?, 'out', ?, NOW())`,
        [req.user.id, platformId, sku, qty, `PDF label import: ${batch.filename || 'uploaded PDF'}`]
      );
      stockReduced += qty;
    }

    return res.json({
      status: true,
      message: `Imported ${inserted} new orders, updated ${updated} orders, reduced ${stockReduced} stock`,
      inserted,
      updated,
      stock_reduced: stockReduced,
    });
  } catch (err) {
    console.error('[importPdfOrders]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = {
  listOrders,
  bulkUploadOrders,
  bulkUploadPayments,
  deleteOrdersByMonth,
  approveClaim,
  previewPdfOrders,
  importPdfOrders,
};
