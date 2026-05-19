const con = require('../config/database');
const { getHspDBADMINName } = require('../function/dbFuncation');

const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const db = () => getHspDBADMINName().replace(/\.$/, '');

const ensureTable = async () => {
  await q(`
    CREATE TABLE IF NOT EXISTS \`${db()}\`.\`contact_leads\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      name varchar(150) NOT NULL,
      email varchar(191) NOT NULL,
      phone varchar(20) DEFAULT NULL,
      message text NOT NULL,
      status varchar(30) NOT NULL DEFAULT 'new',
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_contact_leads_email (email)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
};

const createLead = async (req, res) => {
  try {
    const { name, email, phone, message } = req.body || {};
    if (!name || !email || !message) {
      return res.status(400).json({ status: false, message: 'name, email and message are required' });
    }
    await ensureTable();
    await q(
      `INSERT INTO \`${db()}\`.\`contact_leads\` (name, email, phone, message) VALUES (?, ?, ?, ?)`,
      [String(name).trim(), String(email).trim().toLowerCase(), phone || null, String(message).trim()]
    );
    return res.status(201).json({ status: true, message: 'Lead saved successfully' });
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
};

module.exports = { createLead, ensureTable };
