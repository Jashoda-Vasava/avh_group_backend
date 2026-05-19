const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');
const fs     = require('fs');
const path   = require('path');
const con    = require('../config/database');
const { generateOtp, sendOtpEmail, sendMail } = require('../function/mailer');
const { getHspDBADMINName, getHspDBName } = require('../function/dbFuncation');
const { insertRecord } = require('../function/executeQuery');
const { createBillingInvoicePdf } = require('../function/invoicePdf');

/* ── config ──────────────────────────────────────────────────────────────── */
const USERS_TABLE    = 'users';
const PRECTICE_TABLE = 'prectice';
const JWT_SECRET     = process.env.JWT_SECRET || 'stage-avh-secret';
const OTP_EXPIRE_MIN = 10;
const PRECTICE_PFX   = 'PRC';

/* ── promise wrapper ─────────────────────────────────────────────────────── */
const q = (sql, params = []) =>
  new Promise((resolve, reject) =>
    con.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );

const isValidPhone = (phone) => /^\d{10}$/.test(String(phone || '').trim());

const uploadRoot = () => path.join(__dirname, '..', 'public', 'job_uploads');

const safeUploadName = (name) => `${Date.now()}-${String(name || 'file')
  .replace(/[^a-zA-Z0-9._-]/g, '-')
  .replace(/-+/g, '-')
  .slice(-120)}`;

const saveUpload = async (file, folder, allowedExts) => {
  if (!file) return null;
  const ext = path.extname(file.name || '').toLowerCase();
  if (allowedExts && !allowedExts.includes(ext)) {
    throw new Error(`Invalid file type. Allowed: ${allowedExts.join(', ')}`);
  }
  const dir = path.join(uploadRoot(), folder);
  fs.mkdirSync(dir, { recursive: true });
  const filename = safeUploadName(file.name);
  const fullPath = path.join(dir, filename);
  await file.mv(fullPath);
  return `/job_uploads/${folder}/${filename}`;
};

const deleteUpload = (relativePath) => {
  if (!relativePath) return;
  const normalized = String(relativePath).replace(/^\/+/, '').replace(/\\/g, '/');
  if (!normalized.startsWith('job_uploads/')) return;
  const target = path.resolve(path.join(__dirname, '..', 'public', normalized));
  const root = path.resolve(uploadRoot());
  if (!target.startsWith(root)) return;
  if (fs.existsSync(target)) fs.unlinkSync(target);
};



const ensurePrecticeForUser = async (user) => {
  const db_name = getHspDBADMINName();
  const precticeTable = `${db_name}${PRECTICE_TABLE}`;
  const existing = await q(
    `SELECT id, prectice_id FROM ${precticeTable}
      WHERE user_id = ? OR email_id = ? LIMIT 1`,
    [user.id, user.email_id]
  );

  if (existing.length > 0) {
    return existing[0].prectice_id;
  }

  const prectice_id = user.id

  const insertData = {
    user_id: user.id,
    prectice_id,
    full_name: user.full_name,
    pasword: user.pasword,
    email_id: user.email_id,
    phone: user.phone,
    platform_id: user.platform_id || null,
    createdate: new Date(),
    updatedate: new Date(),
  };
  await insertRecord(precticeTable, insertData);
  return prectice_id;
};

const upsertPrecticeForStaffUser = async (staffUser, parentUser) => {
  const db_name = getHspDBADMINName();
  const precticeTable = `${db_name}${PRECTICE_TABLE}`;
  const usersTable = `${db_name}${USERS_TABLE}`;
  let parentPrecticeId = parentUser.prectice_id || null;
  if (!parentPrecticeId) {
    const parentRows = await q(
      `SELECT u.id, u.full_name, u.pasword, u.email_id, u.phone, u.platform_id, p.prectice_id
         FROM ${usersTable} u
         LEFT JOIN ${precticeTable} p ON p.user_id = u.id
        WHERE u.id = ? LIMIT 1`,
      [parentUser.id]
    );
    if (parentRows.length) {
      parentPrecticeId = parentRows[0].prectice_id || await ensurePrecticeForUser(parentRows[0]);
    }
  }
  parentPrecticeId = parentPrecticeId || parentUser.id;
  const existing = await q(
    `SELECT id FROM ${precticeTable} WHERE user_id = ? OR email_id = ? LIMIT 1`,
    [staffUser.id, staffUser.email_id]
  );
  const values = [
    parentPrecticeId,
    staffUser.full_name,
    staffUser.pasword,
    staffUser.email_id,
    staffUser.phone,
    staffUser.allowed_platform_ids || staffUser.platform_id || parentUser.platform_id || null,
  ];
  if (existing.length) {
    await q(
      `UPDATE ${precticeTable}
          SET prectice_id = ?, full_name = ?, pasword = ?, email_id = ?, phone = ?, platform_id = ?, updatedate = NOW()
        WHERE id = ?`,
      [...values, existing[0].id]
    );
  } else {
    await q(
      `INSERT INTO ${precticeTable}
        (user_id, prectice_id, full_name, pasword, email_id, phone, platform_id, createdate, updatedate)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [staffUser.id, ...values]
    );
  }
  return parentPrecticeId;
};

const formatDateTime = (date) => {
  const pad = (value) => String(value).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const otpExpiry = () => {
  const expiry = new Date();
  expiry.setMinutes(expiry.getMinutes() + OTP_EXPIRE_MIN);
  return formatDateTime(expiry);
};

const ensurePlanPurchaseTable = async () => {
  const dbName = getHspDBADMINName().replace(/\.$/, '');
  await q(`
    CREATE TABLE IF NOT EXISTS \`${dbName}\`.\`user_plan_purchases\` (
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

const ensureUserGstColumn = async () => {
  const dbName = getHspDBADMINName().replace(/\.$/, '');
  const rows = await q(
    `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'gst_id'
      LIMIT 1`,
    [dbName]
  );

  if (rows.length === 0) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN gst_id varchar(32) DEFAULT NULL AFTER pasword`);
  }
};

const ensureUserAccountColumns = async () => {
  const dbName = getHspDBADMINName().replace(/\.$/, '');
  const columns = await q(
    `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users'
        AND COLUMN_NAME IN ('account_type', 'parent_user_id', 'manager_id', 'salary', 'position', 'work', 'allowed_platform_ids', 'permissions')`,
    [dbName]
  );
  const existing = new Set(columns.map((row) => row.COLUMN_NAME));
  if (!existing.has('account_type')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN account_type varchar(30) NOT NULL DEFAULT 'main_user' AFTER platform_id`);
  }
  if (!existing.has('parent_user_id')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN parent_user_id bigint(20) UNSIGNED DEFAULT NULL AFTER account_type`);
  }
  if (!existing.has('manager_id')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN manager_id bigint(20) UNSIGNED DEFAULT NULL AFTER parent_user_id`);
  }
  if (!existing.has('salary')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN salary decimal(12,2) DEFAULT NULL AFTER manager_id`);
  }
  if (!existing.has('position')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN position varchar(150) DEFAULT NULL AFTER salary`);
  }
  if (!existing.has('work')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN work varchar(500) DEFAULT NULL AFTER position`);
  }
  if (!existing.has('allowed_platform_ids')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN allowed_platform_ids varchar(500) DEFAULT NULL AFTER work`);
  }
  if (!existing.has('permissions')) {
    await q(`ALTER TABLE \`${dbName}\`.\`users\` ADD COLUMN permissions text DEFAULT NULL AFTER allowed_platform_ids`);
  }
};

