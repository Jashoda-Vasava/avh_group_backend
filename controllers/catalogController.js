const XLSX = require('xlsx');
const con = require('../config/database');
const { getHspDBName } = require('../function/dbFuncation');

const PRODUCTS_TABLE = 'products';
const STOCK_MOVEMENTS_TABLE = 'inventory_stock_movement';
const STOCK_LINKS_TABLE = 'product_stock_links';

const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const tenantDb = (req) => {
  const precticeId = req.user?.prectice_id;

  if (!precticeId) {
    throw new Error('prectice_id is required in token');
  }

  return getHspDBName(precticeId);
};

const tenantDbName = (req) => tenantDb(req).replace(/\.$/, '');
const table = (req, name) => `\`${tenantDbName(req)}\`.\`${name}\``;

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
    `ALTER TABLE ${table(req, tableName)}
       ALTER COLUMN ${columnName} TYPE decimal(${precision})
       USING NULLIF(${columnName}::text, '')::decimal(${precision})`
  );
};

const ensureCatalogNumericColumns = async (req) => {
  await ensureDecimalColumn(req, PRODUCTS_TABLE, 'current_stock');
  await ensureDecimalColumn(req, STOCK_MOVEMENTS_TABLE, 'qty');
  await ensureDecimalColumn(req, STOCK_LINKS_TABLE, 'component_qty');
};

