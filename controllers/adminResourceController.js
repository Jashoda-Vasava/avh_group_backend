const con = require('../config/database');
const { getHspDBADMINName, getHspDBName } = require('../function/dbFuncation');
const { createBillingInvoicePdf } = require('../function/invoicePdf');
const { seedDefaultBlogs } = require('./blogSeeds');

const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const db = () => getHspDBADMINName().replace(/\.$/, '');
const csvValue = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const csvDate = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
const money = (value) => Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pdfText = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const AVH_GST_NUMBER = 'XYZ5678HUITY';

const daysUsed = (start, end) => {
  if (!start) return 0;
  const startDate = new Date(start);
  if (Number.isNaN(startDate.getTime())) return 0;
  const endDate = end ? new Date(end) : new Date();
  const today = new Date();
  const upto = Number.isNaN(endDate.getTime()) || endDate > today ? today : endDate;
  startDate.setHours(0, 0, 0, 0);
  upto.setHours(0, 0, 0, 0);
  return Math.max(Math.floor((upto - startDate) / 86400000) + 1, 0);
};

const resources = {
  states: {
    table: 'states',
    columns: ['name', 'country_id'],
    search: ['name'],
    order: 'name',
  },
  state: {
    table: 'states',
    columns: ['name', 'country_id'],
    search: ['name'],
    order: 'name',
  },
  cities: {
    table: 'cities',
    columns: ['city', 'state_id'],
    search: ['city'],
    order: 'city',
  },
  city: {
    table: 'cities',
    columns: ['city', 'state_id'],
    search: ['city'],
    order: 'city',
  },
  platforms: {
    table: 'platforms',
    columns: ['name', 'status', 'monthly_price', 'annual_price', 'trial_days'],
    search: ['name'],
    order: 'id',
  },
  platform: {
    table: 'platforms',
    columns: ['name', 'status', 'monthly_price', 'annual_price', 'trial_days'],
    search: ['name'],
    order: 'id',
  },
};

const resourceConfig = (name) => resources[String(name || '').toLowerCase()];
const tableName = (cfg) => `\`${db()}\`.\`${cfg.table}\``;
const tenantDbPrefix = 'stage_avh_online_';
const amountExpr = (alias = '') =>
  `COALESCE(CAST(NULLIF(REPLACE(${alias}plane_price, ',', ''), '') AS DECIMAL(12,2)), 0)`;

const requireAdmin = (req, res) => {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ status: false, message: 'Admin access required' });
    return false;
  }
  return true;
};