const ensureWorkspaceDatabase = async (ownerId) => {
  const dbName = getHspDBName(ownerId).replace(/\.$/, '');
  await q(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
  return dbName;
};

const ensureStaffWorkflowTables = async (ownerId) => {
  const dbName = await ensureWorkspaceDatabase(ownerId);
  await q(`
    CREATE TABLE IF NOT EXISTS \`${dbName}\`.\`staff_notifications\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      owner_user_id bigint(20) UNSIGNED NOT NULL,
      assigned_to bigint(20) UNSIGNED DEFAULT NULL,
      title varchar(255) NOT NULL,
      message text DEFAULT NULL,
      notification_type varchar(50) NOT NULL DEFAULT 'task',
      channel varchar(50) NOT NULL DEFAULT 'app',
      status varchar(30) NOT NULL DEFAULT 'pending',
      is_seen tinyint(1) NOT NULL DEFAULT 0,
      reply_message text DEFAULT NULL,
      replied_by bigint(20) UNSIGNED DEFAULT NULL,
      replied_at datetime DEFAULT NULL,
      due_date date DEFAULT NULL,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_staff_notifications_owner (owner_user_id),
      KEY idx_staff_notifications_assigned_to (assigned_to)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
  const notificationColumns = [
    ['is_seen', 'is_seen tinyint(1) NOT NULL DEFAULT 0'],
    ['reply_message', 'reply_message text DEFAULT NULL'],
    ['replied_by', 'replied_by bigint(20) UNSIGNED DEFAULT NULL'],
    ['replied_at', 'replied_at datetime DEFAULT NULL'],
  ];
  for (const [column, ddl] of notificationColumns) {
    const rows = await q(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'staff_notifications' AND COLUMN_NAME = ? LIMIT 1`,
      [dbName, column]
    );
    if (rows.length === 0) await q(`ALTER TABLE \`${dbName}\`.\`staff_notifications\` ADD COLUMN ${ddl}`);
  }
  await q(`
    CREATE TABLE IF NOT EXISTS \`${dbName}\`.\`staff_leave_requests\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      owner_user_id bigint(20) UNSIGNED NOT NULL,
      user_id bigint(20) UNSIGNED NOT NULL,
      manager_id bigint(20) UNSIGNED DEFAULT NULL,
      leave_type varchar(80) DEFAULT NULL,
      start_date date NOT NULL,
      end_date date NOT NULL,
      reason text DEFAULT NULL,
      status varchar(30) NOT NULL DEFAULT 'pending',
      approval_note text DEFAULT NULL,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_staff_leave_owner (owner_user_id),
      KEY idx_staff_leave_user (user_id),
      KEY idx_staff_leave_manager (manager_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
};

const ensureJobPortalTables = async (ownerId) => {
  const dbName = await ensureWorkspaceDatabase(ownerId);
  await q(`
    CREATE TABLE IF NOT EXISTS \`${dbName}\`.\`job_posts\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      owner_user_id bigint(20) UNSIGNED NOT NULL,
      title varchar(255) NOT NULL,
      position varchar(150) DEFAULT NULL,
      location varchar(150) DEFAULT NULL,
      salary varchar(100) DEFAULT NULL,
      job_type varchar(80) DEFAULT NULL,
      state_id int(11) DEFAULT NULL,
      city_id int(11) DEFAULT NULL,
      company_logo varchar(500) DEFAULT NULL,
      description text DEFAULT NULL,
      status varchar(30) NOT NULL DEFAULT 'open',
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_job_posts_owner (owner_user_id),
      KEY idx_job_posts_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
  await q(`
    CREATE TABLE IF NOT EXISTS \`${dbName}\`.\`job_applications\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      job_id bigint(20) UNSIGNED NOT NULL,
      owner_user_id bigint(20) UNSIGNED NOT NULL,
      applicant_user_id bigint(20) UNSIGNED DEFAULT NULL,
      full_name varchar(150) NOT NULL,
      email_id varchar(191) NOT NULL,
      phone varchar(20) NOT NULL,
      experience varchar(100) DEFAULT NULL,
      expected_salary varchar(100) DEFAULT NULL,
      resume_file varchar(500) DEFAULT NULL,
      image_file varchar(500) DEFAULT NULL,
      note text DEFAULT NULL,
      status varchar(30) NOT NULL DEFAULT 'applied',
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_job_applications_job (job_id),
      KEY idx_job_applications_owner (owner_user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
  const jobColumns = [
    ['state_id', 'state_id int(11) DEFAULT NULL'],
    ['city_id', 'city_id int(11) DEFAULT NULL'],
    ['company_logo', 'company_logo varchar(500) DEFAULT NULL'],
  ];
  for (const [column, ddl] of jobColumns) {
    const rows = await q(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'job_posts' AND COLUMN_NAME = ? LIMIT 1`,
      [dbName, column]
    );
    if (rows.length === 0) await q(`ALTER TABLE \`${dbName}\`.\`job_posts\` ADD COLUMN ${ddl}`);
  }
  const applicationColumns = [
    ['resume_file', 'resume_file varchar(500) DEFAULT NULL'],
    ['image_file', 'image_file varchar(500) DEFAULT NULL'],
  ];
  for (const [column, ddl] of applicationColumns) {
    const rows = await q(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'job_applications' AND COLUMN_NAME = ? LIMIT 1`,
      [dbName, column]
    );
    if (rows.length === 0) await q(`ALTER TABLE \`${dbName}\`.\`job_applications\` ADD COLUMN ${ddl}`);
  }
};

const normalizeAccountType = (value) => {
  const type = String(value || 'main_user').trim().toLowerCase().replace(/[^a-z]+/g, '_');
  if (['manager', 'manager_user'].includes(type)) return 'manager';
  if (['sub_user', 'subuser', 'staff'].includes(type)) return 'sub_user';
  return 'main_user';
};

const accountTypeLabel = (value) => ({
  main_user: 'Main User',
  manager: 'Manager',
  sub_user: 'Sub User',
}[normalizeAccountType(value)]);

const DEFAULT_STAFF_PERMISSIONS = ['dashboard', 'uploads', 'orders', 'products', 'inventory'];
const ALL_STAFF_PERMISSIONS = [
  'dashboard',
  'uploads',
  'orders',
  'products',
  'product-summary',
  'product-name-ai',
  'inventory',
  'gst',
  'analytics',
  'business-health',
  'khata-book',
  'jobs',
];

const normalizeIdCsv = (value) => String(value || '')
  .split(',')
  .map((id) => String(id).trim())
  .filter(Boolean)
  .filter((id, index, list) => list.indexOf(id) === index)
  .join(',');

const normalizePermissions = (value) => {
  const raw = Array.isArray(value)
    ? value
    : String(value || '').split(',');
  const valid = raw
    .map((item) => String(item || '').trim())
    .filter((item) => ALL_STAFF_PERMISSIONS.includes(item));
  const unique = valid.filter((item, index, list) => list.indexOf(item) === index);
  return unique.length > 0 ? unique : DEFAULT_STAFF_PERMISSIONS;
};

const parsePermissions = (value) => {
  if (!value) return DEFAULT_STAFF_PERMISSIONS;
  try {
    const parsed = JSON.parse(value);
    return normalizePermissions(parsed);
  } catch {
    return normalizePermissions(value);
  }
};

const normalizeGstId = (value) => String(value || '').trim().toUpperCase();
const isValidGstId = (value) => /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(normalizeGstId(value));