const ensureCatalogTables = async (req) => {
  await q(`CREATE DATABASE IF NOT EXISTS \`${tenantDbName(req)}\``);

  await q(`
    CREATE TABLE IF NOT EXISTS ${table(req, PRODUCTS_TABLE)} (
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
    CREATE TABLE IF NOT EXISTS ${table(req, STOCK_MOVEMENTS_TABLE)} (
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
    CREATE TABLE IF NOT EXISTS ${table(req, STOCK_LINKS_TABLE)} (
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

const allowedPlatformIds = (user) =>
  String(user?.platform_id || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

const platformIdFromReq = (req) => {
  const requested = String(req.headers['x-platform-id'] || '').trim();
  const allowed = allowedPlatformIds(req.user);

  if (requested && allowed.includes(requested)) return requested;
  if (!requested && allowed.length > 0) return allowed[0];
  if (req.user?.role === 'admin' && requested) return requested;

  return null;
};

const requirePlatform = (req, res) => {
  const platformId = platformIdFromReq(req);

  if (!platformId) {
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

const parseWorkbookRows = (file) => {
  const workbook = XLSX.read(file.data, {
    type: 'buffer',
    cellDates: false,
    raw: false,
  });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { defval: '' });
};

const rowToProduct = (row) => {
  const sku = String(readCell(row, [
    'STYLE ID',
    'SKU',
    'Product ID/Style ID',
    'Style',
    'style_id',
  ]) || '').trim();

  const productName = String(readCell(row, [
    'PRODUCT NAME',
    'Product Name',
    'product_name',
    'Name',
  ]) || '').trim();

  const stockRaw = readCell(row, [
    'YOUR STOCK COUNT',
    'CURRENT SYSTEM STOCK COUNT',
    'STOCK',
    'SYSTEM STOCK COUNT',
    'Stock Count',
    'Current Stock',
    'current_stock',
    'stock',
  ]);

  const systemStockRaw = readCell(row, ['CURRENT SYSTEM STOCK COUNT', 'SYSTEM STOCK COUNT']);
  const stock = numberValue(stockRaw, numberValue(systemStockRaw, 0));

  const costPrice = numberValue(readCell(row, [
    'COST PRICE',
    'Cost Price',
    'PRODUCT COST',
    'Product Cost',
    'cost_price',
    'Cost',
  ]), 0);

  if (!sku || !productName || productName.toLowerCase() === 'product name') {
    return null;
  }

  return { sku, product_name: productName, cost_price: costPrice, current_stock: stock };
};

const productExportRows = (rows) => rows.map((product) => ({
  SKU: product.sku,
  'Product Name': product.product_name || product.name || '',
  'Cost Price': Number(product.cost_price || 0),
  Stock: Number(product.current_stock || 0),
}));

const parseComponents = (value) => {
  if (Array.isArray(value)) {
    return value
      .map((item) => ({
        component_sku: String(item.component_sku || item.sku || '').trim(),
        component_qty: Math.max(numberValue(item.component_qty ?? item.qty, 1), 1),
      }))
      .filter((item) => item.component_sku);
  }

  return String(value || '')
    .split(/[\n,]+/)
    .map((part) => {
      const [sku, qty] = part.split(':');
      return {
        component_sku: String(sku || '').trim(),
        component_qty: Math.max(numberValue(qty, 1), 1),
      };
    })
    .filter((item) => item.component_sku);
};

const upsertProduct = async ({ req, userId, platformId, product, movementType = 'bulk_update', note = null }) => {
  await q(
    `INSERT INTO ${table(req, PRODUCTS_TABLE)}
      (user_id, platform_id, sku, product_name, cost_price, current_stock, createdate, updatedate)
     VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())
     ON CONFLICT (user_id, platform_id, sku) DO UPDATE SET
      product_name = EXCLUDED.product_name,
      cost_price = EXCLUDED.cost_price,
      current_stock = EXCLUDED.current_stock,
      updatedate = NOW()`,
    [
      userId,
      platformId,
      product.sku,
      product.product_name,
      product.cost_price,
      product.current_stock,
    ]
  );

  await q(
    `INSERT INTO ${table(req, STOCK_MOVEMENTS_TABLE)}
      (user_id, platform_id, sku, qty, movement_type, note, createdate)
     VALUES (?, ?, ?, ?, ?, ?, NOW())`,
    [userId, platformId, product.sku, product.current_stock, movementType, note]
  );
};

const exportProducts = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const rows = await q(
      `SELECT sku, product_name, cost_price, current_stock
         FROM ${table(req, PRODUCTS_TABLE)}
        WHERE user_id = ? AND platform_id = ?
        ORDER BY product_name ASC, sku ASC`,
      [req.user.id, platformId]
    );

    const sheet = XLSX.utils.json_to_sheet(productExportRows(rows));
    sheet['!cols'] = [
      { wch: 28 },
      { wch: 46 },
      { wch: 14 },
      { wch: 12 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Stock Update');
    const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="product-stock-update.xlsx"');
    return res.send(buffer);
  } catch (err) {
    console.error('[exportProducts]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const listProducts = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 25), 1), 100);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const filter = String(req.query.filter || '').trim();
    const where = ['user_id = ?', 'platform_id = ?'];
    const params = [req.user.id, platformId];

    if (search) {
      where.push('(sku LIKE ? OR product_name LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (filter === 'stock_zero') {
      where.push('current_stock = 0');
    }
    if (filter === 'cost_zero') {
      where.push('cost_price = 0');
    }

    const whereSql = where.join(' AND ');
    const [countRows, totalsRows, rows] = await Promise.all([
      q(`SELECT COUNT(*) AS total FROM ${table(req, PRODUCTS_TABLE)} WHERE ${whereSql}`, params),
      q(
        `SELECT
            COUNT(*) AS total_products,
            COALESCE(SUM(current_stock), 0) AS total_stock,
            COALESCE(SUM(current_stock * cost_price), 0) AS total_stock_value
           FROM ${table(req, PRODUCTS_TABLE)}
          WHERE ${whereSql}`,
        params
      ),
      q(
      `SELECT id, sku, product_name AS name, product_name, cost_price, 18 AS gst_rate,
              '' AS hsn_code, current_stock, platform_id, createdate, updatedate
         FROM ${table(req, PRODUCTS_TABLE)}
        WHERE ${whereSql}
        ORDER BY updatedate DESC, id DESC
        LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);

    const skus = rows.map((row) => row.sku);
    let links = [];
    if (skus.length > 0) {
      links = await q(
        `SELECT parent_sku, component_sku, component_qty
           FROM ${table(req, STOCK_LINKS_TABLE)}
          WHERE user_id = ? AND platform_id = ? AND parent_sku IN (${skus.map(() => '?').join(',')})
          ORDER BY component_sku ASC`,
        [req.user.id, platformId, ...skus]
      );
    }
    const linkMap = links.reduce((acc, link) => {
      if (!acc[link.parent_sku]) acc[link.parent_sku] = [];
      acc[link.parent_sku].push(link);
      return acc;
    }, {});
    const data = rows.map((row) => ({
      ...row,
      stock_components: linkMap[row.sku] || [],
      stock_link_summary: (linkMap[row.sku] || [])
        .map((link) => `${link.component_sku}:${link.component_qty}`)
        .join(', '),
    }));

    return res.json({
      data,
      totals: totalsRows[0] || { total_products: 0, total_stock: 0, total_stock_value: 0 },
      pagination: {
        page,
        limit,
        total: countRows[0]?.total || 0,
        total_pages: Math.ceil((countRows[0]?.total || 0) / limit),
      },
    });
  } catch (err) {
    console.error('[listProducts]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const getStockLink = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const rows = await q(
      `SELECT p.sku AS parent_sku, l.component_sku, l.component_qty
         FROM ${table(req, PRODUCTS_TABLE)} p
         LEFT JOIN ${table(req, STOCK_LINKS_TABLE)} l
           ON l.user_id = p.user_id
          AND l.platform_id = p.platform_id
          AND l.parent_sku = p.sku
        WHERE p.id = ? AND p.user_id = ? AND p.platform_id = ?
        ORDER BY l.component_sku ASC`,
      [req.params.id, req.user.id, platformId]
    );
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Product not found' });

    return res.json({
      status: true,
      parent_sku: rows[0].parent_sku,
      components: rows
        .filter((row) => row.component_sku)
        .map((row) => ({ component_sku: row.component_sku, component_qty: Number(row.component_qty || 1) })),
    });
  } catch (err) {
    console.error('[getStockLink]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateStockLink = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const productRows = await q(
      `SELECT sku FROM ${table(req, PRODUCTS_TABLE)}
        WHERE id = ? AND user_id = ? AND platform_id = ? LIMIT 1`,
      [req.params.id, req.user.id, platformId]
    );
    if (productRows.length === 0) return res.status(404).json({ status: false, message: 'Product not found' });

    const parentSku = productRows[0].sku;
    const components = parseComponents(req.body?.components ?? req.body?.components_text);
    if (components.some((item) => item.component_sku === parentSku)) {
      return res.status(400).json({ status: false, message: 'A SKU cannot link to itself' });
    }

    if (components.length > 0) {
      const componentSkus = [...new Set(components.map((item) => item.component_sku))];
      const found = await q(
        `SELECT sku FROM ${table(req, PRODUCTS_TABLE)}
          WHERE user_id = ? AND platform_id = ? AND sku IN (${componentSkus.map(() => '?').join(',')})`,
        [req.user.id, platformId, ...componentSkus]
      );
      const foundSet = new Set(found.map((row) => row.sku));
      const missing = componentSkus.filter((sku) => !foundSet.has(sku));
      if (missing.length > 0) {
        return res.status(400).json({ status: false, message: `Component SKU not found: ${missing.join(', ')}` });
      }
    }

    await q(
      `DELETE FROM ${table(req, STOCK_LINKS_TABLE)}
        WHERE user_id = ? AND platform_id = ? AND parent_sku = ?`,
      [req.user.id, platformId, parentSku]
    );

    for (const item of components) {
      await q(
        `INSERT INTO ${table(req, STOCK_LINKS_TABLE)}
          (user_id, platform_id, parent_sku, component_sku, component_qty, createdate, updatedate)
         VALUES (?, ?, ?, ?, ?, NOW(), NOW())`,
        [req.user.id, platformId, parentSku, item.component_sku, item.component_qty]
      );
    }

    return res.json({ status: true, message: 'Stock relation updated', components });
  } catch (err) {
    console.error('[updateStockLink]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const createProduct = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const product = {
      sku: String(req.body?.sku || '').trim(),
      product_name: String(req.body?.product_name || req.body?.name || '').trim(),
      cost_price: numberValue(req.body?.cost_price, 0),
      current_stock: numberValue(req.body?.current_stock ?? req.body?.opening_stock, 0),
    };

    if (!product.sku || !product.product_name) {
      return res.status(400).json({ status: false, message: 'sku and product_name are required' });
    }

    await upsertProduct({
      req,
      userId: req.user.id,
      platformId,
      product,
      movementType: 'create',
      note: 'Created from product form',
    });

    return res.status(201).json({ status: true, message: 'Product saved successfully' });
  } catch (err) {
    console.error('[createProduct]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateProduct = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    await q(
      `UPDATE ${table(req, PRODUCTS_TABLE)}
          SET cost_price = COALESCE(?, cost_price),
              current_stock = COALESCE(?, current_stock),
              updatedate = NOW()
        WHERE id = ? AND user_id = ? AND platform_id = ?`,
      [
        req.body?.cost_price === undefined ? null : numberValue(req.body.cost_price, 0),
        req.body?.current_stock === undefined ? null : numberValue(req.body.current_stock, 0),
        req.params.id,
        req.user.id,
        platformId,
      ]
    );

    if (req.body?.current_stock !== undefined) {
      const rows = await q(
        `SELECT sku, current_stock
           FROM ${table(req, PRODUCTS_TABLE)}
          WHERE id = ? AND user_id = ? AND platform_id = ?
          LIMIT 1`,
        [req.params.id, req.user.id, platformId]
      );

      if (rows[0]?.sku) {
        await q(
          `INSERT INTO ${table(req, STOCK_MOVEMENTS_TABLE)}
            (user_id, platform_id, sku, qty, movement_type, note, createdate)
           VALUES (?, ?, ?, ?, 'adjust', 'Updated from products table', NOW())`,
          [req.user.id, platformId, rows[0].sku, rows[0].current_stock]
        );
      }
    }

    return res.json({ status: true, message: 'Product updated successfully' });
  } catch (err) {
    console.error('[updateProduct]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteProduct = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    await q(
      `DELETE FROM ${table(req, PRODUCTS_TABLE)} WHERE id = ? AND user_id = ? AND platform_id = ?`,
      [req.params.id, req.user.id, platformId]
    );

    return res.json({ status: true, message: 'Product deleted successfully' });
  } catch (err) {
    console.error('[deleteProduct]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const bulkUploadProducts = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const file = req.files?.file;
    if (!file) {
      return res.status(400).json({ status: false, message: 'file is required' });
    }

    const rows = parseWorkbookRows(file);
    let imported = 0;
    let skipped = 0;

    for (const row of rows) {
      const product = rowToProduct(row);
      if (!product) {
        skipped += 1;
        continue;
      }

      await upsertProduct({
        req,
        userId: req.user.id,
        platformId,
        product,
        movementType: 'bulk_update',
        note: file.name,
      });
      imported += 1;
    }

    return res.json({
      status: true,
      message: `Imported ${imported} products`,
      imported,
      skipped,
    });
  } catch (err) {
    console.error('[bulkUploadProducts]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const adjustStock = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const sku = String(req.body?.sku || '').trim();
    const qty = numberValue(req.body?.qty, 0);
    const movementType = String(req.body?.movement_type || 'adjust').trim();
    const note = req.body?.note || null;

    if (!sku) {
      return res.status(400).json({ status: false, message: 'sku is required' });
    }

    const productRows = await q(
      `SELECT id, product_name, cost_price, current_stock
         FROM ${table(req, PRODUCTS_TABLE)}
        WHERE user_id = ? AND platform_id = ? AND sku = ? LIMIT 1`,
      [req.user.id, platformId, sku]
    );

    const currentStock = Number(productRows[0]?.current_stock || 0);
    const nextStock =
      movementType === 'in' ? currentStock + qty :
      movementType === 'out' ? currentStock - qty :
      qty;

    const product = {
      sku,
      product_name: productRows[0]?.product_name || sku,
      cost_price: productRows[0]?.cost_price || 0,
      current_stock: nextStock,
    };

    await upsertProduct({
      req,
      userId: req.user.id,
      platformId,
      product,
      movementType,
      note,
    });

    return res.json({ status: true, message: 'Stock updated successfully' });
  } catch (err) {
    console.error('[adjustStock]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const inventoryAlerts = async (req, res) => {
  try {
    await ensureCatalogTables(req);
    const platformId = requirePlatform(req, res);
    if (!platformId) return;

    const rows = await q(
      `SELECT sku, product_name AS name, cost_price, current_stock, 0 AS sales_30d
         FROM ${table(req, PRODUCTS_TABLE)}
        WHERE user_id = ? AND platform_id = ?
        ORDER BY current_stock ASC, updatedate DESC`,
      [req.user.id, platformId]
    );

    const totals = rows.reduce((acc, product) => {
      const stock = Number(product.current_stock || 0);
      const cost = Number(product.cost_price || 0);
      acc.total_products += 1;
      acc.total_stock += stock;
      acc.total_value += stock * cost;
      return acc;
    }, { total_products: 0, total_stock: 0, total_value: 0 });

    return res.json({
      totals,
      low_stock: rows.filter((product) => Number(product.current_stock) < 20),
      dead_stock: [],
      fast_moving: rows.slice(0, 10),
    });
  } catch (err) {
    console.error('[inventoryAlerts]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = {
  listProducts,
  exportProducts,
  getStockLink,
  updateStockLink,
  createProduct,
  updateProduct,
  deleteProduct,
  bulkUploadProducts,
  adjustStock,
  inventoryAlerts,
};
