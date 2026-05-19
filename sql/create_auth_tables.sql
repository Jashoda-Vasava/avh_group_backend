-- PostgreSQL bootstrap schema for AVH admin/auth tables.
-- The application treats former MySQL database names as PostgreSQL schemas.

BEGIN;

CREATE SCHEMA IF NOT EXISTS stage_avh_admin;
SET search_path TO stage_avh_admin, public;

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  full_name varchar(150) NOT NULL,
  business_name varchar(255) DEFAULT NULL,
  email_id varchar(191) NOT NULL,
  phone varchar(20) NOT NULL,
  pasword varchar(255) NOT NULL,
  gst_id varchar(32) DEFAULT NULL,
  platform_id varchar(500) DEFAULT NULL,
  account_type varchar(30) NOT NULL DEFAULT 'main_user',
  parent_user_id bigint DEFAULT NULL,
  manager_id bigint DEFAULT NULL,
  salary decimal(12,2) DEFAULT NULL,
  position varchar(150) DEFAULT NULL,
  work varchar(500) DEFAULT NULL,
  allowed_platform_ids varchar(500) DEFAULT NULL,
  permissions text DEFAULT NULL,
  token text DEFAULT NULL,
  otp varchar(10) DEFAULT NULL,
  otp_expiry timestamp DEFAULT NULL,
  email_verified smallint NOT NULL DEFAULT 0,
  plane_start timestamp DEFAULT NULL,
  plane_end timestamp DEFAULT NULL,
  plane_price varchar(20) DEFAULT NULL,
  status smallint NOT NULL DEFAULT 1,
  createdate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_users_email_id UNIQUE (email_id),
  CONSTRAINT uq_users_phone UNIQUE (phone)
);

CREATE TABLE IF NOT EXISTS prectice (
  id BIGSERIAL PRIMARY KEY,
  user_id bigint NOT NULL,
  prectice_id varchar(64) NOT NULL,
  full_name varchar(150) NOT NULL,
  pasword varchar(255) NOT NULL,
  email_id varchar(191) NOT NULL,
  phone varchar(20) NOT NULL,
  platform_id varchar(500) DEFAULT NULL,
  createdate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_prectice_id UNIQUE (prectice_id),
  CONSTRAINT uq_prectice_email_id UNIQUE (email_id),
  CONSTRAINT uq_prectice_phone UNIQUE (phone)
);

CREATE TABLE IF NOT EXISTS adminlogin (
  id BIGSERIAL PRIMARY KEY,
  full_name varchar(150) NOT NULL,
  email_id varchar(191) NOT NULL,
  phone varchar(20) DEFAULT NULL,
  pasword varchar(255) NOT NULL,
  status smallint NOT NULL DEFAULT 1,
  createdate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_adminlogin_email_id UNIQUE (email_id)
);

INSERT INTO adminlogin (id, full_name, email_id, phone, pasword, status)
VALUES (1, 'AVH Admin', 'admin@avhgroup.in', '9999999999', '$2b$10$Qc7pqfl8tDWiKSlPp8Ohm.gEIo.WESxY9EaJZoBizpaJUVZ.wa2Ry', 1)
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('adminlogin', 'id'), GREATEST((SELECT MAX(id) FROM adminlogin), 1), true);

CREATE TABLE IF NOT EXISTS contact_leads (
  id BIGSERIAL PRIMARY KEY,
  name varchar(150) NOT NULL,
  email varchar(191) NOT NULL,
  phone varchar(20) DEFAULT NULL,
  message text NOT NULL,
  status varchar(30) NOT NULL DEFAULT 'new',
  createdate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_contact_leads_email ON contact_leads (email);

CREATE TABLE IF NOT EXISTS user_plan_purchases (
  id BIGSERIAL PRIMARY KEY,
  user_id bigint NOT NULL,
  plan_name varchar(100) DEFAULT NULL,
  plan_start timestamp DEFAULT NULL,
  plan_end timestamp DEFAULT NULL,
  plan_price decimal(12,2) NOT NULL DEFAULT 0,
  payment_status varchar(30) NOT NULL DEFAULT 'paid',
  source varchar(50) NOT NULL DEFAULT 'manual',
  createdate timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_user_plan_purchases_user_id ON user_plan_purchases (user_id);
CREATE INDEX IF NOT EXISTS idx_user_plan_purchases_createdate ON user_plan_purchases (createdate);

CREATE TABLE IF NOT EXISTS states (
  id SERIAL PRIMARY KEY,
  name varchar(50) NOT NULL,
  country_id integer NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS cities (
  id SERIAL PRIMARY KEY,
  city varchar(255) NOT NULL,
  state_id integer NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cities_state_id ON cities (state_id);

CREATE TABLE IF NOT EXISTS platforms (
  id SERIAL PRIMARY KEY,
  name varchar(50) NOT NULL,
  status smallint DEFAULT 1
);

INSERT INTO platforms (id, name, status) VALUES
  (1, 'Amazon', 1),
  (2, 'Meesho', 1),
  (3, 'Flipkart', 1),
  (4, 'Snapdeal', 0),
  (5, 'Shopsy', 0),
  (6, 'Ajio', 0),
  (7, 'Myntra', 0)
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('platforms', 'id'), GREATEST((SELECT MAX(id) FROM platforms), 1), true);

COMMIT;