const planAmount = (value) => {
  const parsed = Number(String(value || '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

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
  const diff = Math.floor((upto - startDate) / 86400000) + 1;
  return Math.max(diff, 0);
};

const makePdf = (title, lines) => {
  const pageLines = lines.slice(0, 46);
  const streamLines = [
    'BT',
    '/F1 18 Tf',
    `50 790 Td (${pdfText(title)}) Tj`,
    '/F1 10 Tf',
  ];
  let y = 758;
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

const planNameFromDates = (price, start, end) => {
  const amount = planAmount(price);
  if (amount <= 0) return 'Free Trial';
  if (start && end) {
    const days = Math.round((new Date(end) - new Date(start)) / 86400000);
    if (days >= 330) return 'Year Package';
  }
  return 'Paid Plan';
};

const renewalPlans = {
  monthly: { name: 'Monthly', days: 30, price: 999 },
  annual: { name: 'Annual', days: 365, price: 7999 },
};

const platformPlanPrice = async (platformIds, planId) => {
  const ids = String(platformIds || '')
    .split(',')
    .map((id) => Number(String(id).trim()))
    .filter((id) => Number.isFinite(id) && id > 0);
  if (ids.length === 0) return renewalPlans[planId]?.price || 0;

  const dbName = getHspDBADMINName().replace(/\.$/, '');
  const priceColumns = [
    ['monthly_price', 'monthly_price decimal(12,2) NOT NULL DEFAULT 999'],
    ['annual_price', 'annual_price decimal(12,2) NOT NULL DEFAULT 7999'],
  ];
  for (const [column, ddl] of priceColumns) {
    const existing = await q(
      `SELECT COLUMN_NAME
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'platforms' AND COLUMN_NAME = ?
        LIMIT 1`,
      [dbName, column]
    );
    if (existing.length === 0) {
      await q(`ALTER TABLE \`${dbName}\`.\`platforms\` ADD COLUMN ${ddl}`);
    }
  }
  const priceColumn = planId === 'annual' ? 'annual_price' : 'monthly_price';
  const rows = await q(
    `SELECT COALESCE(SUM(${priceColumn}), 0) AS total_price
       FROM \`${dbName}\`.\`platforms\`
      WHERE id IN (${ids.map(() => '?').join(',')})
        AND COALESCE(status, 1) = 1`,
    ids
  );
  const total = Number(rows[0]?.total_price || 0);
  return total > 0 ? total : renewalPlans[planId]?.price || 0;
};

const buildUserTokenPayload = (user, prectice_id) => ({
  id:            user.id,
  full_name:     user.full_name,
  business_name: user.business_name || null,
  email_id:      user.email_id,
  phone:         user.phone,
  plane_start:   user.plane_start   || null,
  plane_end:     user.plane_end     || null,
  plane_price:   user.plane_price   || null,
  platform_id:   user.platform_id   || null,
  gst_id:        user.gst_id        || null,
  profile_complete: Boolean(user.gst_id),
  prectice_id,
  account_type:  normalizeAccountType(user.account_type),
  account_label: accountTypeLabel(user.account_type),
  parent_user_id: user.parent_user_id || null,
  manager_id: user.manager_id || null,
  staff_user_id: user.staff_user_id || null,
  permissions: normalizeAccountType(user.account_type) === 'main_user' ? ALL_STAFF_PERMISSIONS : parsePermissions(user.permissions),
  role:          'user',
});
/* ══════════════════════════════════════════════════════════════════════════
   REGISTER
   POST /api/register
   Body: full_name, email_id, phone, pasword,
         business_name?, plane_start?, plane_end?, plane_price?, platform_id?
══════════════════════════════════════════════════════════════════════════ */
const register = async (req, res) => {
  try {
    const {full_name,email_id,phone,pasword,business_name,plane_start,plane_end,plane_price,platform_id,account_type,parent_phone,parent_email,} = req.body || {};
    await ensureUserAccountColumns();
    /* ── validation ── */
    if (!full_name || !email_id || !phone || !pasword) {
      return res.status(400).json({
        status: false,
        message: 'full_name, email_id, phone and pasword are required',
      });
    }
    const email = email_id.trim().toLowerCase();
    const cleanPhone = String(phone).trim();

    if (!isValidPhone(cleanPhone)) {
      return res.status(400).json({
        status: false,
        message: 'phone must be 10 digits and numbers only',
      });
    }

    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    const dup = await q(
      `SELECT id FROM ${usersTable} WHERE email_id = ? OR phone = ? LIMIT 1`,
      [email, cleanPhone]
    );
    if (dup.length > 0) {
      return res.status(409).json({
        status: false,
        message: 'email_id or phone already registered',
      });
    }
    const nextAccountType = normalizeAccountType(account_type);
    let parentUserId = null;
    if (nextAccountType !== 'main_user') {
      const parentWhere = parent_email ? 'email_id = ?' : 'phone = ?';
      const parentValue = parent_email ? String(parent_email).trim().toLowerCase() : String(parent_phone || '').trim();
      if (!parentValue) {
        return res.status(400).json({ status: false, message: 'Main user phone or email is required for manager and sub user accounts' });
      }
      const parentRows = await q(
        `SELECT id, status, email_verified FROM ${usersTable}
          WHERE ${parentWhere} AND account_type = 'main_user' LIMIT 1`,
        [parentValue]
      );
      if (parentRows.length === 0) {
        return res.status(404).json({ status: false, message: 'Main user account not found' });
      }
      if (Number(parentRows[0].status) !== 1 || Number(parentRows[0].email_verified) !== 1) {
        return res.status(403).json({ status: false, message: 'Main user account must be active and verified' });
      }
      parentUserId = parentRows[0].id;
    }

    const hash       = await bcrypt.hash(String(pasword), 10);
    const otp        = generateOtp();
    const otp_expiry = otpExpiry();
    const insertData = {
  full_name: full_name.trim(),
  business_name: business_name || null,
  email_id: email,
  phone: cleanPhone,
  pasword: hash,
  platform_id: platform_id || null,
  account_type: nextAccountType,
  parent_user_id: parentUserId,
  otp: otp,
  otp_expiry: otp_expiry,
  email_verified: 0,
  plane_start: plane_start || null,
  plane_end: plane_end || null,
  plane_price: plane_price || null,
  status: 1,
  createdate: new Date(),
  updatedate: new Date()
};

const result = await insertRecord(`${db_name}users`, insertData);
const userId = result?.insertId;
if (userId) {
  await ensurePlanPurchaseTable();
  await q(
    `INSERT INTO ${db_name}user_plan_purchases
      (user_id, plan_name, plan_start, plan_end, plan_price, payment_status, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      planNameFromDates(plane_price, plane_start, plane_end),
      plane_start || null,
      plane_end || null,
      planAmount(plane_price),
      planAmount(plane_price) > 0 ? 'paid' : 'free',
      'registration',
    ]
  );
}

    // const userId      = result.insertId;
    // const prectice_id = buildPrecticeId();

    // /* ── insert prectice ── */
    // await q(
    //   `INSERT INTO ${PRECTICE_TABLE}
    //      (user_id, prectice_id, full_name, pasword, email_id, phone, platform_id, createdate, updatedate)
    //    VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    //   [userId, prectice_id, full_name.trim(), hash, email, phone, platform_id || null]
    // );

    /* ── send OTP (non-blocking) ── */
    sendOtpEmail(email, otp).catch((e) =>
      console.error('[mailer] OTP send failed:', e.message)
    );

    return res.status(201).json({
      status: true,
      message: 'Registration successful. OTP sent to your email — verify to activate your account.',
      data: {
        full_name:      full_name.trim(),
        business_name:  business_name || null,
        email_id:       email,
        phone:          cleanPhone,
        plane_start:    plane_start  || null,
        plane_end:      plane_end    || null,
        plane_price:    plane_price  || null,
        account_type:   nextAccountType,
        account_label:  accountTypeLabel(nextAccountType),
        parent_user_id: parentUserId,
        email_verified: false,
      },
    });
  } catch (err) {
    console.error('[register]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

/* ══════════════════════════════════════════════════════════════════════════
   VERIFY OTP
   POST /api/verify-otp
   Body: { email_id, otp }
══════════════════════════════════════════════════════════════════════════ */
const verifyOtp = async (req, res) => {
  try {
    const { email_id, otp } = req.body || {};

    if (!email_id || !otp) {
      return res.status(400).json({
        status: false,
        message: 'email_id and otp are required',
      });
    }

    const email = email_id.trim().toLowerCase();

    const rows = await q(
      `SELECT id, full_name, pasword, email_id, phone, platform_id,
              otp, otp_expiry, email_verified
         FROM ${USERS_TABLE} WHERE email_id = ? LIMIT 1`,
      [email]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    const user = rows[0];

    if (Number(user.email_verified) === 1) {
      return res.status(400).json({ status: false, message: 'Email already verified' });
    }

    if (!user.otp || String(user.otp).trim() !== String(otp).trim()) {
      return res.status(400).json({ status: false, message: 'Invalid OTP' });
    }

    if (user.otp_expiry && new Date(user.otp_expiry) < new Date()) {
      return res.status(400).json({
        status: false,
        message: 'OTP expired. Use /api/resend-otp to get a new one.',
      });
    }

    const prectice_id = await ensurePrecticeForUser(user);

    await q(
      `UPDATE ${USERS_TABLE}
          SET email_verified = 1, otp = NULL, otp_expiry = NULL, updatedate = NOW()
        WHERE id = ?`,
      [user.id]
    );

    return res.json({
      status: true,
      message: 'Email verified successfully. You can now login.',
      data: {
        user_id: user.id,
        prectice_id,
      },
    });
  } catch (err) {
    console.error('[verifyOtp]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

/* ══════════════════════════════════════════════════════════════════════════
   RESEND OTP
   POST /api/resend-otp
   Body: { email_id }
══════════════════════════════════════════════════════════════════════════ */
const resendOtp = async (req, res) => {
  try {
    const { email_id } = req.body || {};

    if (!email_id) {
      return res.status(400).json({ status: false, message: 'email_id is required' });
    }

    const email = email_id.trim().toLowerCase();

    const rows = await q(
      `SELECT id, email_verified FROM ${USERS_TABLE} WHERE email_id = ? LIMIT 1`,
      [email]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    if (Number(rows[0].email_verified) === 1) {
      return res.status(400).json({ status: false, message: 'Email already verified' });
    }

    const otp        = generateOtp();
    const otp_expiry = otpExpiry();

    await q(
      `UPDATE ${USERS_TABLE} SET otp = ?, otp_expiry = ?, updatedate = NOW() WHERE id = ?`,
      [otp, otp_expiry, rows[0].id]
    );

    sendOtpEmail(email, otp).catch((e) =>
      console.error('[mailer] resend OTP failed:', e.message)
    );

    return res.json({ status: true, message: 'New OTP sent to your email' });
  } catch (err) {
    console.error('[resendOtp]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

/* ══════════════════════════════════════════════════════════════════════════
   LOGIN
   POST /api/login
   Body: { email_id | phone, pasword }
   Returns JWT token — payload includes prectice_id, plane_start, plane_end
══════════════════════════════════════════════════════════════════════════ */
const login = async (req, res) => {
  try {
    const { email_id, phone, pasword } = req.body || {};
    await ensureUserGstColumn();
    await ensureUserAccountColumns();

    if ((!email_id && !phone) || !pasword) {
      return res.status(400).json({
        status: false,
        message: 'email_id or phone, and pasword are required',
      });
    }

    const cleanPhone = phone ? String(phone).trim() : '';

    if (phone && !isValidPhone(cleanPhone)) {
      return res.status(400).json({
        status: false,
        message: 'phone must be 10 digits and numbers only',
      });
    }

    /* ── fetch user plan/status and prectice login data ── */
    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    const precticeTable = `${db_name}${PRECTICE_TABLE}`;
    const whereCol = email_id ? 'u.email_id' : 'u.phone';
    const whereVal = email_id ? email_id.trim().toLowerCase() : cleanPhone;

    const rows = await q(
      `SELECT
          u.id, u.full_name, u.business_name, u.email_id, u.phone,
          COALESCE(p.pasword, u.pasword) AS pasword,
          u.email_verified, u.status,
          u.plane_start, u.plane_end, u.plane_price, u.platform_id, u.gst_id,
          u.account_type, u.parent_user_id, u.manager_id, u.allowed_platform_ids, u.permissions,
          p.prectice_id
        FROM ${usersTable} u
        LEFT JOIN ${precticeTable} p ON p.user_id = u.id
        WHERE ${whereCol} = ? LIMIT 1`,
      [whereVal]
    );

    if (rows.length === 0) {
      return res.status(401).json({ status: false, message: 'Invalid credentials' });
    }

    const user = rows[0];

    /* ── password check ── */
    const ok = await bcrypt.compare(String(pasword), user.pasword || '');
    if (!ok) {
      return res.status(401).json({ status: false, message: 'Invalid credentials' });
    }

    /* ── email verified check ── */
    if (!Number(user.email_verified)) {
      return res.status(403).json({
        status: false,
        message: 'Email not verified. Please verify with the OTP sent to your email.',
        action: 'verify-otp',
      });
    }

    /* ── account status check ── */
    if (Number(user.status) !== 1) {
      return res.status(403).json({ status: false, message: 'Account is inactive. Contact support.' });
    }

    let loginUser = user;
    if (normalizeAccountType(user.account_type) !== 'main_user') {
      if (!user.parent_user_id) {
        return res.status(403).json({ status: false, message: 'Manager/sub user is not linked with a main user account.' });
      }
      const parentRows = await q(
        `SELECT
            u.id, u.full_name, u.business_name, u.email_id, u.phone,
            u.email_verified, u.status,
            u.plane_start, u.plane_end, u.plane_price, u.platform_id, u.gst_id,
            u.account_type, u.parent_user_id, u.manager_id, u.allowed_platform_ids, u.permissions,
            p.prectice_id
          FROM ${usersTable} u
          LEFT JOIN ${precticeTable} p ON p.user_id = u.id
          WHERE u.id = ? LIMIT 1`,
        [user.parent_user_id]
      );
      if (parentRows.length === 0 || Number(parentRows[0].status) !== 1 || !Number(parentRows[0].email_verified)) {
        return res.status(403).json({ status: false, message: 'Main user account is inactive or not verified.' });
      }
      const staffPrecticeId = await upsertPrecticeForStaffUser(user, parentRows[0]);
      loginUser = {
        ...parentRows[0],
        id: parentRows[0].id,
        staff_user_id: user.id,
        full_name: user.full_name,
        email_id: user.email_id,
        phone: user.phone,
        account_type: user.account_type,
        parent_user_id: user.parent_user_id,
        manager_id: user.manager_id,
        business_name: parentRows[0].business_name,
        plane_start: parentRows[0].plane_start,
        plane_end: parentRows[0].plane_end,
        plane_price: parentRows[0].plane_price,
        platform_id: user.allowed_platform_ids || parentRows[0].platform_id,
        gst_id: parentRows[0].gst_id,
        prectice_id: staffPrecticeId,
        permissions: user.permissions,
      };
    }

    const prectice_id = loginUser.prectice_id || await ensurePrecticeForUser(loginUser);

    /* ── build token — stores all user + plan context ── */
    const tokenPayload = {
      id:            loginUser.id,
      staff_user_id: loginUser.staff_user_id || null,
      full_name:     loginUser.full_name,
      business_name: loginUser.business_name || null,
      email_id:      loginUser.email_id,
      phone:         loginUser.phone,
      plane_start:   loginUser.plane_start   || null,
      plane_end:     loginUser.plane_end     || null,
      plane_price:   loginUser.plane_price   || null,
      platform_id:   loginUser.platform_id   || null,
      gst_id:        loginUser.gst_id        || null,
      profile_complete: Boolean(loginUser.gst_id),
      prectice_id,
      account_type:  normalizeAccountType(loginUser.account_type),
      account_label: accountTypeLabel(loginUser.account_type),
      parent_user_id: loginUser.parent_user_id || null,
      manager_id: loginUser.manager_id || null,
      permissions: normalizeAccountType(loginUser.account_type) === 'main_user' ? ALL_STAFF_PERMISSIONS : parsePermissions(loginUser.permissions),
      role:          'user',
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '7d' });

    /* ── persist token ── */
    await q(
      `UPDATE ${usersTable} SET token = ?, updatedate = NOW() WHERE id = ?`,
      [token, user.id]
    );

    return res.json({
      status: true,
      message: 'Login successful',
      data: { ...tokenPayload, token },
    });
  } catch (err) {
    console.error('[login]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const changePassword = async (req, res) => {
  try {
    const { old_password, new_password } = req.body || {};

    if (!old_password || !new_password) {
      return res.status(400).json({
        status: false,
        message: 'old_password and new_password are required',
      });
    }

    if (String(new_password).length < 6) {
      return res.status(400).json({
        status: false,
        message: 'New password must be at least 6 characters',
      });
    }

    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    const precticeTable = `${db_name}${PRECTICE_TABLE}`;

    const rows = await q(
      `SELECT id, pasword FROM ${usersTable} WHERE id = ? LIMIT 1`,
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    const ok = await bcrypt.compare(String(old_password), rows[0].pasword || '');
    if (!ok) {
      return res.status(400).json({ status: false, message: 'Old password is incorrect' });
    }

    const hash = await bcrypt.hash(String(new_password), 10);

    await q(
      `UPDATE ${usersTable} SET pasword = ?, updatedate = NOW() WHERE id = ?`,
      [hash, req.user.id]
    );

    await q(
      `UPDATE ${precticeTable} SET pasword = ?, updatedate = NOW() WHERE user_id = ?`,
      [hash, req.user.id]
    );

    return res.json({ status: true, message: 'Password changed successfully' });
  } catch (err) {
    console.error('[changePassword]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const renewPlan = async (req, res) => {
  try {
    if (req.user?.role === 'admin') {
      return res.status(403).json({ status: false, message: 'Seller account only' });
    }

    const planId = String(req.body?.plan_id || '').trim().toLowerCase();
    const planBase = renewalPlans[planId];
    const plan = planBase ? { ...planBase } : null;
    if (!plan) {
      return res.status(400).json({ status: false, message: 'Valid plan_id is required' });
    }

    await ensureUserGstColumn();
    await ensureUserAccountColumns();
    await ensurePlanPurchaseTable();

    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    const precticeTable = `${db_name}${PRECTICE_TABLE}`;
    const rows = await q(
      `SELECT u.id, u.full_name, u.business_name, u.email_id, u.phone, u.pasword,
              u.plane_start, u.plane_end, u.plane_price, u.platform_id, u.gst_id,
              p.prectice_id
         FROM ${usersTable} u
         LEFT JOIN ${precticeTable} p ON p.user_id = u.id
        WHERE u.id = ? LIMIT 1`,
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    const current = rows[0];
    plan.price = await platformPlanPrice(current.platform_id, planId);
    const now = new Date();
    const existingEnd = current.plane_end ? new Date(current.plane_end) : null;
    const base = existingEnd && !Number.isNaN(existingEnd.getTime()) && existingEnd > now
      ? existingEnd
      : now;
    const endDate = new Date(base);
    endDate.setDate(endDate.getDate() + plan.days);

    const planStart = formatDateTime(now);
    const planEnd = formatDateTime(endDate);

    await q(
      `UPDATE ${usersTable}
          SET plane_start = ?, plane_end = ?, plane_price = ?, updatedate = NOW()
        WHERE id = ?`,
      [planStart, planEnd, plan.price, current.id]
    );

    await q(
      `INSERT INTO ${db_name}user_plan_purchases
        (user_id, plan_name, plan_start, plan_end, plan_price, payment_status, source)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [current.id, plan.name, planStart, planEnd, plan.price, 'paid', 'renewal']
    );

    const nextUser = {
      ...current,
      plane_start: planStart,
      plane_end: planEnd,
      plane_price: plan.price,
    };
    const prectice_id = current.prectice_id || await ensurePrecticeForUser(nextUser);
    const tokenPayload = buildUserTokenPayload(nextUser, prectice_id);
    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '7d' });

    await q(
      `UPDATE ${usersTable} SET token = ?, updatedate = NOW() WHERE id = ?`,
      [token, current.id]
    );

    return res.json({
      status: true,
      message: `${plan.name} plan renewed successfully`,
      data: { ...tokenPayload, token },
    });
  } catch (err) {
    console.error('[renewPlan]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const accountDetails = async (req, res) => {
  try {
    if (req.user?.role === 'admin') {
      return res.status(403).json({ status: false, message: 'Seller account only' });
    }

    await ensureUserGstColumn();
    await ensurePlanPurchaseTable();

    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    const rows = await q(
      `SELECT id, full_name, business_name, email_id, phone, platform_id,
              plane_start, plane_end, plane_price, gst_id, account_type, parent_user_id
         FROM ${usersTable}
        WHERE id = ? LIMIT 1`,
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    const purchases = await q(
      `SELECT id, plan_name, plan_start, plan_end, plan_price,
              payment_status, source, createdate
         FROM ${db_name}user_plan_purchases
        WHERE user_id = ?
        ORDER BY createdate DESC, id DESC
        LIMIT 100`,
      [req.user.id]
    );

    return res.json({
      status: true,
      data: rows[0],
      plan_purchases: purchases,
    });
  } catch (err) {
    console.error('[accountDetails]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const billingRowsForUser = async (userId, purchaseId = 0) => {
  await ensurePlanPurchaseTable();
  const db_name = getHspDBADMINName();
  return q(
    `SELECT p.id, p.user_id, u.full_name AS user_name, u.email_id AS email,
            u.phone, u.business_name, p.plan_name, p.plan_start, p.plan_end,
            p.plan_price, p.payment_status, p.source, p.createdate
       FROM ${db_name}user_plan_purchases p
       LEFT JOIN ${db_name}${USERS_TABLE} u ON u.id = p.user_id
      WHERE p.user_id = ?
        AND (? = 0 OR p.id = ?)
      ORDER BY p.createdate DESC, p.id DESC
      LIMIT 100`,
    [userId, Number(purchaseId || 0), Number(purchaseId || 0)]
  );
};

const billingPdf = async (req, res) => {
  try {
    if (req.user?.role === 'admin') {
      return res.status(403).json({ status: false, message: 'Seller account only' });
    }

    const purchaseId = Number(req.query.purchase_id || 0);
    const rows = await billingRowsForUser(req.user.id, purchaseId);
    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'Billing data not found' });
    }

    const first = rows[0];
    const pdf = await createBillingInvoicePdf({
      title: 'AVH GROUP GST Bill',
      sellerGst: AVH_GST_NUMBER,
      customer: {
        user_name: first.user_name,
        business_name: first.business_name,
        email: first.email,
        phone: first.phone,
        gst_id: req.user.gst_id,
      },
      rows,
    });

    const filename = purchaseId ? `avh-gst-bill-${first.id}.pdf` : `avh-gst-billing-history-${first.user_id}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdf);
  } catch (err) {
    console.error('[billingPdf]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const requireMainUser = (req, res) => {
  if (req.user?.role === 'admin') {
    res.status(403).json({ status: false, message: 'Seller account only' });
    return false;
  }
  if (normalizeAccountType(req.user?.account_type) !== 'main_user') {
    res.status(403).json({ status: false, message: 'Main user access required' });
    return false;
  }
  return true;
};

const listStaffUsers = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureUserAccountColumns();

    const db_name = getHspDBADMINName();
    const rows = await q(
      `SELECT u.id, u.full_name, u.email_id, u.phone, u.account_type, u.manager_id,
              u.allowed_platform_ids, u.permissions, u.salary, u.position, u.work,
              u.status, u.createdate, p.prectice_id, m.full_name AS manager_name,
              (SELECT COUNT(*) FROM ${db_name}${USERS_TABLE} s WHERE s.manager_id = u.id AND s.account_type = 'sub_user') AS sub_user_count
         FROM ${db_name}${USERS_TABLE} u
         LEFT JOIN ${db_name}${USERS_TABLE} m ON m.id = u.manager_id
         LEFT JOIN ${db_name}${PRECTICE_TABLE} p ON p.user_id = u.id
        WHERE u.parent_user_id = ?
          AND u.account_type IN ('sub_user', 'manager')
        ORDER BY u.id DESC`,
      [req.user.id]
    );

    return res.json({
      status: true,
      data: rows.map((row) => ({
        ...row,
        permissions: parsePermissions(row.permissions),
      })),
    });
  } catch (err) {
    console.error('[listStaffUsers]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const createStaffUser = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureUserAccountColumns();

    const fullName = String(req.body?.full_name || '').trim();
    const email = String(req.body?.email_id || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.pasword || req.body?.password || '');
    const salary = req.body?.salary === undefined || req.body?.salary === '' ? null : Number(req.body.salary);
    const position = String(req.body?.position || '').trim();
    const work = String(req.body?.work || '').trim();
    const accountType = normalizeAccountType(req.body?.account_type || 'sub_user');
    const managerId = req.body?.manager_id ? Number(req.body.manager_id) : null;
    const allowedPlatformIds = normalizeIdCsv(req.body?.allowed_platform_ids || req.user.platform_id);
    const permissions = normalizePermissions(req.body?.permissions);

    if (!fullName || !email || !phone || !password) {
      return res.status(400).json({ status: false, message: 'full_name, email_id, phone and pasword are required' });
    }
    if (!isValidPhone(phone)) {
      return res.status(400).json({ status: false, message: 'phone must be 10 digits and numbers only' });
    }
    if (password.length < 6) {
      return res.status(400).json({ status: false, message: 'Password must be at least 6 characters' });
    }
    if (salary !== null && (!Number.isFinite(salary) || salary < 0)) {
      return res.status(400).json({ status: false, message: 'Salary must be a valid amount' });
    }
    if (!['manager', 'sub_user'].includes(accountType)) {
      return res.status(400).json({ status: false, message: 'Account type must be manager or sub_user' });
    }

    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    if (managerId) {
      const managerRows = await q(
        `SELECT id FROM ${usersTable}
          WHERE id = ? AND parent_user_id = ? AND account_type = 'manager' LIMIT 1`,
        [managerId, req.user.id]
      );
      if (managerRows.length === 0) {
        return res.status(400).json({ status: false, message: 'Selected manager is not valid' });
      }
    }
    const dup = await q(
      `SELECT id FROM ${usersTable} WHERE email_id = ? OR phone = ? LIMIT 1`,
      [email, phone]
    );
    if (dup.length > 0) {
      return res.status(409).json({ status: false, message: 'email_id or phone already registered' });
    }

    const hash = await bcrypt.hash(password, 10);
    const insertData = {
      full_name: fullName,
      business_name: req.user.business_name || null,
      email_id: email,
      phone,
      pasword: hash,
      platform_id: req.user.platform_id || null,
      account_type: accountType,
      parent_user_id: req.user.id,
      manager_id: accountType === 'sub_user' ? managerId : null,
      salary,
      position: position || null,
      work: work || null,
      allowed_platform_ids: allowedPlatformIds || null,
      permissions: JSON.stringify(permissions),
      email_verified: 1,
      plane_start: req.user.plane_start || null,
      plane_end: req.user.plane_end || null,
      plane_price: req.user.plane_price || null,
      status: 1,
      createdate: new Date(),
      updatedate: new Date(),
    };

    const insertId = await insertRecord(usersTable, insertData);
    const parentPrecticeId = await upsertPrecticeForStaffUser(
      { id: insertId, ...insertData },
      req.user
    );
    return res.status(201).json({
      status: true,
      message: 'User created successfully',
      data: {
        id: insertId,
        prectice_id: parentPrecticeId,
        full_name: fullName,
        email_id: email,
        phone,
        account_type: accountType,
        manager_id: accountType === 'sub_user' ? managerId : null,
        allowed_platform_ids: allowedPlatformIds,
        permissions,
        salary,
        position,
        work,
        status: 1,
      },
    });
  } catch (err) {
    console.error('[createStaffUser]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateStaffUser = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureUserAccountColumns();

    const id = Number(req.params.id || 0);
    if (!id) return res.status(400).json({ status: false, message: 'Valid user id is required' });

    const db_name = getHspDBADMINName();
    const usersTable = `${db_name}${USERS_TABLE}`;
    const existing = await q(
      `SELECT id, account_type, parent_user_id, full_name, email_id, phone, pasword, platform_id FROM ${usersTable}
        WHERE id = ? AND parent_user_id = ? AND account_type IN ('sub_user', 'manager') LIMIT 1`,
      [id, req.user.id]
    );
    if (existing.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }

    const updates = {};
    const fullName = String(req.body?.full_name || '').trim();
    const email = String(req.body?.email_id || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.pasword || req.body?.password || '');
    const salary = req.body?.salary === undefined || req.body?.salary === '' ? null : Number(req.body.salary);
    const position = String(req.body?.position || '').trim();
    const work = String(req.body?.work || '').trim();
    const accountType = req.body?.account_type !== undefined ? normalizeAccountType(req.body.account_type) : existing[0].account_type;
    const managerId = req.body?.manager_id ? Number(req.body.manager_id) : null;

    if (req.body?.full_name !== undefined) {
      if (!fullName) return res.status(400).json({ status: false, message: 'User name is required' });
      updates.full_name = fullName;
    }
    if (req.body?.email_id !== undefined) {
      if (!email) return res.status(400).json({ status: false, message: 'Email id is required' });
      const dup = await q(`SELECT id FROM ${usersTable} WHERE id <> ? AND email_id = ? LIMIT 1`, [id, email]);
      if (dup.length > 0) return res.status(409).json({ status: false, message: 'email_id already registered' });
      updates.email_id = email;
    }
    if (req.body?.phone !== undefined) {
      if (!isValidPhone(phone)) return res.status(400).json({ status: false, message: 'phone must be 10 digits and numbers only' });
      const dup = await q(`SELECT id FROM ${usersTable} WHERE id <> ? AND phone = ? LIMIT 1`, [id, phone]);
      if (dup.length > 0) return res.status(409).json({ status: false, message: 'phone already registered' });
      updates.phone = phone;
    }
    if (req.body?.password !== undefined || req.body?.pasword !== undefined) {
      if (password && password.length < 6) return res.status(400).json({ status: false, message: 'Password must be at least 6 characters' });
      if (password) updates.pasword = await bcrypt.hash(password, 10);
    }
    if (req.body?.salary !== undefined) {
      if (salary !== null && (!Number.isFinite(salary) || salary < 0)) {
        return res.status(400).json({ status: false, message: 'Salary must be a valid amount' });
      }
      updates.salary = salary;
    }
    if (req.body?.position !== undefined) updates.position = position || null;
    if (req.body?.work !== undefined) updates.work = work || null;
    if (req.body?.account_type !== undefined) {
      if (!['manager', 'sub_user'].includes(accountType)) {
        return res.status(400).json({ status: false, message: 'Account type must be manager or sub_user' });
      }
      updates.account_type = accountType;
      updates.manager_id = accountType === 'sub_user' ? managerId : null;
    }
    if (req.body?.manager_id !== undefined && accountType === 'sub_user') {
      updates.manager_id = managerId;
    }
    if (updates.manager_id) {
      const managerRows = await q(
        `SELECT id FROM ${usersTable}
          WHERE id = ? AND parent_user_id = ? AND account_type = 'manager' LIMIT 1`,
        [updates.manager_id, req.user.id]
      );
      if (managerRows.length === 0) return res.status(400).json({ status: false, message: 'Selected manager is not valid' });
    }
    if (req.body?.allowed_platform_ids !== undefined) {
      updates.allowed_platform_ids = normalizeIdCsv(req.body.allowed_platform_ids) || null;
    }
    if (req.body?.permissions !== undefined) {
      updates.permissions = JSON.stringify(normalizePermissions(req.body.permissions));
    }

    const cols = Object.keys(updates);
    if (cols.length === 0) {
      return res.status(400).json({ status: false, message: 'No user fields supplied' });
    }
    await q(
      `UPDATE ${usersTable}
          SET ${cols.map((col) => `${col} = ?`).join(', ')}, updatedate = NOW()
        WHERE id = ? AND parent_user_id = ?`,
      [...cols.map((col) => updates[col]), id, req.user.id]
    );
    const nextRows = await q(
      `SELECT id, full_name, email_id, phone, pasword, platform_id FROM ${usersTable} WHERE id = ? LIMIT 1`,
      [id]
    );
    if (nextRows.length) {
      await upsertPrecticeForStaffUser(nextRows[0], req.user);
    }
    return res.json({ status: true, message: 'User updated successfully' });
  } catch (err) {
    console.error('[updateStaffUser]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteStaffUser = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureUserAccountColumns();

    const id = Number(req.params.id || 0);
    if (!id) return res.status(400).json({ status: false, message: 'Valid user id is required' });

    const db_name = getHspDBADMINName();
    const rows = await q(
      `SELECT id FROM ${db_name}${USERS_TABLE}
        WHERE id = ?
          AND parent_user_id = ?
          AND account_type IN ('sub_user', 'manager')
        LIMIT 1`,
      [id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }
    const result = await q(
      `DELETE FROM ${db_name}${USERS_TABLE}
        WHERE id = ?
          AND parent_user_id = ?
          AND account_type IN ('sub_user', 'manager')`,
      [id, req.user.id]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ status: false, message: 'User not found' });
    }
    await q(`DELETE FROM ${db_name}${PRECTICE_TABLE} WHERE user_id = ?`, [id]);
    return res.json({ status: true, message: 'User deleted successfully' });
  } catch (err) {
    console.error('[deleteStaffUser]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const ownerUserId = (req) => normalizeAccountType(req.user?.account_type) === 'main_user'
  ? req.user.id
  : req.user.parent_user_id || req.user.id;

const dbPrefix = (dbName) => `\`${String(dbName).replace(/\.$/, '')}\`.`;
const adminDbPrefix = () => dbPrefix(getHspDBADMINName());
const workspaceDbPrefix = async (ownerId) => dbPrefix(await ensureWorkspaceDatabase(ownerId));

const listJobOwners = async () => {
  const admin_db = adminDbPrefix();
  return q(
    `SELECT id, full_name, business_name
       FROM ${admin_db}${USERS_TABLE}
      WHERE status = 1
        AND (account_type IS NULL OR account_type = '' OR account_type = 'main_user')
      ORDER BY id DESC
      LIMIT 500`
  );
};

const findWorkspaceJob = async (jobId, requestedOwnerId = 0) => {
  let owners = await listJobOwners();
  if (requestedOwnerId) {
    owners = owners.filter((owner) => Number(owner.id) === Number(requestedOwnerId));
    if (owners.length === 0) return null;
  }
  for (const owner of owners) {
    await ensureJobPortalTables(owner.id);
    const db_name = await workspaceDbPrefix(owner.id);
    const jobs = await q(`SELECT * FROM ${db_name}job_posts WHERE id = ? LIMIT 1`, [jobId]);
    if (jobs.length) return { job: jobs[0], db_name, ownerId: owner.id };
  }
  return null;
};

const listStaffNotifications = async (req, res) => {
  try {
    const ownerId = ownerUserId(req);
    await ensureStaffWorkflowTables(ownerId);
    const db_name = await workspaceDbPrefix(ownerId);
    const admin_db = adminDbPrefix();
    const staffId = req.user.staff_user_id || req.user.id;
    const accountType = normalizeAccountType(req.user?.account_type);
    const params = [ownerId];
    let scope = '';
    if (accountType !== 'main_user') {
      scope = ' AND (n.assigned_to = ? OR ? = 1)';
      params.push(staffId, accountType === 'manager' ? 1 : 0);
    }
    const rows = await q(
      `SELECT n.*, u.full_name AS assigned_name, r.full_name AS replied_by_name
         FROM ${db_name}staff_notifications n
         LEFT JOIN ${admin_db}${USERS_TABLE} u ON u.id = n.assigned_to
         LEFT JOIN ${admin_db}${USERS_TABLE} r ON r.id = n.replied_by
        WHERE n.owner_user_id = ? ${scope}
        ORDER BY n.createdate DESC, n.id DESC
        LIMIT 200`,
      params
    );
    return res.json({ status: true, data: rows });
  } catch (err) {
    console.error('[listStaffNotifications]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const createStaffNotification = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureStaffWorkflowTables(req.user.id);
    const title = String(req.body?.title || '').trim();
    const message = String(req.body?.message || '').trim();
    const assignedTo = req.body?.assigned_to ? Number(req.body.assigned_to) : null;
    const notificationType = String(req.body?.notification_type || 'task').trim().toLowerCase();
    const channel = String(req.body?.channel || 'app').trim().toLowerCase();
    const dueDate = String(req.body?.due_date || '').trim() || null;
    if (!title) return res.status(400).json({ status: false, message: 'Title is required' });

    const db_name = await workspaceDbPrefix(req.user.id);
    const admin_db = adminDbPrefix();
    if (assignedTo) {
      const userRows = await q(
        `SELECT id FROM ${admin_db}${USERS_TABLE} WHERE id = ? AND parent_user_id = ? LIMIT 1`,
        [assignedTo, req.user.id]
      );
      if (userRows.length === 0) return res.status(400).json({ status: false, message: 'Assigned user is not valid' });
    }
    const result = await q(
      `INSERT INTO ${db_name}staff_notifications
        (owner_user_id, assigned_to, title, message, notification_type, channel, due_date, status, createdate, updatedate)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NOW(), NOW())`,
      [req.user.id, assignedTo, title, message || null, notificationType || 'task', channel || 'app', dueDate]
    );
    return res.status(201).json({ status: true, message: 'Notification created', id: result.insertId });
  } catch (err) {
    console.error('[createStaffNotification]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const markStaffNotificationsSeen = async (req, res) => {
  try {
    const ownerId = ownerUserId(req);
    await ensureStaffWorkflowTables(ownerId);
    const db_name = await workspaceDbPrefix(ownerId);
    const accountType = normalizeAccountType(req.user?.account_type);
    const staffId = req.user.staff_user_id || req.user.id;
    const params = [ownerId];
    let scope = '';
    if (accountType !== 'main_user') {
      scope = ' AND (assigned_to = ? OR assigned_to IS NULL OR ? = 1)';
      params.push(staffId, accountType === 'manager' ? 1 : 0);
    }
    await q(
      `UPDATE ${db_name}staff_notifications
          SET is_seen = 1, updatedate = NOW()
        WHERE owner_user_id = ? ${scope}`,
      params
    );
    return res.json({ status: true, message: 'Notifications marked as seen' });
  } catch (err) {
    console.error('[markStaffNotificationsSeen]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const replyStaffNotification = async (req, res) => {
  try {
    const ownerId = ownerUserId(req);
    await ensureStaffWorkflowTables(ownerId);
    const id = Number(req.params.id || 0);
    const replyMessage = String(req.body?.reply_message || '').trim();
    if (!id) return res.status(400).json({ status: false, message: 'Valid notification id is required' });
    if (!replyMessage) return res.status(400).json({ status: false, message: 'Reply message is required' });

    const db_name = await workspaceDbPrefix(ownerId);
    const accountType = normalizeAccountType(req.user?.account_type);
    const staffId = req.user.staff_user_id || req.user.id;
    const params = [replyMessage, staffId, id, ownerId];
    let scope = '';
    if (accountType !== 'main_user') {
      scope = ' AND (assigned_to = ? OR assigned_to IS NULL OR ? = 1)';
      params.push(staffId, accountType === 'manager' ? 1 : 0);
    }
    const result = await q(
      `UPDATE ${db_name}staff_notifications
          SET reply_message = ?, replied_by = ?, replied_at = NOW(), is_seen = 1, status = 'replied', updatedate = NOW()
        WHERE id = ? AND owner_user_id = ? ${scope}`,
      params
    );
    if (!result.affectedRows) return res.status(404).json({ status: false, message: 'Notification not found' });
    return res.json({ status: true, message: 'Reply sent' });
  } catch (err) {
    console.error('[replyStaffNotification]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const createLeaveRequest = async (req, res) => {
  try {
    const accountType = normalizeAccountType(req.user?.account_type);
    if (req.user?.role === 'admin' || accountType === 'main_user') {
      return res.status(403).json({ status: false, message: 'Staff account only' });
    }
    const ownerId = req.user.parent_user_id;
    await ensureStaffWorkflowTables(ownerId);
    const staffId = req.user.staff_user_id || req.user.id;
    const leaveType = String(req.body?.leave_type || '').trim();
    const startDate = String(req.body?.start_date || '').trim();
    const endDate = String(req.body?.end_date || '').trim();
    const reason = String(req.body?.reason || '').trim();
    if (!startDate || !endDate) return res.status(400).json({ status: false, message: 'Start date and end date are required' });
    const db_name = await workspaceDbPrefix(ownerId);
    const admin_db = adminDbPrefix();
    const staffRows = await q(
      `SELECT manager_id FROM ${admin_db}${USERS_TABLE} WHERE id = ? AND parent_user_id = ? LIMIT 1`,
      [staffId, ownerId]
    );
    const managerId = staffRows[0]?.manager_id || null;
    const result = await q(
      `INSERT INTO ${db_name}staff_leave_requests
        (owner_user_id, user_id, manager_id, leave_type, start_date, end_date, reason, status, createdate, updatedate)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NOW(), NOW())`,
      [ownerId, staffId, managerId, leaveType || null, startDate, endDate, reason || null]
    );
    return res.status(201).json({ status: true, message: 'Leave request sent for approval', id: result.insertId });
  } catch (err) {
    console.error('[createLeaveRequest]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const listLeaveRequests = async (req, res) => {
  try {
    const accountType = normalizeAccountType(req.user?.account_type);
    const ownerId = ownerUserId(req);
    await ensureStaffWorkflowTables(ownerId);
    const db_name = await workspaceDbPrefix(ownerId);
    const admin_db = adminDbPrefix();
    const staffId = req.user.staff_user_id || req.user.id;
    const params = [ownerId];
    let scope = '';
    if (accountType === 'manager') {
      scope = ' AND (l.manager_id = ? OR l.user_id = ?)';
      params.push(staffId, staffId);
    } else if (accountType === 'sub_user') {
      scope = ' AND l.user_id = ?';
      params.push(staffId);
    }
    const rows = await q(
      `SELECT l.*, u.full_name AS user_name, m.full_name AS manager_name
         FROM ${db_name}staff_leave_requests l
         LEFT JOIN ${admin_db}${USERS_TABLE} u ON u.id = l.user_id
         LEFT JOIN ${admin_db}${USERS_TABLE} m ON m.id = l.manager_id
        WHERE l.owner_user_id = ? ${scope}
        ORDER BY l.createdate DESC, l.id DESC
        LIMIT 200`,
      params
    );
    return res.json({ status: true, data: rows });
  } catch (err) {
    console.error('[listLeaveRequests]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateLeaveRequest = async (req, res) => {
  try {
    const accountType = normalizeAccountType(req.user?.account_type);
    if (!['main_user', 'manager'].includes(accountType)) {
      return res.status(403).json({ status: false, message: 'Approval access required' });
    }
    const status = String(req.body?.status || '').trim().toLowerCase();
    const approvalNote = String(req.body?.approval_note || '').trim();
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ status: false, message: 'Valid status is required' });
    }
    const id = Number(req.params.id || 0);
    const ownerId = ownerUserId(req);
    await ensureStaffWorkflowTables(ownerId);
    const db_name = await workspaceDbPrefix(ownerId);
    const staffId = req.user.staff_user_id || req.user.id;
    const params = [status, approvalNote || null, id, ownerId];
    let scope = '';
    if (accountType === 'manager') {
      scope = ' AND manager_id = ?';
      params.push(staffId);
    }
    const result = await q(
      `UPDATE ${db_name}staff_leave_requests
          SET status = ?, approval_note = ?, updatedate = NOW()
        WHERE id = ? AND owner_user_id = ? ${scope}`,
      params
    );
    if (!result.affectedRows) return res.status(404).json({ status: false, message: 'Leave request not found' });
    return res.json({ status: true, message: 'Leave request updated' });
  } catch (err) {
    console.error('[updateLeaveRequest]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const listJobs = async (req, res) => {
  try {
    const admin_db = adminDbPrefix();
    const currentOwnerId = req.user ? ownerUserId(req) : 0;
    const owners = await listJobOwners();
    const rows = [];
    for (const owner of owners) {
      await ensureJobPortalTables(owner.id);
      const db_name = await workspaceDbPrefix(owner.id);
      const ownerRows = await q(
        `SELECT j.*, s.name AS state_name, c.city AS city_name,
                ? AS business_name, ? AS owner_name,
                (SELECT COUNT(*) FROM ${db_name}job_applications a WHERE a.job_id = j.id AND a.owner_user_id = j.owner_user_id) AS applications_count
           FROM ${db_name}job_posts j
           LEFT JOIN ${admin_db}states s ON s.id = j.state_id
           LEFT JOIN ${admin_db}cities c ON c.id = j.city_id
          WHERE j.status = 'open' OR j.owner_user_id = ?
          ORDER BY j.createdate DESC, j.id DESC
          LIMIT 200`,
        [owner.business_name || null, owner.full_name || null, currentOwnerId]
      );
      rows.push(...ownerRows);
    }
    rows.sort((a, b) => new Date(b.createdate || 0) - new Date(a.createdate || 0) || Number(b.id || 0) - Number(a.id || 0));
    return res.json({ status: true, data: rows });
  } catch (err) {
    console.error('[listJobs]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const createJob = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const title = String(req.body?.title || '').trim();
    const position = String(req.body?.position || '').trim();
    const location = String(req.body?.location || '').trim();
    const salary = String(req.body?.salary || '').trim();
    const jobType = String(req.body?.job_type || '').trim();
    const stateId = Number(req.body?.state_id || 0);
    const cityId = Number(req.body?.city_id || 0);
    const description = String(req.body?.description || '').trim();
    const status = String(req.body?.status || 'open').trim().toLowerCase() === 'closed' ? 'closed' : 'open';
    if (!title) return res.status(400).json({ status: false, message: 'Job title is required' });
    if (!stateId || !cityId) return res.status(400).json({ status: false, message: 'State and city are required' });

    const db_name = await workspaceDbPrefix(req.user.id);
    const companyLogo = await saveUpload(req.files?.company_logo, 'logos', ['.jpg', '.jpeg', '.png', '.webp']);
    const result = await q(
      `INSERT INTO ${db_name}job_posts
        (owner_user_id, title, position, location, salary, job_type, state_id, city_id, company_logo, description, status, createdate, updatedate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [req.user.id, title, position || null, location || null, salary || null, jobType || null, stateId, cityId, companyLogo, description || null, status]
    );
    return res.status(201).json({ status: true, message: 'Job created successfully', id: result.insertId });
  } catch (err) {
    console.error('[createJob]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateJobStatus = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const id = Number(req.params.id || 0);
    const status = String(req.body?.status || '').trim().toLowerCase() === 'closed' ? 'closed' : 'open';
    if (!id) return res.status(400).json({ status: false, message: 'Valid job id is required' });
    const db_name = await workspaceDbPrefix(req.user.id);
    const result = await q(
      `UPDATE ${db_name}job_posts SET status = ?, updatedate = NOW() WHERE id = ? AND owner_user_id = ?`,
      [status, id, req.user.id]
    );
    if (!result.affectedRows) return res.status(404).json({ status: false, message: 'Job not found' });
    return res.json({ status: true, message: status === 'open' ? 'Job activated' : 'Job inactivated' });
  } catch (err) {
    console.error('[updateJobStatus]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteJob = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const id = Number(req.params.id || 0);
    if (!id) return res.status(400).json({ status: false, message: 'Valid job id is required' });
    const db_name = await workspaceDbPrefix(req.user.id);
    const jobs = await q(
      `SELECT company_logo FROM ${db_name}job_posts WHERE id = ? AND owner_user_id = ? LIMIT 1`,
      [id, req.user.id]
    );
    if (jobs.length === 0) return res.status(404).json({ status: false, message: 'Job not found' });
    const applications = await q(
      `SELECT resume_file, image_file FROM ${db_name}job_applications WHERE job_id = ? AND owner_user_id = ?`,
      [id, req.user.id]
    );
    deleteUpload(jobs[0].company_logo);
    applications.forEach((row) => {
      deleteUpload(row.resume_file);
      deleteUpload(row.image_file);
    });
    await q(`DELETE FROM ${db_name}job_applications WHERE job_id = ? AND owner_user_id = ?`, [id, req.user.id]);
    await q(`DELETE FROM ${db_name}job_posts WHERE id = ? AND owner_user_id = ?`, [id, req.user.id]);
    return res.json({ status: true, message: 'Job deleted' });
  } catch (err) {
    console.error('[deleteJob]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const applyJob = async (req, res) => {
  try {
    const jobId = Number(req.params.id || 0);
    if (!jobId) return res.status(400).json({ status: false, message: 'Valid job id is required' });
    const requestedOwnerId = Number(req.body?.owner_user_id || req.query?.owner_user_id || 0);
    const found = await findWorkspaceJob(jobId, requestedOwnerId);
    if (!found) return res.status(404).json({ status: false, message: 'Job not found' });
    if (found.job.status !== 'open') return res.status(400).json({ status: false, message: 'This job is closed' });
    await ensureStaffWorkflowTables(found.ownerId);
    const notify_db = await workspaceDbPrefix(found.ownerId);

    const fullName = String(req.body?.full_name || req.user?.full_name || '').trim();
    const email = String(req.body?.email_id || req.user?.email_id || '').trim().toLowerCase();
    const phone = String(req.body?.phone || req.user?.phone || '').trim();
    const experience = String(req.body?.experience || '').trim();
    const expectedSalary = String(req.body?.expected_salary || '').trim();
    const note = String(req.body?.note || '').trim();
    if (!fullName || !email || !phone) {
      return res.status(400).json({ status: false, message: 'Name, email and phone are required' });
    }
    if (!isValidPhone(phone)) {
      return res.status(400).json({ status: false, message: 'phone must be 10 digits and numbers only' });
    }

    const resumeFile = await saveUpload(req.files?.resume_file, 'resumes', ['.pdf', '.doc', '.docx']);
    const imageFile = await saveUpload(req.files?.image_file, 'images', ['.jpg', '.jpeg', '.png', '.webp']);
    const result = await q(
      `INSERT INTO ${found.db_name}job_applications
        (job_id, owner_user_id, applicant_user_id, full_name, email_id, phone, experience, expected_salary, resume_file, image_file, note, status, createdate, updatedate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'applied', NOW(), NOW())`,
      [jobId, found.ownerId, req.user?.staff_user_id || req.user?.id || null, fullName, email, phone, experience || null, expectedSalary || null, resumeFile, imageFile, note || null]
    );
    await q(
      `INSERT INTO ${notify_db}staff_notifications
        (owner_user_id, assigned_to, title, message, notification_type, channel, status, createdate, updatedate)
       VALUES (?, NULL, ?, ?, 'job_application', 'app', 'pending', NOW(), NOW())`,
      [found.ownerId, `New job application: ${fullName}`, `${fullName} applied for job #${jobId}. Phone: ${phone}. Email: ${email}`]
    );
    sendMail({
      to: email,
      subject: 'Job Application Submitted',
      html: `<p>Hello ${fullName},</p><p>Your job application has been submitted successfully.</p>`,
    }).catch((e) => console.error('[job email applicant]', e.message));
    return res.status(201).json({ status: true, message: 'Job application submitted', id: result.insertId });
  } catch (err) {
    console.error('[applyJob]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const listJobApplications = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const db_name = await workspaceDbPrefix(req.user.id);
    const rows = await q(
      `SELECT a.*, j.title AS job_title, j.position AS job_position
         FROM ${db_name}job_applications a
         LEFT JOIN ${db_name}job_posts j ON j.id = a.job_id
        WHERE a.owner_user_id = ?
        ORDER BY a.createdate DESC, a.id DESC
        LIMIT 300`,
      [req.user.id]
    );
    return res.json({ status: true, data: rows });
  } catch (err) {
    console.error('[listJobApplications]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const downloadJobApplicationPdf = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const id = Number(req.params.id || 0);
    const db_name = await workspaceDbPrefix(req.user.id);
    const rows = await q(
      `SELECT a.*, j.title AS job_title
         FROM ${db_name}job_applications a
         LEFT JOIN ${db_name}job_posts j ON j.id = a.job_id
        WHERE a.id = ? AND a.owner_user_id = ? LIMIT 1`,
      [id, req.user.id]
    );
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Application not found' });
    const app = rows[0];
    const pdf = makePdf('Job Application', [
      `Job: ${app.job_title || app.job_id}`,
      `Name: ${app.full_name}`,
      `Email: ${app.email_id}`,
      `Phone: ${app.phone}`,
      `Experience: ${app.experience || '-'}`,
      `Expected Salary: ${app.expected_salary || '-'}`,
      `Status: ${app.status}`,
      `Note: ${app.note || '-'}`,
    ]);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="job-application-${id}.pdf"`);
    return res.send(pdf);
  } catch (err) {
    console.error('[downloadJobApplicationPdf]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const downloadJobApplicationFile = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const id = Number(req.params.id || 0);
    const kind = String(req.params.kind || '');
    const column = kind === 'image' ? 'image_file' : 'resume_file';
    const db_name = await workspaceDbPrefix(req.user.id);
    const rows = await q(
      `SELECT ${column} AS file_path FROM ${db_name}job_applications WHERE id = ? AND owner_user_id = ? LIMIT 1`,
      [id, req.user.id]
    );
    const filePath = rows[0]?.file_path;
    if (!filePath) return res.status(404).json({ status: false, message: 'File not found' });
    const target = path.resolve(path.join(__dirname, '..', 'public', String(filePath).replace(/^\/+/, '')));
    const root = path.resolve(uploadRoot());
    if (!target.startsWith(root) || !fs.existsSync(target)) {
      return res.status(404).json({ status: false, message: 'File not found' });
    }
    return res.download(target);
  } catch (err) {
    console.error('[downloadJobApplicationFile]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const deleteJobApplication = async (req, res) => {
  try {
    if (!requireMainUser(req, res)) return;
    await ensureJobPortalTables(req.user.id);
    const id = Number(req.params.id || 0);
    const db_name = await workspaceDbPrefix(req.user.id);
    const rows = await q(
      `SELECT resume_file, image_file FROM ${db_name}job_applications WHERE id = ? AND owner_user_id = ? LIMIT 1`,
      [id, req.user.id]
    );
    if (rows.length === 0) return res.status(404).json({ status: false, message: 'Application not found' });
    deleteUpload(rows[0].resume_file);
    deleteUpload(rows[0].image_file);
    await q(`DELETE FROM ${db_name}job_applications WHERE id = ? AND owner_user_id = ?`, [id, req.user.id]);
    return res.json({ status: true, message: 'Application deleted' });
  } catch (err) {
    console.error('[deleteJobApplication]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const updateAccount = async (req, res) => {
  try {
    if (req.user?.role === 'admin') {
      return res.status(403).json({ status: false, message: 'Seller account only' });
    }

    await ensureUserGstColumn();
    await ensureUserAccountColumns();

    const updates = {};
    const fullName = String(req.body?.full_name || '').trim();
    const businessName = String(req.body?.business_name || '').trim();
    const email = String(req.body?.email_id || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const platformId = String(req.body?.platform_id || '').trim();
    const accountType = req.body?.account_type !== undefined ? normalizeAccountType(req.body?.account_type) : '';
    const parentPhone = String(req.body?.parent_phone || '').trim();
    const parentEmail = String(req.body?.parent_email || '').trim().toLowerCase();
    const gstId = req.body?.gst_id !== undefined ? normalizeGstId(req.body?.gst_id) : '';

    if (req.body?.full_name !== undefined) {
      if (!fullName) return res.status(400).json({ status: false, message: 'Full name is required' });
      updates.full_name = fullName;
    }
    if (req.body?.business_name !== undefined) {
      updates.business_name = businessName || null;
    }
    if (req.body?.email_id !== undefined) {
      if (!email) return res.status(400).json({ status: false, message: 'Email is required' });
      updates.email_id = email;
    }
    if (req.body?.phone !== undefined) {
      if (!isValidPhone(phone)) {
        return res.status(400).json({ status: false, message: 'phone must be 10 digits and numbers only' });
      }
      updates.phone = phone;
    }
    if (req.body?.platform_id !== undefined) {
      updates.platform_id = platformId || null;
    }
    if (req.body?.account_type !== undefined) {
      updates.account_type = accountType;
      if (accountType === 'main_user') {
        updates.parent_user_id = null;
      } else {
        const parentWhere = parentEmail ? 'email_id = ?' : 'phone = ?';
        const parentValue = parentEmail || parentPhone;
        if (!parentValue) {
          const currentLink = await q(
            `SELECT parent_user_id FROM ${getHspDBADMINName()}${USERS_TABLE} WHERE id = ? LIMIT 1`,
            [req.user.id]
          );
          if (currentLink[0]?.parent_user_id) {
            updates.parent_user_id = currentLink[0].parent_user_id;
          } else {
            return res.status(400).json({ status: false, message: 'Main user phone or email is required for manager and sub user accounts' });
          }
        } else {
          const parentRows = await q(
            `SELECT id, status, email_verified FROM ${getHspDBADMINName()}${USERS_TABLE}
              WHERE id <> ? AND ${parentWhere} AND account_type = 'main_user' LIMIT 1`,
            [req.user.id, parentValue]
          );
          if (parentRows.length === 0) {
            return res.status(404).json({ status: false, message: 'Main user account not found' });
          }
          if (Number(parentRows[0].status) !== 1 || Number(parentRows[0].email_verified) !== 1) {
            return res.status(403).json({ status: false, message: 'Main user account must be active and verified' });
          }
          updates.parent_user_id = parentRows[0].id;
        }
      }
    }
    if (req.body?.gst_id !== undefined) {
      if (!gstId) return res.status(400).json({ status: false, message: 'GST number is required' });
      if (!isValidGstId(gstId)) {
        return res.status(400).json({ status: false, message: 'Enter a valid 15 character GST number' });
      }
      updates.gst_id = gstId;
    }

    const cols = Object.keys(updates);
    if (cols.length === 0) {
      return res.status(400).json({ status: false, message: 'No account fields supplied' });
    }

    const db_name = getHspDBADMINName();
    if (updates.email_id) {
      const dup = await q(
        `SELECT id FROM ${db_name}${USERS_TABLE} WHERE id <> ? AND email_id = ? LIMIT 1`,
        [req.user.id, updates.email_id]
      );
      if (dup.length > 0) {
        return res.status(409).json({ status: false, message: 'email_id already registered' });
      }
    }
    if (updates.phone) {
      const dup = await q(
        `SELECT id FROM ${db_name}${USERS_TABLE} WHERE id <> ? AND phone = ? LIMIT 1`,
        [req.user.id, updates.phone]
      );
      if (dup.length > 0) {
        return res.status(409).json({ status: false, message: 'email_id or phone already registered' });
      }
    }

    await q(
      `UPDATE ${db_name}${USERS_TABLE}
          SET ${cols.map((col) => `${col} = ?`).join(', ')}, updatedate = NOW()
        WHERE id = ?`,
      [...cols.map((col) => updates[col]), req.user.id]
    );

    const rows = await q(
      `SELECT u.id, u.full_name, u.business_name, u.email_id, u.phone, u.pasword,
              u.plane_start, u.plane_end, u.plane_price, u.platform_id, u.gst_id,
              u.account_type, u.parent_user_id,
              p.prectice_id
         FROM ${db_name}${USERS_TABLE} u
         LEFT JOIN ${db_name}${PRECTICE_TABLE} p ON p.user_id = u.id
        WHERE u.id = ? LIMIT 1`,
      [req.user.id]
    );
    const nextUser = rows[0];
    const prectice_id = nextUser.prectice_id || await ensurePrecticeForUser(nextUser);
    const tokenPayload = buildUserTokenPayload(nextUser, prectice_id);
    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '7d' });

    await q(
      `UPDATE ${db_name}${USERS_TABLE} SET token = ?, updatedate = NOW() WHERE id = ?`,
      [token, req.user.id]
    );

    if (updates.full_name || updates.email_id || updates.phone || updates.platform_id) {
      await q(
        `UPDATE ${db_name}${PRECTICE_TABLE}
            SET full_name = ?, email_id = ?, phone = ?, platform_id = ?, updatedate = NOW()
          WHERE user_id = ?`,
        [nextUser.full_name, nextUser.email_id, nextUser.phone, nextUser.platform_id, req.user.id]
      );
    }

    return res.json({
      status: true,
      message: 'Account updated successfully',
      data: { ...tokenPayload, token },
    });
  } catch (err) {
    console.error('[updateAccount]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

const ensureAdminLoginTable = async () => {
  const db_name = getHspDBADMINName().replace(/\.$/, '');
  await q(`
    CREATE TABLE IF NOT EXISTS \`${db_name}\`.\`adminlogin\` (
      id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
      full_name varchar(150) NOT NULL,
      email_id varchar(191) NOT NULL,
      phone varchar(20) DEFAULT NULL,
      pasword varchar(255) NOT NULL,
      status tinyint(4) NOT NULL DEFAULT 1,
      createdate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedate datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_adminlogin_email_id (email_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
  `);
};

const adminLogin = async (req, res) => {
  try {
    const { email_id, phone, pasword } = req.body || {};
    if ((!email_id && !phone) || !pasword) {
      return res.status(400).json({ status: false, message: 'email_id or phone, and pasword are required' });
    }

    await ensureAdminLoginTable();
    const db_name = getHspDBADMINName().replace(/\.$/, '');
    const whereCol = email_id ? 'email_id' : 'phone';
    const whereVal = email_id ? String(email_id).trim().toLowerCase() : String(phone).trim();
    const rows = await q(
      `SELECT id, full_name, email_id, phone, pasword, status
         FROM \`${db_name}\`.\`adminlogin\`
        WHERE ${whereCol} = ? LIMIT 1`,
      [whereVal]
    );

    if (rows.length === 0) {
      return res.status(401).json({ status: false, message: 'Invalid admin credentials' });
    }

    const admin = rows[0];
    const storedPassword = String(admin.pasword || '');
    const ok = storedPassword.startsWith('$2')
      ? await bcrypt.compare(String(pasword), storedPassword)
      : storedPassword === String(pasword);

    if (!ok) {
      return res.status(401).json({ status: false, message: 'Invalid admin credentials' });
    }
    if (Number(admin.status) !== 1) {
      return res.status(403).json({ status: false, message: 'Admin account is inactive' });
    }

    const tokenPayload = {
      id: admin.id,
      full_name: admin.full_name,
      business_name: 'AVH Admin',
      email_id: admin.email_id,
      phone: admin.phone,
      platform_id: '1,2,3,5',
      prectice_id: admin.id,
      role: 'admin',
    };
    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '7d' });
    return res.json({ status: true, message: 'Admin login successful', data: { ...tokenPayload, token } });
  } catch (err) {
    console.error('[adminLogin]', err.message);
    return res.status(500).json({ status: false, message: err.message });
  }
};

/* ── health ──────────────────────────────────────────────────────────────── */
const health = (_req, res) =>
  res.json({ status: true, message: 'Auth API running' });

module.exports = {
  register,
  verifyOtp,
  resendOtp,
  login,
  adminLogin,
  changePassword,
  renewPlan,
  accountDetails,
  updateAccount,
  billingPdf,
  listStaffUsers,
  createStaffUser,
  updateStaffUser,
  deleteStaffUser,
  listStaffNotifications,
  createStaffNotification,
  markStaffNotificationsSeen,
  replyStaffNotification,
  listLeaveRequests,
  createLeaveRequest,
  updateLeaveRequest,
  listJobs,
  createJob,
  updateJobStatus,
  deleteJob,
  applyJob,
  listJobApplications,
  downloadJobApplicationPdf,
  downloadJobApplicationFile,
  deleteJobApplication,
  health,
};
