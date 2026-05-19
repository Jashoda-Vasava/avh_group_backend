const con = require('../config/database');
const { getHspDBADMINName } = require('../function/dbFuncation');

const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const db = () => getHspDBADMINName().replace(/\.$/, '');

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

const listPlatforms = async (_req, res) => {
  try {
    await ensurePlatformPriceColumns();
    const rows = await q(
      `SELECT id, name, status, monthly_price, annual_price, trial_days
         FROM \`${db()}\`.\`platforms\`
        WHERE COALESCE(status, 1) = 1
        ORDER BY id ASC`
    );

    return res.json({
      status: true,
      data: rows.map((row) => ({
        id: String(row.id),
        value: String(row.name || '').trim().toLowerCase().replace(/\s+/g, '-'),
        label: row.name,
        status: row.status,
        monthly_price: Number(row.monthly_price || 0),
        annual_price: Number(row.annual_price || 0),
        trial_days: Number(row.trial_days || 0),
      })),
    });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = { listPlatforms };
