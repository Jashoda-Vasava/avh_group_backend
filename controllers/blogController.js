const con = require('../config/database');
const { getHspDBADMINName } = require('../function/dbFuncation');
const { seedDefaultBlogs } = require('./blogSeeds');

const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const db = () => getHspDBADMINName().replace(/\.$/, '');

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

const listBlogs = async (_req, res) => {
  try {
    await ensureBlogTable();
    const rows = await q(
      `SELECT id, title, slug, excerpt, status, createdate, updatedate
         FROM \`${db()}\`.\`blogs\`
        WHERE status = 'published'
        ORDER BY updatedate DESC, id DESC`
    );
    return res.json({ status: true, data: rows });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

const getBlog = async (req, res) => {
  try {
    await ensureBlogTable();
    const rows = await q(
      `SELECT * FROM \`${db()}\`.\`blogs\`
        WHERE slug = ? AND status = 'published'
        LIMIT 1`,
      [req.params.slug]
    );
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Blog not found' });
    return res.json({ status: true, data: rows[0] });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = { listBlogs, getBlog, ensureBlogTable };
