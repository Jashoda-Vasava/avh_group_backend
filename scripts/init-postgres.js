require('dotenv').config();

const fs = require('fs');
const path = require('path');
const db = require('../config/database');

const schemaPath = path.join(__dirname, '..', 'sql', 'create_auth_tables.sql');

const main = async () => {
  const sql = fs.readFileSync(schemaPath, 'utf8');
  const schema = String(process.env.PGSCHEMA || process.env.DBFRONTADMIN || 'stage_avh_admin').replace(/\.$/, '').replace(/"/g, '""');
  await db.pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  await db.pool.query(sql);
  const result = await db.pool.query('SELECT current_database() AS database, current_schema() AS schema');
  console.log(`PostgreSQL connected: database=${result.rows[0].database}, schema=${result.rows[0].schema}`);
};

main()
  .catch((error) => {
    console.error('PostgreSQL init failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