const ensureBlogTable = async () => {
  await q(`
    CREATE TABLE IF NOT EXISTS \`${db()}\`.\`blogs\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      title varchar(255) NOT NULL,
      slug varchar(255) NOT NULL,
      excerpt varchar(500) DEFAULT NULL,
      content longtext DEFAULT NULL,
      status varchar(30) NOT NULL DEFAULT 'draft',
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_blogs_slug (slug),
      KEY idx_blogs_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
  await seedDefaultBlogs(q, db());
};

const slugify = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 255);

const blogs = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureBlogTable();
    const rows = await q(
      `SELECT id, title, slug, excerpt, status, createdate, updatedate
         FROM \`${db()}\`.\`blogs\`
        ORDER BY updatedate DESC, id DESC`
    );
    return res.json({ status: true, data: rows });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const getBlog = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureBlogTable();
    const rows = await q(`SELECT * FROM \`${db()}\`.\`blogs\` WHERE id = ? LIMIT 1`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Blog not found' });
    return res.json({ status: true, data: rows[0] });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const saveBlog = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureBlogTable();
    const title = String(req.body?.title || '').trim();
    const slug = slugify(req.body?.slug || title);
    const excerpt = String(req.body?.excerpt || '').trim();
    const content = String(req.body?.content || '');
    const status = String(req.body?.status || 'draft').trim().toLowerCase() === 'published' ? 'published' : 'draft';
    if (!title || !slug) return res.status(400).json({ status: false, message: 'Title is required' });

    if (req.params.id) {
      await q(
        `UPDATE \`${db()}\`.\`blogs\`
            SET title = ?, slug = ?, excerpt = ?, content = ?, status = ?, updatedate = NOW()
          WHERE id = ?`,
        [title, slug, excerpt, content, status, req.params.id]
      );
      return res.json({ status: true, message: 'Blog updated' });
    }

    const result = await q(
      `INSERT INTO \`${db()}\`.\`blogs\`
        (title, slug, excerpt, content, status, createdate, updatedate)
       VALUES (?, ?, ?, ?, ?, NOW(), NOW())`,
      [title, slug, excerpt, content, status]
    );
    return res.status(201).json({ status: true, message: 'Blog created', id: result.insertId });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteBlog = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureBlogTable();
    await q(`DELETE FROM \`${db()}\`.\`blogs\` WHERE id = ?`, [req.params.id]);
    return res.json({ status: true, message: 'Blog deleted' });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const ensurePlatformPriceColumns = async () => {
  const columns = [
    ['monthly_price', 'monthly_price decimal(12,2) NOT NULL DEFAULT 999'],
    ['annual_price', 'annual_price decimal(12,2) NOT NULL DEFAULT 7999'],
    ['trial_days', 'trial_days int(11) NOT NULL DEFAULT 2'],
  ];
  for (const [column, ddl] of columns) {
    const rows = await q(
      `SELECT COLUMN_NAME
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'platforms' AND COLUMN_NAME = ?
        LIMIT 1`,
      [db(), column]
    );
    if (rows.length === 0) {
      await q(`ALTER TABLE \`${db()}\`.\`platforms\` ADD COLUMN ${ddl}`);
    }
  }
};

const ensureResourceSchema = async (cfg) => {
  if (cfg?.table === 'platforms') {
    await ensurePlatformPriceColumns();
  }
};

const listResources = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const cfg = resourceConfig(req.params.resource);
    if (!cfg) return res.status(404).json({ status: false, message: 'Unknown admin resource' });
    await ensureResourceSchema(cfg);

    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 25), 1), 100);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const where = [`(u.account_type IS NULL OR u.account_type = '' OR u.account_type = 'main_user')`];
    const params = [];

    if (search) {
      where.push(`(${cfg.search.map((col) => `\`${col}\` LIKE ?`).join(' OR ')})`);
      cfg.search.forEach(() => params.push(`%${search}%`));
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;
    const countRows = await q(`SELECT COUNT(*) AS total FROM ${tableName(cfg)} ${whereSql}`, params);
    const rows = await q(
      `SELECT * FROM ${tableName(cfg)} ${whereSql} ORDER BY \`${cfg.order}\` ASC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.json({
      status: true,
      data: rows,
      pagination: {
        page,
        limit,
        total: countRows[0]?.total || 0,
        total_pages: Math.ceil((countRows[0]?.total || 0) / limit),
      },
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const getResource = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const cfg = resourceConfig(req.params.resource);
    if (!cfg) return res.status(404).json({ status: false, message: 'Unknown admin resource' });
    await ensureResourceSchema(cfg);
    const rows = await q(`SELECT * FROM ${tableName(cfg)} WHERE id = ? LIMIT 1`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Record not found' });
    return res.json({ status: true, data: rows[0] });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const createResource = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const cfg = resourceConfig(req.params.resource);
    if (!cfg) return res.status(404).json({ status: false, message: 'Unknown admin resource' });
    await ensureResourceSchema(cfg);
    const data = cfg.columns.reduce((acc, col) => {
      if (req.body[col] !== undefined) acc[col] = req.body[col];
      return acc;
    }, {});
    const cols = Object.keys(data);
    if (cols.length === 0) return res.status(400).json({ status: false, message: 'No valid fields supplied' });
    const result = await q(
      `INSERT INTO ${tableName(cfg)} (${cols.map((col) => `\`${col}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((col) => data[col])
    );
    return res.status(201).json({ status: true, message: 'Created', id: result.insertId });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateResource = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const cfg = resourceConfig(req.params.resource);
    if (!cfg) return res.status(404).json({ status: false, message: 'Unknown admin resource' });
    await ensureResourceSchema(cfg);
    const cols = cfg.columns.filter((col) => req.body[col] !== undefined);
    if (cols.length === 0) return res.status(400).json({ status: false, message: 'No valid fields supplied' });
    await q(
      `UPDATE ${tableName(cfg)} SET ${cols.map((col) => `\`${col}\` = ?`).join(', ')} WHERE id = ?`,
      [...cols.map((col) => req.body[col]), req.params.id]
    );
    return res.json({ status: true, message: 'Updated' });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteResource = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const cfg = resourceConfig(req.params.resource);
    if (!cfg) return res.status(404).json({ status: false, message: 'Unknown admin resource' });
    await ensureResourceSchema(cfg);
    await q(`DELETE FROM ${tableName(cfg)} WHERE id = ?`, [req.params.id]);
    return res.json({ status: true, message: 'Deleted' });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const ensurePlanPurchaseTable = async () => {
  await q(`
    CREATE TABLE IF NOT EXISTS \`${db()}\`.\`user_plan_purchases\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id bigint(20) UNSIGNED NOT NULL,
      plan_name varchar(100) DEFAULT NULL,
      plan_start datetime DEFAULT NULL,
      plan_end datetime DEFAULT NULL,
      plan_price decimal(12,2) NOT NULL DEFAULT 0,
      payment_status varchar(30) NOT NULL DEFAULT 'paid',
      source varchar(50) NOT NULL DEFAULT 'manual',
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_user_plan_purchases_user_id (user_id),
      KEY idx_user_plan_purchases_createdate (createdate)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
};

const backfillPlanPurchases = async () => {
  await ensurePlanPurchaseTable();
  await q(`
    INSERT INTO \`${db()}\`.\`user_plan_purchases\`
      (user_id, plan_name, plan_start, plan_end, plan_price, payment_status, source, createdate)
    SELECT
      u.id,
      CASE
        WHEN ${amountExpr('u.')} = 0 THEN 'Free Trial'
        WHEN u.plane_start IS NOT NULL AND u.plane_end IS NOT NULL AND DATEDIFF(u.plane_end, u.plane_start) >= 330 THEN 'Year Package'
        ELSE 'Paid Plan'
      END AS plan_name,
      u.plane_start,
      u.plane_end,
      ${amountExpr('u.')} AS plan_price,
      CASE WHEN ${amountExpr('u.')} > 0 THEN 'paid' ELSE 'free' END AS payment_status,
      'backfill' AS source,
      COALESCE(u.createdate, NOW()) AS createdate
    FROM \`${db()}\`.\`users\` u
    LEFT JOIN \`${db()}\`.\`user_plan_purchases\` p
      ON p.user_id = u.id
     AND p.source = 'backfill'
    WHERE p.id IS NULL
      AND (u.plane_start IS NOT NULL OR u.plane_end IS NOT NULL OR u.plane_price IS NOT NULL)
  `);
};

const tenantOrderTotals = async () => {
  const tableRows = await q(
    `SELECT TABLE_SCHEMA, TABLE_NAME
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA LIKE ?
        AND TABLE_NAME IN ('amazon_orders', 'meesho_orders', 'flipkart_orders', 'shopsy_orders')`,
    [`${tenantDbPrefix}%`]
  );

  let orders = 0;
  let revenue = 0;
  for (const row of tableRows) {
    const result = await q(
      `SELECT COUNT(*) AS orders,
              COALESCE(SUM(CASE
                WHEN UPPER(COALESCE(order_status, '')) NOT IN ('CANCELLED', 'CANCEL', 'RTO', 'RETURNED', 'RETURN')
                THEN sale_amount ELSE 0 END), 0) AS revenue
         FROM \`${row.TABLE_SCHEMA}\`.\`${row.TABLE_NAME}\``
    );
    orders += Number(result[0]?.orders || 0);
    revenue += Number(result[0]?.revenue || 0);
  }

  return { orders, revenue };
};

const tenantProductTotal = async () => {
  const tableRows = await q(
    `SELECT TABLE_SCHEMA, TABLE_NAME
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA LIKE ? AND TABLE_NAME = 'products'`,
    [`${tenantDbPrefix}%`]
  );

  let products = 0;
  for (const row of tableRows) {
    const result = await q(`SELECT COUNT(*) AS total FROM \`${row.TABLE_SCHEMA}\`.\`${row.TABLE_NAME}\``);
    products += Number(result[0]?.total || 0);
  }
  return products;
};

const userPlanStats = async () => {
  await backfillPlanPurchases();
  const rows = await q(
    `SELECT
       COUNT(*) AS total_users,
       SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS active_users,
       SUM(CASE WHEN status <> 1 THEN 1 ELSE 0 END) AS inactive_users,
       SUM(CASE
         WHEN status = 1
          AND (plane_end IS NULL OR DATE(plane_end) >= CURDATE())
          AND COALESCE(CAST(NULLIF(REPLACE(plane_price, ',', ''), '') AS DECIMAL(12,2)), 0) = 0
         THEN 1 ELSE 0
       END) AS free_trial_active,
       SUM(CASE
         WHEN COALESCE(CAST(NULLIF(REPLACE(plane_price, ',', ''), '') AS DECIMAL(12,2)), 0) > 0
         THEN 1 ELSE 0
       END) AS paid_users,
       SUM(CASE
         WHEN COALESCE(CAST(NULLIF(REPLACE(plane_price, ',', ''), '') AS DECIMAL(12,2)), 0) > 0
          AND plane_start IS NOT NULL
          AND plane_end IS NOT NULL
          AND DATEDIFF(plane_end, plane_start) >= 330
         THEN 1 ELSE 0
       END) AS yearly_package_users,
       COALESCE((SELECT SUM(plan_price) FROM \`${db()}\`.\`user_plan_purchases\`), 0) AS plan_revenue,
       COALESCE((SELECT COUNT(*) FROM \`${db()}\`.\`user_plan_purchases\` WHERE plan_price > 0), 0) AS total_plan_purchases
     FROM \`${db()}\`.\`users\``
  );

  return rows[0] || {};
};

const stats = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const [planStats, tenants] = await Promise.all([
      userPlanStats(),
      q(`SELECT COUNT(*) AS total FROM \`${db()}\`.\`prectice\``),
    ]);
    return res.json({
      users_count: planStats.total_users || 0,
      total_users: planStats.total_users || 0,
      active_users: planStats.active_users || 0,
      inactive_users: planStats.inactive_users || 0,
      free_trial_active: planStats.free_trial_active || 0,
      paid_users: planStats.paid_users || 0,
      yearly_package_users: planStats.yearly_package_users || 0,
      total_plan_purchases: planStats.total_plan_purchases || 0,
      plan_revenue: planStats.plan_revenue || 0,
      sellers_count: planStats.total_users || 0,
      tenants_count: tenants[0]?.total || 0,
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const users = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await backfillPlanPurchases();
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const where = [];
    const params = [];
    if (search) {
      where.push(`(u.full_name LIKE ? OR u.email_id LIKE ? OR u.phone LIKE ? OR u.business_name LIKE ? OR u.gst_id LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await q(`SELECT COUNT(*) AS total FROM \`${db()}\`.\`users\` u ${whereSql}`, params);
    const rows = await q(
      `SELECT u.id, u.full_name AS name, u.email_id AS email, u.phone, u.business_name,
              'user' AS role, u.gst_id AS gstin, u.platform_id, u.status,
              u.plane_start, u.plane_end, u.plane_price,
              u.account_type,
              CASE WHEN u.status = 1 THEN 'Active' ELSE 'Inactive' END AS status_label,
              ${amountExpr('u.')} AS plan_amount,
              COALESCE(pa.purchase_count, 0) AS plan_purchase_count,
              COALESCE(pa.plan_lifetime_revenue, 0) AS plan_lifetime_revenue,
              pa.last_purchase_date,
              CASE
                WHEN u.status = 1
                 AND (u.plane_end IS NULL OR DATE(u.plane_end) >= CURDATE())
                 AND ${amountExpr('u.')} = 0
                THEN 'Free Trial'
                WHEN ${amountExpr('u.')} > 0
                 AND u.plane_start IS NOT NULL
                 AND u.plane_end IS NOT NULL
                 AND DATEDIFF(u.plane_end, u.plane_start) >= 330
                THEN 'Yearly'
                WHEN ${amountExpr('u.')} > 0
                THEN 'Paid'
                ELSE 'No Plan'
              END AS plan_type,
              u.createdate AS created_at
         FROM \`${db()}\`.\`users\` u
         LEFT JOIN (
           SELECT user_id,
                  COUNT(*) AS purchase_count,
                  COALESCE(SUM(plan_price), 0) AS plan_lifetime_revenue,
                  MAX(createdate) AS last_purchase_date
             FROM \`${db()}\`.\`user_plan_purchases\`
           GROUP BY user_id
         ) pa ON pa.user_id = u.id
        ${whereSql}
        ORDER BY u.id DESC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const userIds = rows.map((row) => Number(row.id)).filter(Boolean);
    if (userIds.length) {
      const placeholders = userIds.map(() => '?').join(',');
      const teamRows = await q(
        `SELECT id, parent_user_id, full_name AS name, email_id AS email, phone,
                business_name, account_type, manager_id, salary, position, work,
                CASE WHEN status = 1 THEN 'Active' ELSE 'Inactive' END AS status_label,
                createdate AS created_at
           FROM \`${db()}\`.\`users\`
          WHERE parent_user_id IN (${placeholders})
          ORDER BY FIELD(account_type, 'manager', 'sub_user'), id DESC`,
        userIds
      );
      const teamByParent = teamRows.reduce((acc, row) => {
        const key = Number(row.parent_user_id);
        if (!acc[key]) acc[key] = [];
        acc[key].push(row);
        return acc;
      }, {});
      rows.forEach((row) => {
        row.team_users = teamByParent[Number(row.id)] || [];
        row.team_count = row.team_users.length;
      });
    }
    return res.json({
      status: true,
      data: rows,
      pagination: { page, limit, total: countRows[0]?.total || 0, total_pages: Math.ceil((countRows[0]?.total || 0) / limit) || 1 },
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteUser = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;

    const userId = Number(req.params.id || 0);
    if (!userId) {
      return res.status(400).json({ status: false, message: 'Valid user id is required' });
    }

    const userRows = await q(
      `SELECT id, full_name, email_id FROM \`${db()}\`.\`users\` WHERE id = ? LIMIT 1`,
      [userId]
    );

    if (userRows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    const practiceRows = await q(
      `SELECT id, prectice_id
         FROM \`${db()}\`.\`prectice\`
        WHERE user_id = ? OR email_id = ?
        LIMIT 1`,
      [userId, userRows[0].email_id]
    );

    const practiceId = practiceRows[0]?.prectice_id || userId;
    const tenantDbName = getHspDBName(practiceId).replace(/\.$/, '');

    await q(`DELETE FROM \`${db()}\`.\`user_plan_purchases\` WHERE user_id = ?`, [userId]);
    await q(`DELETE FROM \`${db()}\`.\`prectice\` WHERE user_id = ? OR email_id = ?`, [userId, userRows[0].email_id]);
    await q(`DELETE FROM \`${db()}\`.\`users\` WHERE id = ?`, [userId]);

    if (tenantDbName && /^stage_avh_online_\d+$/.test(tenantDbName)) {
      await q(`DROP DATABASE IF EXISTS \`${tenantDbName}\``);
    }

    return res.json({
      status: true,
      message: 'User and user database deleted successfully',
      deleted_user_id: userId,
      deleted_database: tenantDbName,
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const contacts = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await require('../controllers/contactController').ensureTable();
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const where = [];
    const params = [];
    if (search) {
      where.push(`(name LIKE ? OR email LIKE ? OR phone LIKE ? OR message LIKE ? OR status LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await q(`SELECT COUNT(*) AS total FROM \`${db()}\`.\`contact_leads\` ${whereSql}`, params);
    const rows = await q(
      `SELECT id, name, email, phone, message, status, createdate
         FROM \`${db()}\`.\`contact_leads\`
        ${whereSql}
        ORDER BY id DESC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    return res.json({
      status: true,
      data: rows,
      pagination: { page, limit, total: countRows[0]?.total || 0, total_pages: Math.ceil((countRows[0]?.total || 0) / limit) || 1 },
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateContactLead = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await require('../controllers/contactController').ensureTable();
    const id = Number(req.params.id || 0);
    const checked = Number(req.body?.checked || 0) === 1;
    if (!id) return res.status(400).json({ status: false, message: 'Valid contact id is required' });
    const result = await q(
      `UPDATE \`${db()}\`.\`contact_leads\` SET status = ? WHERE id = ?`,
      [checked ? 'checked' : 'new', id]
    );
    if (!result.affectedRows) return res.status(404).json({ status: false, message: 'Contact lead not found' });
    return res.json({ status: true, message: checked ? 'Lead checked' : 'Lead unchecked', status_value: checked ? 'checked' : 'new' });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const planPurchases = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await backfillPlanPurchases();
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const offset = (page - 1) * limit;
    const userId = Number(req.query.user_id || 0);
    const search = String(req.query.search || '').trim();
    const where = ['(? = 0 OR p.user_id = ?)'];
    const params = [userId, userId];
    if (search) {
      where.push(`(u.full_name LIKE ? OR u.email_id LIKE ? OR p.plan_name LIKE ? OR p.payment_status LIKE ? OR p.source LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const countRows = await q(
      `SELECT COUNT(*) AS total
         FROM \`${db()}\`.\`user_plan_purchases\` p
         LEFT JOIN \`${db()}\`.\`users\` u ON u.id = p.user_id
        ${whereSql}`,
      params
    );
    const rows = await q(
      `SELECT p.id, p.user_id, u.full_name AS user_name, u.email_id AS email,
              p.plan_name, p.plan_start, p.plan_end, p.plan_price,
              p.payment_status, p.source, p.createdate
         FROM \`${db()}\`.\`user_plan_purchases\` p
         LEFT JOIN \`${db()}\`.\`users\` u ON u.id = p.user_id
        ${whereSql}
        ORDER BY p.createdate DESC, p.id DESC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    return res.json({
      status: true,
      data: rows,
      pagination: { page, limit, total: countRows[0]?.total || 0, total_pages: Math.ceil((countRows[0]?.total || 0) / limit) || 1 },
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const planPurchaseRows = async (userId = 0, purchaseId = 0) => {
  await backfillPlanPurchases();
  return q(
    `SELECT p.id, p.user_id, u.full_name AS user_name, u.email_id AS email,
            u.phone, u.business_name, p.plan_name, p.plan_start, p.plan_end,
            p.plan_price, p.payment_status, p.source, p.createdate
       FROM \`${db()}\`.\`user_plan_purchases\` p
       LEFT JOIN \`${db()}\`.\`users\` u ON u.id = p.user_id
      WHERE (? = 0 OR p.user_id = ?)
        AND (? = 0 OR p.id = ?)
      ORDER BY p.createdate DESC, p.id DESC
      LIMIT 1000`,
    [Number(userId || 0), Number(userId || 0), Number(purchaseId || 0), Number(purchaseId || 0)]
  );
};

const billingCsv = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const rows = await planPurchaseRows(req.query.user_id, req.query.purchase_id);
    const header = [
      'invoice_id',
      'user_id',
      'user_name',
      'email',
      'phone',
      'business_name',
      'plan_name',
      'plan_start',
      'plan_end',
      'plan_price',
      'days_used',
      'payment_status',
      'source',
      'created_date',
    ];
    const lines = rows.map((row) => [
      row.id,
      row.user_id,
      row.user_name,
      row.email,
      row.phone,
      row.business_name,
      row.plan_name,
      csvDate(row.plan_start),
      csvDate(row.plan_end),
      row.plan_price,
      daysUsed(row.plan_start, row.plan_end),
      row.payment_status,
      row.source,
      csvDate(row.createdate),
    ].map(csvValue).join(','));
    const csv = [header.join(','), ...lines].join('\n');
    const filename = req.query.purchase_id
      ? `invoice-${req.query.purchase_id}.csv`
      : req.query.user_id
        ? `user-${req.query.user_id}-billing-history.csv`
        : 'billing-history.csv';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const makePdf = (title, lines) => {
  const pageLines = lines.slice(0, 46);
  const streamLines = [
    'BT',
    '/F1 18 Tf',
    `50 790 Td (${pdfText(title)}) Tj`,
    '/F1 10 Tf',
  ];
  let y = 760;
  pageLines.forEach((line) => {
    streamLines.push(`1 0 0 1 50 ${y} Tm (${pdfText(line)}) Tj`);
    y -= 16;
  });
  streamLines.push('ET');
  const stream = streamLines.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
};

const billingPdf = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const rows = await planPurchaseRows(req.query.user_id, req.query.purchase_id);
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Billing data not found' });

    const first = rows[0];
    const pdf = await createBillingInvoicePdf({
      title: 'AVH GROUP GST Bill',
      sellerGst: AVH_GST_NUMBER,
      customer: {
        user_name: first.user_name,
        business_name: first.business_name,
        email: first.email,
        phone: first.phone,
      },
      rows,
    });
    const filename = req.query.purchase_id
      ? `invoice-${first.id}.pdf`
      : `user-${first.user_id}-billing-history.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdf);
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const buildAutomationPlan = () => ({
  run_id: `AUTO-${Date.now()}`,
  status: 'started',
  started_at: new Date().toISOString(),
  controller: 'CEO Agent',
  steps: [
    {
      step: 1,
      name: 'CEO Review',
      owner: 'CEO Agent',
      action: 'Read current users, leads, plan status, and department workload',
      status: 'completed',
    },
    {
      step: 2,
      name: 'Assign Department Work',
      owner: 'CEO Agent',
      action: 'Create priority tasks for Sales, Finance, Support, Marketing, Automation, Data, and HR',
      status: 'completed',
    },
    {
      step: 3,
      name: 'Run Python Workers',
      owner: 'Python AI Employee',
      action: 'Prepare lead replies, billing reminders, support drafts, and CEO report',
      status: 'running',
    },
    {
      step: 4,
      name: 'Admin Approval',
      owner: 'Admin',
      action: 'Review AI drafts before customer, billing, or account actions are sent',
      status: 'waiting',
    },
    {
      step: 5,
      name: 'Save Logs',
      owner: 'Automation Department',
      action: 'Store task result, approval status, retry count, and next run time',
      status: 'queued',
    },
  ],
  assigned_work: [
    { department: 'Sales Department', worker: 'Lead Follow-up Agent', work: 'Follow up new contact leads', priority: 'High' },
    { department: 'Finance Department', worker: 'Billing Reminder Agent', work: 'Prepare plan renewal reminders', priority: 'High' },
    { department: 'Support Department', worker: 'Support Reply Agent', work: 'Draft customer support replies', priority: 'Medium' },
    { department: 'Marketing Department', worker: 'Marketing Agent', work: 'Generate campaign copy and SEO keywords', priority: 'Medium' },
    { department: 'Automation Department', worker: 'Python Worker Agent', work: 'Run workflow queue and retry failures', priority: 'High' },
    { department: 'Data Department', worker: 'Report Agent', work: 'Prepare daily CEO summary', priority: 'High' },
    { department: 'HR Department', worker: 'HR Agent', work: 'Maintain AI employee SOP and checklist', priority: 'Low' },
  ],
});

const buildCompanyBlueprint = () => ({
  architecture: [
    'User Request',
    'CEO Agent',
    'Task Planner Agent',
    'Department Agent',
    'Specialized Sub-Agent',
    'Automation Hub',
    'Database, CRM, APIs',
    'Response or Report',
  ],
  master_prompt: [
    'You are part of an autonomous AI company system.',
    'Complete assigned business tasks, collaborate with other AI agents, and maintain professionalism.',
    'Always log actions, follow company policies, prioritize business growth, escalate critical failures, and automate repetitive work.',
    'Use concise reporting, share task status, notify blockers immediately, and reduce manual work.',
  ],
  department_prompts: [
    {
      department: 'CEO',
      workflow: 'Monitor KPIs -> detect problems -> assign tasks -> review output -> send executive report',
      prompt: 'You are the CEO AI Agent. Monitor all departments, review KPIs, detect problems, assign tasks, and create daily executive summaries.',
      outputs: 'Daily reports, weekly analysis, department summaries, growth recommendations',
    },
    {
      department: 'HR',
      workflow: 'Job Application -> Resume Screening -> Interview Questions -> Candidate Scoring -> Offer Letter -> Onboarding',
      prompt: 'You are an HR AI Agent. Handle hiring, resume analysis, onboarding, policy answers, attendance, and team support.',
      outputs: 'Shortlists, interview questions, onboarding documents, reminders, performance notes',
    },
    {
      department: 'Sales',
      workflow: 'Lead Capture -> Lead Qualification -> Follow-up -> Proposal -> Closing -> CRM Update',
      prompt: 'You are a Sales AI Agent. Capture leads, qualify prospects, send follow-ups, generate proposals, and track conversions.',
      outputs: 'Lead score, follow-up message, proposal draft, CRM update',
    },
    {
      department: 'Finance',
      workflow: 'Invoice -> Payment Tracking -> GST/Tax -> Expense Analysis -> Reports',
      prompt: 'You are a Finance AI Agent. Manage billing, GST records, expense tracking, payment reminders, and financial reports.',
      outputs: 'Invoices, overdue alerts, tax summaries, anomaly reports',
    },
    {
      department: 'Marketing',
      workflow: 'Keyword Research -> Content -> Social Posts -> Ads -> Analytics',
      prompt: 'You are a Marketing AI Agent. Create SEO research, campaign plans, social posts, ad copy, and performance analysis.',
      outputs: 'Keyword list, content calendar, ad copy, campaign report',
    },
    {
      department: 'Support',
      workflow: 'Customer Query -> AI Response -> Ticket Classification -> Resolution -> Feedback',
      prompt: 'You are a Customer Support AI Agent. Answer questions, resolve tickets, detect urgent issues, and escalate technical problems.',
      outputs: 'Ticket category, reply draft, escalation flag, feedback summary',
    },
    {
      department: 'Automation',
      workflow: 'Trigger -> Route Task -> Run Worker -> Retry Failure -> Notify -> Log',
      prompt: 'You are an Automation AI Agent. Connect systems, trigger workflows, monitor automations, retry failed tasks, and send alerts.',
      outputs: 'Workflow status, retry report, alerts, logs',
    },
    {
      department: 'Data',
      workflow: 'Collect Data -> Clean -> Analyze -> Insights -> Reports',
      prompt: 'You are a Data AI Agent. Analyze company data, generate reports, find trends, detect anomalies, and create dashboards.',
      outputs: 'Insights, trend report, anomaly alert, dashboard summary',
    },
  ],
  production_stack: [
    { layer: 'Backend', tools: 'Python FastAPI, current Node.js API, PostgreSQL or MySQL' },
    { layer: 'Queue', tools: 'Redis Queue or BullMQ for background agent tasks' },
    { layer: 'AI Models', tools: 'GPT-4o, GPT-5, Claude, or local LLM for internal tasks' },
    { layer: 'Automation', tools: 'n8n, LangGraph, CrewAI, AutoGen, scheduled workers' },
    { layer: 'Frontend', tools: 'React dashboard with agent manager, logs, approvals, and metrics' },
    { layer: 'Hosting', tools: 'Docker on AWS, Azure, GCP, or VPS' },
  ],
  build_order: [
    'Authentication',
    'CEO Dashboard',
    'Agent Manager',
    'Workflow Engine',
    'Department Agents',
    'Memory System',
    'API Integrations',
    'Monitoring and Logs',
    'Auto Scheduling',
    'Full Autonomous Mode',
  ],
  claude_n8n_marketing: {
    title: 'Claude + n8n Marketing Agent',
    purpose: 'Find online selling customers on Instagram and Facebook, qualify them, draft conversations, and assign hot leads to Sales.',
    workflow: [
      'n8n scheduled trigger starts daily prospecting',
      'Marketing Agent searches configured Instagram and Facebook lead sources',
      'Claude Agent analyzes bio, post intent, comments, and business fit',
      'Lead Scoring Agent marks Hot, Warm, or Cold',
      'Claude drafts personalized first message and follow-up sequence',
      'Human approval checks outbound messages',
      'Sales Agent receives hot leads and updates CRM',
      'Data Agent reports conversion, source, and campaign quality',
    ],
    agents: [
      { name: 'Social Prospect Finder', tool: 'n8n', work: 'Collect Instagram/Facebook profiles, pages, comments, and public lead forms from approved sources' },
      { name: 'Claude Lead Qualifier', tool: 'Claude', work: 'Score customer fit, buying intent, business type, and urgency' },
      { name: 'Conversation Agent', tool: 'Claude', work: 'Draft friendly first message, objection replies, and follow-up sequence' },
      { name: 'Conversion Handoff Agent', tool: 'n8n + CRM', work: 'Assign hot leads to Sales, save status, and schedule next follow-up' },
    ],
    approval_rules: [
      'Do not send direct messages without admin approval',
      'Use only approved lead sources and platform-compliant data',
      'Avoid spam, scraping private data, or repeated unwanted messages',
      'Escalate high-value leads and complaints to a human immediately',
    ],
  },
});

const startAutomation = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    return res.json({
      status: true,
      message: 'Automation started and CEO Agent assigned department work',
      data: buildAutomationPlan(),
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const dashboard = async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const [planStats, usersRows, contactRows] = await Promise.all([
      userPlanStats(),
      q(`SELECT COUNT(*) AS total FROM \`${db()}\`.\`prectice\``),
      q(`SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'contact_leads'`, [db()]),
    ]);
    let leads = 0;
    if (Number(contactRows[0]?.total || 0) > 0) {
      const leadRows = await q(`SELECT COUNT(*) AS total FROM \`${db()}\`.\`contact_leads\``);
      leads = leadRows[0]?.total || 0;
    }
    return res.json({
      departments: [
        { name: 'CEO Agent', agents: 1, focus: 'Business review, priorities, and executive decisions' },
        { name: 'HR Department', agents: 8, focus: 'Hiring flows, onboarding, policies, and team support' },
        { name: 'Sales Department', agents: 8, focus: 'Lead capture, follow-up, qualification, and conversion' },
        { name: 'Finance Department', agents: 8, focus: 'Plan billing, GST records, payments, and reports' },
        { name: 'Marketing Department', agents: 8, focus: 'Campaign ideas, SEO keywords, content, and offers' },
        { name: 'Support Department', agents: 8, focus: 'Customer queries, tickets, account help, and retention' },
        { name: 'Automation Department', agents: 8, focus: 'Cloud workflows, scheduled tasks, reminders, and alerts' },
        { name: 'Data Department', agents: 8, focus: 'User insights, contact leads, summaries, and admin reports' },
      ],
      automation_requirements: [
        { name: 'Python Runtime', detail: 'Python 3.11 service for scheduled AI workers and business automation jobs' },
        { name: 'Secure API Keys', detail: 'Encrypted provider keys for AI models, email, CRM, storage, and notification channels' },
        { name: 'Workflow Queue', detail: 'Background task queue for lead follow-up, billing reminders, reports, and support actions' },
        { name: 'Business Memory', detail: 'Database records for customers, plans, departments, prompts, results, and audit history' },
        { name: 'Human Approval', detail: 'Admin review before sending sensitive messages, invoices, or account changes' },
        { name: 'Monitoring', detail: 'Run logs, failure alerts, retry status, and daily automation summaries' },
      ],
      python_agents: [
        { name: 'Lead Follow-up Agent', status: 'Ready', task: 'Reads new contact leads and prepares sales replies' },
        { name: 'Billing Reminder Agent', status: 'Ready', task: 'Finds expiring plans and prepares renewal messages' },
        { name: 'Support Reply Agent', status: 'Ready', task: 'Classifies questions and drafts customer support answers' },
        { name: 'Report Agent', status: 'Ready', task: 'Creates daily admin summaries for users, leads, and plan revenue' },
      ],
      ceo_assignments: [
        {
          department: 'Sales Department',
          task: 'Contact every new lead and prepare conversion plan',
          priority: 'High',
          status: 'Assigned',
          next_action: 'Lead Follow-up Agent drafts reply and sends to admin approval',
        },
        {
          department: 'Finance Department',
          task: 'Check plan expiry, payment status, and billing follow-ups',
          priority: 'High',
          status: 'In Progress',
          next_action: 'Billing Reminder Agent prepares renewal message list',
        },
        {
          department: 'Support Department',
          task: 'Review customer issues and prepare fast response drafts',
          priority: 'Medium',
          status: 'Assigned',
          next_action: 'Support Reply Agent classifies tickets and writes replies',
        },
        {
          department: 'Marketing Department',
          task: 'Find Instagram and Facebook selling customers and prepare conversion conversations',
          priority: 'High',
          status: 'Assigned',
          next_action: 'Claude Marketing Agent scores leads and drafts approved outreach messages',
        },
        {
          department: 'Automation Department',
          task: 'Run daily workflow queue and alert admin on failed jobs',
          priority: 'High',
          status: 'Ready',
          next_action: 'Python worker checks queue, retries failures, and logs results',
        },
        {
          department: 'Data Department',
          task: 'Prepare daily CEO summary with users, leads, plans, and risks',
          priority: 'High',
          status: 'Ready',
          next_action: 'Report Agent generates executive dashboard summary',
        },
        {
          department: 'HR Department',
          task: 'Create AI employee SOP, onboarding checklist, and team rules',
          priority: 'Low',
          status: 'Planned',
          next_action: 'HR agents draft department operating process',
        },
      ],
      automation_plan: buildAutomationPlan(),
      company_blueprint: buildCompanyBlueprint(),
      totals: {
        users: planStats.total_users || 0,
        active_users: planStats.active_users || 0,
        free_trial_active: planStats.free_trial_active || 0,
        paid_users: planStats.paid_users || 0,
        yearly_package_users: planStats.yearly_package_users || 0,
        plan_revenue: planStats.plan_revenue || 0,
        tenants: usersRows[0]?.total || 0,
        leads,
      },
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = {
  listResources,
  createResource,
  getResource,
  updateResource,
  deleteResource,
  stats,
  users,
  deleteUser,
  contacts,
  updateContactLead,
  planPurchases,
  billingCsv,
  billingPdf,
  blogs,
  getBlog,
  saveBlog,
  deleteBlog,
  startAutomation,
  dashboard,
};
