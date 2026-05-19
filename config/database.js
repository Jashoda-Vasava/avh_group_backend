require('dotenv').config();

const { Pool } = require('pg');

const database =
  String(
    process.env.PGDATABASE ||
    process.env.DBNAME ||
    'postgres'
  ).replace(/\.$/, '');
const adminSchema = String(process.env.PGSCHEMA || process.env.DBFRONTADMIN || 'stage_avh_admin').replace(/\.$/, '');
const pgUser = String(process.env.PGUSER || 'postgres');
const pgPassword = process.env.PGPASSWORD;

if (pgPassword === undefined || pgPassword === '') {
  console.error('PostgreSQL password missing. Add PGPASSWORD=your_postgres_password to backend/.env');
}

const pool = new Pool({
  host: process.env.PGHOST || 'localhost',
  port: Number(process.env.PGPORT || process.env.DBPORT || 5432),
  user: pgUser,
  password: String(pgPassword || ''),
  database,
  options: `-c search_path=${adminSchema},public`,
  max: Number(process.env.PGPOOLMAX || 10),
  ssl: String(process.env.PGSSL || '').toLowerCase() === 'true'
    ? { rejectUnauthorized: false }
    : undefined,
});

pool.on('connect', () => {
  console.log(`Connected to PostgreSQL database: ${database}`);
});

pool.on('error', (err) => {
  console.error('PostgreSQL pool error:', err.message);
});

const escapeIdentifier = (identifier) =>
  `"${String(identifier).replace(/"/g, '""')}"`;

const escape = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (value instanceof Date) return `'${value.toISOString().replace(/'/g, "''")}'`;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return `'${String(value).replace(/'/g, "''")}'`;
};

const addMysqlInfoSchemaAliases = (row) => {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    TABLE_SCHEMA: row.TABLE_SCHEMA ?? row.table_schema,
    TABLE_NAME: row.TABLE_NAME ?? row.table_name,
    COLUMN_NAME: row.COLUMN_NAME ?? row.column_name,
  };
};

const normalizeCreateTable = (sql) =>
  sql
    .replace(/"?id"?\s+bigint\(\d+\)\s+UNSIGNED\s+NOT\s+NULL\s+AUTO_INCREMENT/gi, '"id" BIGSERIAL NOT NULL')
    .replace(/"?id"?\s+int\(\d+\)\s+NOT\s+NULL\s+AUTO_INCREMENT/gi, '"id" SERIAL NOT NULL')
    .replace(/\bbigint\(\d+\)\s+UNSIGNED/gi, 'bigint')
    .replace(/\bint\(\d+\)/gi, 'integer')
    .replace(/\btinyint\(\d+\)/gi, 'smallint')
    .replace(/\bdatetime\b/gi, 'timestamp')
    .replace(/\blongtext\b/gi, 'text')
    .replace(/\s+ON\s+UPDATE\s+CURRENT_TIMESTAMP/gi, '')
    .replace(/,\s*KEY\s+"[^"]+"\s*\([^)]+\)/gi, '')
    .replace(/,\s*KEY\s+\w+\s*\([^)]+\)/gi, '')
    .replace(/UNIQUE\s+KEY\s+"([^"]+)"\s*\(([^)]+)\)/gi, 'CONSTRAINT "$1" UNIQUE ($2)')
    .replace(/UNIQUE\s+KEY\s+(\w+)\s*\(([^)]+)\)/gi, 'CONSTRAINT "$1" UNIQUE ($2)')
    .replace(/\)\s*ENGINE\s*=\s*\w+.*$/gis, ')');

const normalizeSchemaIndexes = (sql) => {
  const indexes = [];
  let next = sql.replace(/,\s*KEY\s+"?([\w]+)"?\s*\(([^)]+)\)/gi, (_match, name, columns) => {
    indexes.push({ name, columns });
    return '';
  });

  if (indexes.length === 0) return next;

  const tableMatch = next.match(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+((?:"[^"]+"\.)?"[^"]+"|\w+)/i);
  if (!tableMatch) return next;

  const tableName = tableMatch[1];
  const indexSql = indexes
    .map((index) => `CREATE INDEX IF NOT EXISTS ${escapeIdentifier(index.name)} ON ${tableName} (${index.columns});`)
    .join('\n');

  return `${next};\n${indexSql}`;
};

