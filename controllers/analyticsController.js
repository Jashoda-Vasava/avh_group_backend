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
  String(user?.platform_id || '').split(',').map((id) => id.trim()).filter(Boolean);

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

const tableExists = async (req, platformId) => {
  const rows = await q(
    `SELECT TABLE_NAME FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? LIMIT 1`,
    [tenantDbName(req), `${PLATFORMS[platformId].slug}_orders`]
  );
  return rows.length > 0;
};

const ensureColumn = async (req, platformId, column, definition) => {
  const rows = await q(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [tenantDbName(req), `${PLATFORMS[platformId].slug}_orders`, column]
  );
  if (rows.length === 0) {
    await q(`ALTER TABLE ${orderTable(req, platformId)} ADD COLUMN ${definition}`);
  }
};

const ensureDecimalColumn = async (req, platformId, columnName, precision = '12,2') => {
  const rows = await q(
    `SELECT data_type, numeric_scale FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [tenantDbName(req), `${PLATFORMS[platformId].slug}_orders`, columnName]
  );
  const column = rows[0];

  if (!column || (column.data_type === 'numeric' && Number(column.numeric_scale) === 2)) return;

  await q(
    `ALTER TABLE ${orderTable(req, platformId)}
       ALTER COLUMN ${columnName} TYPE decimal(${precision})
       USING NULLIF(${columnName}::text, '')::decimal(${precision})`
  );
};

const ensureAnalyticsColumns = async (req, platformId) => {
  await ensureColumn(req, platformId, 'sale_amount', 'sale_amount decimal(12,2) NOT NULL DEFAULT 0');
  await ensureColumn(req, platformId, 'settlement_amount', 'settlement_amount decimal(12,2) NOT NULL DEFAULT 0');
  await ensureColumn(req, platformId, 'claim_amount', 'claim_amount decimal(12,2) NOT NULL DEFAULT 0');
  await ensureColumn(req, platformId, 'claim_approved_amount', 'claim_approved_amount decimal(12,2) NOT NULL DEFAULT 0');
  await ensureColumn(req, platformId, 'claim_status', "claim_status varchar(50) NOT NULL DEFAULT 'PENDING'");
  await ensureColumn(req, platformId, 'state', 'state varchar(100) DEFAULT NULL');
  await ensureColumn(req, platformId, 'order_status', 'order_status varchar(100) DEFAULT NULL');
  await ensureColumn(req, platformId, 'sku_id', 'sku_id varchar(191) DEFAULT NULL');
  await ensureColumn(req, platformId, 'product_name', 'product_name varchar(500) DEFAULT NULL');
  await ensureColumn(req, platformId, 'quantity', 'quantity decimal(12,2) NOT NULL DEFAULT 1');
  await ensureColumn(req, platformId, 'payment_status', 'payment_status varchar(100) DEFAULT NULL');
  await ensureColumn(req, platformId, 'bank_statement_price', 'bank_statement_price decimal(12,2) NOT NULL DEFAULT 0');

  await ensureDecimalColumn(req, platformId, 'sale_amount');
  await ensureDecimalColumn(req, platformId, 'settlement_amount');
  await ensureDecimalColumn(req, platformId, 'claim_amount');
  await ensureDecimalColumn(req, platformId, 'claim_approved_amount');
  await ensureDecimalColumn(req, platformId, 'quantity');
  await ensureDecimalColumn(req, platformId, 'bank_statement_price');
};

const productsTableExists = async (req) => {
  const rows = await q(
    `SELECT TABLE_NAME FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'products' LIMIT 1`,
    [tenantDbName(req)]
  );
  return rows.length > 0;
};

const rangeWhere = (req, params) => {
  const start = String(req.query.start || '').trim();
  const end = String(req.query.end || '').trim();
  const where = ['o.user_id = ?', 'o.platform_id = ?'];
  params.push(req.user.id, selectedPlatformId(req));

  if (start) {
    where.push('DATE(o.order_date) >= ?');
    params.push(start);
  }
  if (end) {
    where.push('DATE(o.order_date) <= ?');
    params.push(end);
  }

  return where.join(' AND ');
};

const trendBucket = (req) => {
  const groupBy = String(req.query.group_by || 'day').trim().toLowerCase();
  if (groupBy === 'month') {
    return {
      select: "DATE_FORMAT(o.order_date, '%Y-%m')",
      label: 'month',
    };
  }
  if (groupBy === 'year') {
    return {
      select: "DATE_FORMAT(o.order_date, '%Y')",
      label: 'year',
    };
  }
  return {
    select: 'DATE(o.order_date)',
    label: 'date',
  };
};

const overview = async (req, res) => {
  try {
    const platformId = selectedPlatformId(req);
    if (!platformId || !PLATFORMS[platformId]) {
      return res.status(403).json({ status: false, message: 'Selected platform is not active for this account' });
    }

    if (!(await tableExists(req, platformId))) {
      return res.json({
        totals: {},
        top_selling: [],
        loss_making: [],
        platform_perf: [],
        state_perf: [],
        state_sku_perf: {},
        daily_trend: [],
        business_health_trend: [],
        order_summary: {},
        product_summary: [],
        product_state: {},
        product_insights: {
          high_return: [],
          no_return: [],
          cancelled: [],
          high_demand: [],
          loss_making: [],
        },
      });
    }
    await ensureAnalyticsColumns(req, platformId);

    const params = [];
    const where = rangeWhere(req, params);
    const table = orderTable(req, platformId);
    const hasProducts = await productsTableExists(req);
    const productJoin = hasProducts
      ? `LEFT JOIN ${productTable(req)} p
           ON p.user_id = o.user_id
          AND p.platform_id = o.platform_id
          AND p.sku = o.sku_id`
      : '';
    const costExpr = hasProducts ? 'COALESCE(p.cost_price, 0)' : '0';
    const activeOrder = "UPPER(COALESCE(o.order_status, '')) NOT IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')";
    const activeRevenueExpr = `CASE WHEN ${activeOrder} THEN o.sale_amount ELSE 0 END`;
    const totalPaymentExpr = `CASE WHEN UPPER(COALESCE(o.payment_status, '')) = 'PAID' THEN o.settlement_amount ELSE 0 END`;
    const pendingPaymentExpr = `CASE
      WHEN ${activeOrder} AND (o.payment_status IS NULL OR o.payment_status = '' OR UPPER(o.payment_status) IN ('UPCOMING', 'PENDING'))
      THEN o.sale_amount
      ELSE 0
    END`;
    const lossOrder = "UPPER(COALESCE(o.order_status, '')) IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')";
    const paidProfitExpr = `CASE
      WHEN ${lossOrder}
      THEN o.settlement_amount + o.claim_amount
      WHEN ${activeOrder} AND UPPER(COALESCE(o.payment_status, '')) = 'PAID'
      THEN o.settlement_amount + o.claim_amount - (${costExpr} * o.quantity)
      ELSE 0
    END`;
    const bucket = trendBucket(req);

    const productSummarySql = `
      SELECT
        o.sku_id AS sku,
        COALESCE(NULLIF(MAX(o.product_name), ''), o.sku_id, 'Unknown') AS product_name,
        COUNT(*) AS total_orders,
        COUNT(DISTINCT o.order_id) AS order_sku_count,
        SUM(o.quantity) AS total_qty,
        SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('DELIVERED', 'DELIVER') THEN 1 ELSE 0 END) AS delivered_orders,
        SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('CANCELLED', 'CANCEL') THEN 1 ELSE 0 END) AS cancelled_orders,
        SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) = 'RTO' THEN 1 ELSE 0 END) AS rto_orders,
        SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS return_orders,
        SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS total_return_orders,
        SUM(CASE WHEN UPPER(COALESCE(o.payment_status, '')) = 'PAID' THEN o.settlement_amount ELSE 0 END) AS total_payment,
        SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
        SUM(o.claim_amount) AS claim_amount,
        SUM(o.claim_approved_amount) AS claim_approved_amount,
        SUM(CASE WHEN UPPER(COALESCE(o.claim_status, 'PENDING')) = 'APPROVED' THEN 1 ELSE 0 END) AS claim_approved_orders,
        0 AS shipping_fee,
        MAX(${costExpr}) AS product_actual_cost,
        SUM(${costExpr} * o.quantity) AS total_product_cost,
        SUM(${activeRevenueExpr}) AS revenue,
        SUM(${paidProfitExpr}) AS profit_amount,
        SUM(CASE WHEN ${activeOrder} THEN o.quantity ELSE 0 END) / NULLIF(COUNT(DISTINCT DATE_FORMAT(o.order_date, '%Y-%m')), 0) AS monthly_demand,
        (SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0)) * 100 AS return_percent
       FROM ${table} o
       ${productJoin}
      WHERE ${where}
      GROUP BY o.sku_id
      ORDER BY total_qty DESC, revenue DESC`;

    const [totalsRows, topSelling, statePerf, dailyTrend, productSummary] = await Promise.all([
      q(
        `SELECT
           COUNT(*) AS orders,
           SUM(${activeRevenueExpr}) AS revenue,
           SUM(o.settlement_amount) AS settlement,
           SUM(${totalPaymentExpr}) AS total_payment,
           SUM(${pendingPaymentExpr}) AS pending_payment,
           SUM(o.claim_amount) AS claims,
           SUM(o.claim_approved_amount) AS claim_approved_amount,
           SUM(CASE WHEN UPPER(COALESCE(o.claim_status, 'PENDING')) = 'APPROVED' THEN 1 ELSE 0 END) AS claim_approved_orders,
           SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
           COUNT(DISTINCT CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.sku_id END) AS return_sku_count,
           SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('DELIVERED', 'DELIVER') THEN 1 ELSE 0 END) AS delivered_orders,
           SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('CANCELLED', 'CANCEL') THEN 1 ELSE 0 END) AS cancelled_orders,
           SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS return_orders,
           SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) = 'RTO' THEN 1 ELSE 0 END) AS rto_orders,
           SUM(CASE
             WHEN UPPER(COALESCE(o.payment_status, '')) = 'PAID'
              AND ${activeOrder}
             THEN 1 ELSE 0
           END) AS paid_orders,
           SUM(CASE
             WHEN (o.payment_status IS NULL OR o.payment_status = '' OR UPPER(o.payment_status) IN ('UPCOMING', 'PENDING'))
              AND ${activeOrder}
             THEN 1 ELSE 0
           END) AS upcoming_payment_orders,
           SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO','RETURNED','RETURN') THEN 1 ELSE 0 END) AS returns,
           SUM(${paidProfitExpr}) / NULLIF(SUM(CASE WHEN (${activeOrder} AND UPPER(COALESCE(o.payment_status, '')) = 'PAID') OR ${lossOrder} THEN 1 ELSE 0 END), 0) AS avg_profit,
           SUM(${paidProfitExpr}) AS profit
         FROM ${table} o
         ${productJoin}
         WHERE ${where}`,
        params
      ),
      q(
        `SELECT o.sku_id AS sku,
                SUM(CASE WHEN ${activeOrder} THEN o.quantity ELSE 0 END) AS qty,
                SUM(${activeRevenueExpr}) AS revenue,
                SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
                SUM(${paidProfitExpr}) AS profit
           FROM ${table} o
          ${productJoin}
         WHERE ${where}
         GROUP BY o.sku_id
          HAVING SUM(CASE WHEN ${activeOrder} THEN o.quantity ELSE 0 END) > 0
          ORDER BY qty DESC, revenue DESC
          LIMIT 10`,
        params
      ),
      q(
        `SELECT COALESCE(NULLIF(o.state, ''), 'Unknown') AS state,
                SUM(${activeRevenueExpr}) AS revenue,
                SUM(${totalPaymentExpr}) AS total_payment,
                SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
                SUM(${paidProfitExpr}) AS profit,
                COUNT(*) AS orders
           FROM ${table} o
           ${productJoin}
          WHERE ${where}
          GROUP BY COALESCE(NULLIF(o.state, ''), 'Unknown')
          ORDER BY revenue DESC
          LIMIT 10`,
        params
      ),
      q(
        `SELECT ${bucket.select} AS date,
                SUM(${activeRevenueExpr}) AS revenue,
                SUM(${paidProfitExpr}) AS profit,
                SUM(${totalPaymentExpr}) AS total_payment,
                SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
                SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) = 'RTO' THEN 1 ELSE 0 END) AS rto_orders,
                SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS return_orders,
                SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('CANCELLED', 'CANCEL') THEN 1 ELSE 0 END) AS cancelled_orders,
                COUNT(*) AS orders
           FROM ${table} o
           ${productJoin}
          WHERE ${where}
          GROUP BY ${bucket.select}
          ORDER BY ${bucket.select} ASC`,
        params
      ),
      q(productSummarySql, params),
    ]);

    const highReturnProducts = [...productSummary]
      .filter((row) => Number(row.rto_orders || 0) + Number(row.return_orders || 0) > 0)
      .sort((a, b) => (
        Number(b.rto_orders || 0) + Number(b.return_orders || 0)
      ) - (
        Number(a.rto_orders || 0) + Number(a.return_orders || 0)
      ));
    const noReturnProducts = productSummary
      .filter((row) => Number(row.rto_orders || 0) + Number(row.return_orders || 0) === 0);
    const cancelledProducts = [...productSummary]
      .filter((row) => Number(row.cancelled_orders || 0) > 0)
      .sort((a, b) => Number(b.cancelled_orders || 0) - Number(a.cancelled_orders || 0));
    const highDemandProducts = [...productSummary]
      .sort((a, b) => Number(b.total_qty || 0) - Number(a.total_qty || 0));
    const lossMakingProducts = productSummary
      .filter((row) => Number(row.profit_amount || 0) < 0);
    const productMonthlyRows = await q(
      `SELECT
         o.sku_id AS sku,
         DATE_FORMAT(o.order_date, '%Y-%m') AS month,
         COUNT(*) AS orders,
         SUM(CASE WHEN ${activeOrder} THEN o.quantity ELSE 0 END) AS qty,
         SUM(${activeRevenueExpr}) AS revenue,
         SUM(${paidProfitExpr}) AS profit,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) = 'RTO' THEN 1 ELSE 0 END) AS rto_orders,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS return_orders,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
         SUM(o.claim_amount) AS claim_amount,
         SUM(o.claim_approved_amount) AS claim_approved_amount,
         SUM(CASE WHEN UPPER(COALESCE(o.claim_status, 'PENDING')) = 'APPROVED' THEN 1 ELSE 0 END) AS claim_approved_orders,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('CANCELLED', 'CANCEL') THEN 1 ELSE 0 END) AS cancelled_orders
       FROM ${table} o
       ${productJoin}
      WHERE ${where}
      GROUP BY o.sku_id, DATE_FORMAT(o.order_date, '%Y-%m')
      ORDER BY month ASC`,
      params
    );
    const product_monthly = productMonthlyRows.reduce((acc, row) => {
      const sku = row.sku || 'Unknown';
      if (!acc[sku]) acc[sku] = [];
      acc[sku].push(row);
      return acc;
    }, {});
    const productStateRows = await q(
      `SELECT
         o.sku_id AS sku,
         COALESCE(NULLIF(MAX(o.product_name), ''), o.sku_id, 'Unknown') AS product_name,
         COALESCE(NULLIF(o.state, ''), 'Unknown') AS state,
         SUM(CASE WHEN ${activeOrder} THEN o.quantity ELSE 0 END) AS demand_qty,
         SUM(${activeRevenueExpr}) AS revenue,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RTO', 'RETURNED', 'RETURN') THEN o.settlement_amount ELSE 0 END) AS return_total,
         SUM(${paidProfitExpr}) AS profit_amount,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) = 'RTO' THEN 1 ELSE 0 END) AS rto_orders,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('RETURNED', 'RETURN') THEN 1 ELSE 0 END) AS return_orders,
         SUM(CASE WHEN UPPER(COALESCE(o.order_status, '')) IN ('CANCELLED', 'CANCEL') THEN 1 ELSE 0 END) AS cancelled_orders,
         SUM(o.claim_approved_amount) AS claim_approved_amount,
         COUNT(*) AS orders
       FROM ${table} o
       ${productJoin}
      WHERE ${where}
      GROUP BY o.sku_id, COALESCE(NULLIF(o.state, ''), 'Unknown')
      ORDER BY demand_qty DESC, return_orders DESC`,
      params
    );
    const product_state = productStateRows.reduce((acc, row) => {
      const sku = row.sku || 'Unknown';
      if (!acc[sku]) acc[sku] = [];
      acc[sku].push(row);
      return acc;
    }, {});
    const state_sku_perf = productStateRows.reduce((acc, row) => {
      const state = row.state || 'Unknown';
      if (!acc[state]) acc[state] = [];
      acc[state].push(row);
      return acc;
    }, {});

    return res.json({
      totals: totalsRows[0] || {},
      order_summary: {
        total_orders: totalsRows[0]?.orders || 0,
        delivered_orders: totalsRows[0]?.delivered_orders || 0,
        cancelled_orders: totalsRows[0]?.cancelled_orders || 0,
        return_orders: totalsRows[0]?.return_orders || 0,
        rto_orders: totalsRows[0]?.rto_orders || 0,
        total_return_orders: totalsRows[0]?.returns || 0,
        return_sku_count: totalsRows[0]?.return_sku_count || 0,
        paid_orders: totalsRows[0]?.paid_orders || 0,
        upcoming_payment_orders: totalsRows[0]?.upcoming_payment_orders || 0,
        claim_approved_orders: totalsRows[0]?.claim_approved_orders || 0,
        claim_approved_amount: totalsRows[0]?.claim_approved_amount || 0,
      },
      top_selling: topSelling,
      loss_making: lossMakingProducts,
      product_summary: productSummary,
      product_monthly,
      product_state,
      product_insights: {
        high_return: highReturnProducts,
        no_return: noReturnProducts,
        cancelled: cancelledProducts,
        high_demand: highDemandProducts,
        loss_making: lossMakingProducts,
      },
      platform_perf: [{
        platform: PLATFORMS[platformId].name,
        orders: totalsRows[0]?.orders || 0,
        revenue: totalsRows[0]?.revenue || 0,
        profit: totalsRows[0]?.profit || 0,
      }],
      state_perf: statePerf,
      state_sku_perf,
      daily_trend: dailyTrend,
      business_health_trend: dailyTrend,
    });
  } catch (err) {
    console.error('[analyticsOverview]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = { overview };