const normalizeSqlSyntax = (sql) => {
  let next = String(sql);

  next = next.replace(/`/g, '"');
  next = next.replace(/CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS\s+"([^"]+)"(?:\s+DEFAULT\s+CHARACTER\s+SET\s+\w+)?(?:\s+COLLATE\s+\w+)?/gi, 'CREATE SCHEMA IF NOT EXISTS "$1"');
  next = next.replace(/INSERT\s+IGNORE\s+INTO/gi, 'INSERT INTO');
  next = next.replace(/\bIFNULL\s*\(/gi, 'COALESCE(');
  next = next.replace(/\bCURDATE\s*\(\s*\)/gi, 'CURRENT_DATE');
  next = next.replace(/\bNOW\s*\(\s*\)/gi, 'CURRENT_TIMESTAMP');
  next = next.replace(/\bCURRENT_TIMESTAMP\s*\(\s*\)/gi, 'CURRENT_TIMESTAMP');
  next = next.replace(/ON\s+DUPLICATE\s+KEY\s+UPDATE/gi, 'ON CONFLICT (user_id, platform_id, sku) DO UPDATE SET');
  next = next.replace(/\bVALUES\s*\(\s*([a-zA-Z_][\w]*)\s*\)/g, 'EXCLUDED.$1');
  next = next.replace(/\bWHERE\s+1\b/gi, 'WHERE TRUE');
  next = next.replace(/\bDATE_FORMAT\s*\(([^,]+),\s*["']%Y-%m["']\s*\)/gi, "TO_CHAR($1::timestamp, 'YYYY-MM')");
  next = next.replace(/\bDATE_FORMAT\s*\(([^,]+),\s*["']%Y["']\s*\)/gi, "TO_CHAR($1::timestamp, 'YYYY')");
  next = next.replace(/\bDATE\s*\(([^)]+)\)/gi, 'DATE($1)');
  next = next.replace(/\s+AFTER\s+"?[\w]+"?/gi, '');

  if (/CREATE\s+TABLE/i.test(next)) {
    next = normalizeCreateTable(next);
    next = normalizeSchemaIndexes(next);
  }

  next = next
    .replace(/\bbigint\(\d+\)\s+UNSIGNED/gi, 'bigint')
    .replace(/\bint\(\d+\)/gi, 'integer')
    .replace(/\btinyint\(\d+\)/gi, 'smallint')
    .replace(/\bdatetime\b/gi, 'timestamp');

  next = next.replace(/\bLIMIT\s+(\d+)\s*,\s*(\d+)/gi, 'LIMIT $2 OFFSET $1');

  if (/INSERT\s+INTO/i.test(next) && /INSERT\s+IGNORE\s+INTO/i.test(String(sql)) && !/ON\s+CONFLICT/i.test(next)) {
    next = `${next.trim()} ON CONFLICT DO NOTHING`;
  }

  if (/^\s*INSERT\s+INTO/i.test(next) && /\bVALUES\b/i.test(next) && !/\bRETURNING\b/i.test(next)) {
    next = next.trim().replace(/;$/, '');
    if (/ON\s+CONFLICT[\s\S]+DO\s+NOTHING/i.test(next)) {
      next = `${next} RETURNING id`;
    } else if (/ON\s+CONFLICT[\s\S]+DO\s+UPDATE\s+SET/i.test(next)) {
      next = `${next} RETURNING id`;
    } else {
      next = `${next} RETURNING id`;
    }
  }

  return next;
};

const mysqlPlaceholdersToPg = (sql, params = []) => {
  const values = [];
  let index = 0;
  let output = '';
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const prev = sql[i - 1];

    if (char === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
    if (char === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;

    if (char === '?' && !inSingle && !inDouble) {
      values.push(params[index]);
      output += `$${values.length}`;
      index += 1;
    } else {
      output += char;
    }
  }

  return { sql: output, params: values };
};

let schemaReady;

const ensureAdminSchema = () => {
  if (!schemaReady) {
    schemaReady = pool.query(`CREATE SCHEMA IF NOT EXISTS ${escapeIdentifier(adminSchema)}`);
  }
  return schemaReady;
};

const runQuery = async (sql, params = []) => {
  await ensureAdminSchema();
  const normalizedParams = Array.isArray(params)
    ? params
    : params === undefined
      ? []
      : [params];
  const normalizedSql = normalizeSqlSyntax(sql);
  const query = mysqlPlaceholdersToPg(normalizedSql, normalizedParams);
  let result;
  try {
    result = await pool.query(query.sql, query.params);
  } catch (error) {
    console.error('PostgreSQL query failed:', error.message);
    console.error('SQL:', query.sql);
    console.error('Params:', query.params);
    throw error;
  }
  const rows = result.rows.map(addMysqlInfoSchemaAliases);

  rows.affectedRows = result.rowCount || 0;
  rows.insertId = rows[0]?.id;

  return rows;
};

const query = (sql, params, callback) => {
  let queryParams = params;
  let cb = callback;

  if (typeof params === 'function') {
    cb = params;
    queryParams = [];
  }

  const executedSql = normalizeSqlSyntax(sql);

  runQuery(sql, queryParams)
    .then((rows) => {
      if (cb) cb(null, rows);
    })
    .catch((err) => {
      if (cb) cb(err);
    });

  return { sql: executedSql };
};

module.exports = {
  query,
  escape,
  escapeId: escapeIdentifier,
  end: () => pool.end(),
  pool,
};
