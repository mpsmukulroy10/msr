// server.ts
import bcrypt3 from "bcryptjs";
import crypto4 from "crypto";
import dotenv2 from "dotenv";
import express from "express";
import fs2 from "fs";
import http from "http";
import jwt from "jsonwebtoken";
import path2 from "path";

// server/db.ts
import Database from "better-sqlite3";
import bcrypt2 from "bcryptjs";
import crypto2 from "crypto";
import dotenv from "dotenv";
import fs from "fs";
import mysql from "mysql2/promise";
import { AsyncLocalStorage } from "node:async_hooks";
import os from "os";
import path from "path";
import pg from "pg";

// server/mongooseDb.ts
import bcrypt from "bcryptjs";
import crypto from "crypto";
import mongoose, { Schema } from "mongoose";
var roleSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true },
    code: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "" }
  },
  { versionKey: false, collection: "roles" }
);
var permissionSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true },
    perm_key: { type: String, required: true, unique: true, trim: true },
    module: { type: String, required: true, trim: true },
    description: { type: String, default: "" }
  },
  { versionKey: false, collection: "permissions" }
);
var rolePermissionSchema = new Schema(
  {
    role_id: { type: Number, required: true },
    permission_id: { type: Number, required: true }
  },
  { versionKey: false, collection: "role_permissions" }
);
rolePermissionSchema.index({ role_id: 1, permission_id: 1 }, { unique: true });
var employeeSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true },
    employee_code: { type: String, required: true, unique: true, trim: true },
    full_name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, default: "" },
    password_hash: { type: String, required: true },
    role_id: { type: Number, required: true },
    is_active: { type: Number, default: 1 },
    last_login_at: { type: String, default: null },
    created_at: { type: String, default: () => formatUtcDateTime() }
  },
  { versionKey: false, collection: "employees" }
);
var appMetaSchema = new Schema(
  {
    meta_key: { type: String, required: true, unique: true },
    meta_value: { type: String, required: true }
  },
  { versionKey: false, collection: "app_meta" }
);
var RoleModel = mongoose.models.Role || mongoose.model("Role", roleSchema);
var PermissionModel = mongoose.models.Permission || mongoose.model("Permission", permissionSchema);
var RolePermissionModel = mongoose.models.RolePermission || mongoose.model("RolePermission", rolePermissionSchema);
var EmployeeModel = mongoose.models.Employee || mongoose.model("Employee", employeeSchema);
var AppMetaModel = mongoose.models.AppMeta || mongoose.model("AppMeta", appMetaSchema);
function formatUtcDateTime(date = /* @__PURE__ */ new Date()) {
  return date.toISOString().slice(0, 19).replace("T", " ");
}
function sanitizeMongoError(err) {
  const raw = err instanceof Error ? err.message : String(err || "Unknown MongoDB error");
  return raw.replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, "mongodb$1://***:***@");
}
function getMongoUri() {
  let raw = (process.env.MONGODB_URI || process.env.STORAGE_MONGODB_URI || process.env.STORAGE_URL || "").trim();
  if (/^MONGODB_URI\s*=/i.test(raw)) {
    raw = raw.replace(/^MONGODB_URI\s*=/i, "").trim();
  }
  if (raw.startsWith('"') && raw.endsWith('"') || raw.startsWith("'") && raw.endsWith("'")) {
    raw = raw.slice(1, -1).trim();
  }
  return raw;
}
function resolveMongoDbName(uri) {
  const explicit = (process.env.MONGODB_DB_NAME || "").trim();
  if (explicit) return explicit;
  try {
    const cleaned = uri.replace(/^mongodb\+srv:\/\//i, "https://").replace(/^mongodb:\/\//i, "http://");
    const parsed = new URL(cleaned);
    const pathDb = parsed.pathname.replace(/^\/+|\/+$/g, "");
    if (pathDb) return pathDb;
  } catch {
  }
  return "sonagrain_erp";
}
var statusState = {
  enabled: false,
  connected: false,
  dbName: "",
  lastSyncedAt: null,
  error: null,
  driver: "mongoose"
};
var connectPromise = null;
function getMongooseStatus() {
  return {
    ...statusState,
    connected: mongoose.connection.readyState === 1 && statusState.connected
  };
}
function setMongooseLastSyncedAt(isoTimestamp) {
  statusState.lastSyncedAt = isoTimestamp;
  statusState.error = null;
  statusState.connected = mongoose.connection.readyState === 1;
}
function setMongooseSyncError(err) {
  statusState.error = sanitizeMongoError(err);
}
function isMongooseConnected() {
  return Boolean(getMongoUri()) && mongoose.connection.readyState === 1;
}
async function connectMongoose() {
  const uri = getMongoUri();
  if (!uri) {
    statusState = {
      enabled: false,
      connected: false,
      dbName: "",
      lastSyncedAt: null,
      error: null,
      driver: "mongoose"
    };
    return null;
  }
  const dbName = resolveMongoDbName(uri);
  statusState.enabled = true;
  statusState.dbName = dbName;
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    statusState.connected = true;
    statusState.error = null;
    return mongoose;
  }
  if (connectPromise) {
    return connectPromise;
  }
  connectPromise = (async () => {
    try {
      await mongoose.connect(uri, {
        dbName,
        serverSelectionTimeoutMS: 8e3,
        connectTimeoutMS: 8e3,
        maxPoolSize: 10
      });
      if (mongoose.connection.db) {
        await mongoose.connection.db.command({ ping: 1 });
      }
      statusState.connected = true;
      statusState.error = null;
      return mongoose;
    } catch (err) {
      statusState.connected = false;
      statusState.error = sanitizeMongoError(err);
      console.warn("MongoDB connection unavailable (using local SQLite fallback):", statusState.error);
      return null;
    } finally {
      connectPromise = null;
    }
  })();
  return connectPromise;
}
async function closeMongoose() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  statusState.connected = false;
}
async function seedMongooseAuthIfEmpty() {
  if (!isMongooseConnected()) return false;
  const roles = [
    { id: 1, code: "OWNER", name: "Mill Owner / Admin", description: "Full unrestricted access including financial overrides, backups, and RBAC" },
    { id: 2, code: "MANAGER", name: "Mill Manager", description: "Operations across godowns, purchases, drying, milling, and sales" },
    { id: 3, code: "WEIGHBRIDGE", name: "Weighbridge Operator", description: "Paddy purchase weigh-ins, weight discrepancy logging, and QR tagging" },
    { id: 4, code: "PRODUCTION", name: "Production Supervisor", description: "Drying batches, Siddho/Atap production runs, and cost sheets" },
    { id: 5, code: "ACCOUNTANT", name: "Chief Accountant", description: "Cash/bank vouchers, party payments, financial reports, and audit logs" },
    { id: 6, code: "SALES", name: "Sales & Dispatch Officer", description: "Direct paddy sales, rice & by-product invoicing, and gate-pass QR" },
    { id: 7, code: "GODOWN_KEEPER", name: "Godown Keeper (\u0997\u09CB\u09A1\u09BE\u0989\u09A8 \u0995\u09BF\u09AA\u09BE\u09B0)", description: "Physical paddy intake, bag ledger, godown stock & transfers only (no monetary access)" }
  ];
  for (const r of roles) {
    await RoleModel.updateOne({ id: r.id }, { $setOnInsert: r }, { upsert: true });
  }
  const permsRaw = [
    ["dashboard.view", "Dashboard", "View executive analytics and KPIs"],
    ["paddy.purchase.create", "Procurement", "Record paddy purchases and weighbridge entries"],
    ["stock.transfer", "Inventory", "Execute inter-godown stock transfers"],
    ["paddy.sale.create", "Sales", "Execute direct paddy sales without milling"],
    ["drying.manage", "Drying", "Create and complete paddy drying cycles"],
    ["production.manage", "Production", "Manage Siddho & Atap milling batches and cost sheets"],
    ["rice.sale.create", "Sales", "Create rice and by-product sales invoices"],
    ["weighbridge.operate", "Weighbridge", "Operate digital/manual weighbridge scale"],
    ["qr.scan", "Traceability", "Scan and inspect QR lot traceability"],
    ["parties.manage", "Parties", "Manage suppliers and customers"],
    ["accounting.view", "Accounting", "View cash, bank, and trial balance ledgers"],
    ["accounting.post", "Accounting", "Post payments, receipts, and journal vouchers"],
    ["employees.manage", "Admin", "Create/update employees and role permissions"],
    ["reports.export", "Reports", "Export PDF and Excel reports"],
    ["audit.view", "Security", "View immutable audit logs"],
    ["backup.manage", "Security", "Create and restore database backups"]
  ];
  for (let idx = 0; idx < permsRaw.length; idx++) {
    const [perm_key, module, description] = permsRaw[idx];
    const pid = idx + 1;
    await PermissionModel.updateOne(
      { id: pid },
      { $setOnInsert: { id: pid, perm_key, module, description } },
      { upsert: true }
    );
    const roleAssignments = [{ role_id: 1, permission_id: pid }];
    if (!["employees.manage", "backup.manage"].includes(perm_key)) roleAssignments.push({ role_id: 2, permission_id: pid });
    if (["dashboard.view", "paddy.purchase.create", "weighbridge.operate", "qr.scan"].includes(perm_key)) {
      roleAssignments.push({ role_id: 3, permission_id: pid });
    }
    if (["dashboard.view", "drying.manage", "production.manage", "stock.transfer", "qr.scan"].includes(perm_key)) {
      roleAssignments.push({ role_id: 4, permission_id: pid });
    }
    if (["dashboard.view", "accounting.view", "accounting.post", "parties.manage", "reports.export", "audit.view"].includes(perm_key)) {
      roleAssignments.push({ role_id: 5, permission_id: pid });
    }
    if (["dashboard.view", "paddy.sale.create", "rice.sale.create", "parties.manage", "qr.scan", "reports.export"].includes(perm_key)) {
      roleAssignments.push({ role_id: 6, permission_id: pid });
    }
    if (["dashboard.view", "paddy.purchase.create", "stock.transfer", "weighbridge.operate", "qr.scan"].includes(perm_key)) {
      roleAssignments.push({ role_id: 7, permission_id: pid });
    }
    for (const rp of roleAssignments) {
      await RolePermissionModel.updateOne(rp, { $setOnInsert: rp }, { upsert: true });
    }
  }
  const envAdminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const envAdminPass = (process.env.ADMIN_PASSWORD || "").trim();
  const existingEmpCount = await EmployeeModel.countDocuments();
  if (existingEmpCount === 0) {
    const nowStr = formatUtcDateTime();
    const adminEmail = envAdminEmail || "admin@gmail.com";
    const adminHash = bcrypt.hashSync(envAdminPass || "admin", 10);
    const staffHash = bcrypt.hashSync("Mill@2026", 10);
    const seedEmployees = [
      { id: 1, employee_code: "EMP-001", full_name: "Admin", email: adminEmail, phone: "+880 1711-000000", password_hash: adminHash, role_id: 1, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 2, employee_code: "EMP-002", full_name: "Suman Das", email: "weighbridge@sonagrain.com", phone: "+91 98300 11002", password_hash: staffHash, role_id: 3, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 3, employee_code: "EMP-003", full_name: "Prakash Sen", email: "production@sonagrain.com", phone: "+91 98300 11003", password_hash: staffHash, role_id: 4, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 4, employee_code: "EMP-004", full_name: "Meera Chatterjee", email: "accounts@sonagrain.com", phone: "+91 98300 11004", password_hash: staffHash, role_id: 5, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 5, employee_code: "EMP-005", full_name: "Debashis Paul", email: "sales@sonagrain.com", phone: "+91 98300 11005", password_hash: staffHash, role_id: 6, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 6, employee_code: "EMP-006", full_name: "\u09B0\u09A4\u09A8 \u09AE\u09A3\u09CD\u09A1\u09B2 (\u0997\u09CB\u09A1\u09BE\u0989\u09A8 \u0995\u09BF\u09AA\u09BE\u09B0)", email: "godown@sonagrain.com", phone: "+880 1711-000606", password_hash: staffHash, role_id: 7, is_active: 1, last_login_at: null, created_at: nowStr }
    ];
    for (const emp of seedEmployees) {
      await EmployeeModel.updateOne({ id: emp.id }, { $setOnInsert: emp }, { upsert: true });
    }
  } else if (envAdminEmail || envAdminPass) {
    const updates = {};
    if (envAdminEmail) updates.email = envAdminEmail;
    if (envAdminPass) updates.password_hash = bcrypt.hashSync(envAdminPass, 10);
    await EmployeeModel.updateOne({ id: 1 }, { $set: updates });
  }
  return true;
}
async function findEmployeeByEmailMongo(email) {
  if (!isMongooseConnected()) return null;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  return EmployeeModel.findOne({ email: cleanEmail }).lean().exec();
}
async function findEmployeeByIdMongo(id) {
  if (!isMongooseConnected()) return null;
  return EmployeeModel.findOne({ id }).lean().exec();
}
async function getEmployeeWithPermissionsMongo(employeeId) {
  if (!isMongooseConnected()) return null;
  const emp = await EmployeeModel.findOne({ id: employeeId }).lean().exec();
  if (!emp || !emp.is_active) return null;
  const role = await RoleModel.findOne({ id: emp.role_id }).lean().exec();
  if (!role) return null;
  const rolePerms = await RolePermissionModel.find({ role_id: emp.role_id }).lean().exec();
  const permIds = rolePerms.map((rp) => rp.permission_id);
  const perms = permIds.length > 0 ? await PermissionModel.find({ id: { $in: permIds } }).lean().exec() : [];
  return {
    id: emp.id,
    employee_code: emp.employee_code,
    full_name: emp.full_name,
    email: emp.email,
    role_id: emp.role_id,
    role_code: role.code,
    role_name: role.name,
    permissions: perms.map((p) => p.perm_key)
  };
}
async function updateEmployeeLastLoginMongo(employeeId, timestamp = formatUtcDateTime()) {
  if (!isMongooseConnected()) return;
  await EmployeeModel.updateOne({ id: employeeId }, { $set: { last_login_at: timestamp } }).exec();
}
async function updateEmployeePasswordMongo(employeeId, passwordHash) {
  if (!isMongooseConnected()) return;
  await EmployeeModel.updateOne({ id: employeeId }, { $set: { password_hash: passwordHash } }).exec();
}
async function listEmployeesAndRbacMongo() {
  if (!isMongooseConnected()) return null;
  const [emps, roles, permissions, role_permissions] = await Promise.all([
    EmployeeModel.find({}).sort({ id: 1 }).lean().exec(),
    RoleModel.find({}).sort({ id: 1 }).lean().exec(),
    PermissionModel.find({}).sort({ id: 1 }).lean().exec(),
    RolePermissionModel.find({}).lean().exec()
  ]);
  const roleMap = /* @__PURE__ */ new Map();
  for (const r of roles) roleMap.set(r.id, r);
  const employees = emps.map((e) => {
    const r = roleMap.get(e.role_id);
    return {
      id: e.id,
      employee_code: e.employee_code,
      full_name: e.full_name,
      email: e.email,
      phone: e.phone || "",
      role_id: e.role_id,
      is_active: e.is_active,
      last_login_at: e.last_login_at ?? null,
      role_code: r?.code || "",
      role_name: r?.name || ""
    };
  });
  return { employees, roles, permissions, role_permissions };
}
async function createEmployeeMongo(input) {
  const cleanEmail = input.email.trim().toLowerCase();
  const duplicate = await EmployeeModel.findOne({ email: cleanEmail }).lean().exec();
  if (duplicate) {
    throw new Error("An employee with this email already exists");
  }
  const role = await RoleModel.findOne({ id: input.role_id }).lean().exec();
  if (!role) {
    throw new Error("Invalid role selected");
  }
  const last = await EmployeeModel.findOne({}).sort({ id: -1 }).lean().exec();
  const nextId = (last?.id || 0) + 1;
  const empCode = `EMP-${String(nextId).padStart(3, "0")}`;
  const createdAt = formatUtcDateTime();
  const rawDoc = {
    id: nextId,
    employee_code: empCode,
    full_name: input.full_name.trim(),
    email: cleanEmail,
    phone: (input.phone || "").trim(),
    password_hash: input.password_hash,
    role_id: input.role_id,
    is_active: 1,
    last_login_at: null,
    created_at: createdAt
  };
  await EmployeeModel.create(rawDoc);
  return {
    rawDoc,
    employee: {
      id: rawDoc.id,
      employee_code: rawDoc.employee_code,
      full_name: rawDoc.full_name,
      email: rawDoc.email,
      phone: rawDoc.phone,
      role_id: rawDoc.role_id,
      is_active: rawDoc.is_active,
      role_code: role.code,
      role_name: role.name
    }
  };
}
async function updateEmployeeMongo(targetId, input) {
  const existing = await EmployeeModel.findOne({ id: targetId }).lean().exec();
  if (!existing) {
    throw new Error("NOT_FOUND:Employee not found");
  }
  const existingRole = await RoleModel.findOne({ id: existing.role_id }).lean().exec();
  const nextName = (input.full_name ?? existing.full_name).trim();
  const nextEmail = (input.email ?? existing.email).trim().toLowerCase();
  const nextPhone = input.phone !== void 0 ? String(input.phone).trim() : existing.phone || "";
  const nextRoleId = input.role_id !== void 0 ? Number(input.role_id) : existing.role_id;
  const nextActive = input.is_active !== void 0 ? input.is_active ? 1 : 0 : existing.is_active;
  if (!nextName || !nextEmail) {
    throw new Error("Full name and email are required");
  }
  const duplicate = await EmployeeModel.findOne({ email: nextEmail, id: { $ne: targetId } }).lean().exec();
  if (duplicate) {
    throw new Error("Another employee already uses this email");
  }
  const targetRole = await RoleModel.findOne({ id: nextRoleId }).lean().exec();
  if (!targetRole) {
    throw new Error("Invalid role selected");
  }
  if (existingRole?.code === "OWNER" && existing.is_active === 1 && (targetRole.code !== "OWNER" || nextActive !== 1)) {
    const ownerRole = await RoleModel.findOne({ code: "OWNER" }).lean().exec();
    const otherActiveOwners = ownerRole ? await EmployeeModel.countDocuments({ role_id: ownerRole.id, is_active: 1, id: { $ne: targetId } }) : 0;
    if (otherActiveOwners < 1) {
      throw new Error("Cannot deactivate or demote the last active Mill Owner account");
    }
  }
  const setFields = {
    full_name: nextName,
    email: nextEmail,
    phone: nextPhone,
    role_id: nextRoleId,
    is_active: nextActive
  };
  if (input.password_hash) {
    setFields.password_hash = input.password_hash;
  }
  const updatedDoc = await EmployeeModel.findOneAndUpdate(
    { id: targetId },
    { $set: setFields },
    { new: true }
  ).lean().exec();
  if (!updatedDoc) {
    throw new Error("NOT_FOUND:Employee not found");
  }
  return {
    before: {
      full_name: existing.full_name,
      email: existing.email,
      role_id: existing.role_id,
      is_active: existing.is_active
    },
    rawDoc: updatedDoc,
    employee: {
      id: updatedDoc.id,
      employee_code: updatedDoc.employee_code,
      full_name: updatedDoc.full_name,
      email: updatedDoc.email,
      phone: updatedDoc.phone,
      role_id: updatedDoc.role_id,
      is_active: updatedDoc.is_active,
      last_login_at: updatedDoc.last_login_at ?? null,
      role_code: targetRole.code,
      role_name: targetRole.name
    }
  };
}
async function getOrCreateJwtSecretMongo() {
  if (!isMongooseConnected()) return null;
  const existing = await AppMetaModel.findOne({ meta_key: "jwt_secret" }).lean().exec();
  if (existing?.meta_value) return existing.meta_value;
  const generated = crypto.randomBytes(32).toString("hex");
  await AppMetaModel.updateOne(
    { meta_key: "jwt_secret" },
    { $setOnInsert: { meta_key: "jwt_secret", meta_value: generated } },
    { upsert: true }
  );
  const stored = await AppMetaModel.findOne({ meta_key: "jwt_secret" }).lean().exec();
  return stored?.meta_value || generated;
}
async function isAdminSetupRequiredMongo() {
  if (!isMongooseConnected()) return false;
  if ((process.env.ADMIN_EMAIL || "").trim() || (process.env.ADMIN_PASSWORD || "").trim()) {
    return false;
  }
  const claimed = await AppMetaModel.findOne({ meta_key: "admin_setup_claimed" }).lean().exec();
  if (claimed?.meta_value === "1") return false;
  const empCount = await EmployeeModel.countDocuments();
  if (empCount === 0) return true;
  const emp1 = await EmployeeModel.findOne({ id: 1 }).lean().exec();
  return Boolean(
    emp1 && emp1.email === "admin@gmail.com" && !emp1.last_login_at && bcrypt.compareSync("admin", emp1.password_hash)
  );
}
async function markAdminSetupClaimedMongo() {
  if (!isMongooseConnected()) return;
  await AppMetaModel.updateOne(
    { meta_key: "admin_setup_claimed" },
    { $set: { meta_value: "1" } },
    { upsert: true }
  );
}
async function claimAdminSetupMongo(input) {
  if (!isMongooseConnected()) {
    throw new Error("Mongoose is not connected");
  }
  const allowed = await isAdminSetupRequiredMongo();
  if (!allowed) {
    throw new Error("ALREADY_CLAIMED:Admin account is already configured. Please sign in.");
  }
  await seedMongooseAuthIfEmpty();
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.full_name.trim() || "Admin";
  const duplicate = await EmployeeModel.findOne({ email: cleanEmail, id: { $ne: 1 } }).lean().exec();
  if (duplicate) {
    throw new Error("Another employee already uses this email");
  }
  const nowStr = formatUtcDateTime();
  const updated = await EmployeeModel.findOneAndUpdate(
    { id: 1 },
    {
      $set: {
        employee_code: "EMP-001",
        full_name: cleanName,
        email: cleanEmail,
        password_hash: input.password_hash,
        role_id: 1,
        is_active: 1,
        last_login_at: nowStr
      },
      $setOnInsert: {
        id: 1,
        phone: "+880 1711-000000",
        created_at: nowStr
      }
    },
    { new: true, upsert: true }
  ).lean().exec();
  await markAdminSetupClaimedMongo();
  if (!updated) {
    throw new Error("Failed to save Admin account");
  }
  return updated;
}

// server/mongoSync.ts
import mongoose2 from "mongoose";
var ERP_TABLES = [
  "app_meta",
  "company_settings",
  "roles",
  "permissions",
  "role_permissions",
  "employees",
  "warehouses",
  "parties",
  "product_units",
  "product_categories",
  "items",
  "accounts",
  "paddy_purchases",
  "paddy_purchase_returns",
  "paddy_purchase_documents",
  "inventory_lots",
  "stock_transfers",
  "paddy_drying_batches",
  "chatal_batches",
  "chatal_batch_inputs",
  "chatal_batch_expenses",
  "chatal_expense_payments",
  "chatal_batch_dispatches",
  "production_batches",
  "production_batch_inputs",
  "production_batch_expenses",
  "production_expense_payments",
  "production_cost_sheets",
  "production_outputs",
  "sales_invoices",
  "sales_invoice_items",
  "sales_invoice_lot_allocations",
  "sales_returns",
  "paddy_sales",
  "paddy_sale_returns",
  "stock_ledger",
  "weighbridge_logs",
  "qr_tags",
  "journal_entries",
  "journal_lines",
  "payments",
  "supplier_bag_ledger",
  "sync_logs",
  "audit_logs",
  "backup_history",
  "sms_logs"
];
var ERP_TABLES_SET = new Set(ERP_TABLES);
var COMPOSITE_KEY_TABLES = /* @__PURE__ */ new Set(["role_permissions", "qr_tags", "app_meta"]);
function getMongoStatus() {
  return getMongooseStatus();
}
var pendingTables = /* @__PURE__ */ new Set();
var syncTimer = null;
var syncChain = Promise.resolve();
function extractModifiedTablesFromSql(sql) {
  const tables = [];
  const patterns = [
    /\bINSERT\s+(?:OR\s+(?:IGNORE|REPLACE)\s+)?INTO\s+["`]?([a-zA-Z0-9_]+)["`]?/gi,
    /\bREPLACE\s+INTO\s+["`]?([a-zA-Z0-9_]+)["`]?/gi,
    /\bUPDATE\s+["`]?([a-zA-Z0-9_]+)["`]?\s+SET\b/gi,
    /\bDELETE\s+FROM\s+["`]?([a-zA-Z0-9_]+)["`]?/gi
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(sql)) !== null) {
      const tbl = m[1];
      if (tbl && ERP_TABLES_SET.has(tbl)) {
        tables.push(tbl);
      }
    }
  }
  return tables;
}
async function connectMongo() {
  const conn = await connectMongoose();
  if (!conn || !mongoose2.connection.db) return null;
  return mongoose2.connection.db;
}
async function hydrateSqliteFromMongo(sqliteDb2) {
  const uri = getMongoUri();
  if (!uri) return "disabled";
  const db2 = await connectMongo();
  if (!db2) return "error";
  try {
    const empCount = await db2.collection("employees").countDocuments();
    if (empCount === 0) {
      return "empty";
    }
    const tableColumnsMap = /* @__PURE__ */ new Map();
    for (const table of ERP_TABLES) {
      const cols = sqliteDb2.prepare(`PRAGMA table_info("${table}")`).all();
      tableColumnsMap.set(
        table,
        cols.map((c) => c.name)
      );
    }
    const tableDocsMap = /* @__PURE__ */ new Map();
    const BATCH_SIZE = 10;
    for (let i = 0; i < ERP_TABLES.length; i += BATCH_SIZE) {
      const batch = ERP_TABLES.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (table) => {
          const docs = await db2.collection(table).find({}).toArray();
          return [table, docs];
        })
      );
      for (const [table, docs] of results) {
        tableDocsMap.set(table, docs);
      }
    }
    sqliteDb2.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;");
    try {
      for (const table of [...ERP_TABLES].reverse()) {
        sqliteDb2.prepare(`DELETE FROM "${table}"`).run();
      }
      sqliteDb2.prepare("DELETE FROM sqlite_sequence").run();
      for (const table of ERP_TABLES) {
        const docs = tableDocsMap.get(table) || [];
        if (docs.length === 0) continue;
        const validCols = tableColumnsMap.get(table) || [];
        if (validCols.length === 0) continue;
        const docKeys = /* @__PURE__ */ new Set();
        for (const doc of docs) {
          for (const k of Object.keys(doc)) {
            if (k !== "_id") docKeys.add(k);
          }
        }
        const colsToInsert = validCols.filter((c) => docKeys.has(c));
        if (colsToInsert.length === 0) continue;
        const placeholders = colsToInsert.map(() => "?").join(", ");
        const colList = colsToInsert.map((c) => `"${c}"`).join(", ");
        const insertStmt = sqliteDb2.prepare(`INSERT OR REPLACE INTO "${table}" (${colList}) VALUES (${placeholders})`);
        for (const doc of docs) {
          const vals = colsToInsert.map((c) => {
            const v = doc[c];
            if (v === void 0) return null;
            if (typeof v === "boolean") return v ? 1 : 0;
            return v;
          });
          insertStmt.run(...vals);
        }
      }
      sqliteDb2.exec("COMMIT;");
    } catch (err) {
      try {
        sqliteDb2.exec("ROLLBACK;");
      } catch {
      }
      throw err;
    } finally {
      sqliteDb2.exec("PRAGMA foreign_keys = ON;");
    }
    setMongooseLastSyncedAt((/* @__PURE__ */ new Date()).toISOString());
    return "hydrated";
  } catch (err) {
    setMongooseSyncError(err);
    console.error("MongoDB hydration failed:", sanitizeMongoError(err));
    return "error";
  }
}
async function pushTablesToMongo(sqliteDb2, tables) {
  const db2 = await connectMongo();
  if (!db2) return;
  for (const table of tables) {
    if (!ERP_TABLES_SET.has(table)) continue;
    const rows = sqliteDb2.prepare(`SELECT * FROM "${table}"`).all();
    const col = db2.collection(table);
    if (rows.length === 0) {
      await col.deleteMany({});
      continue;
    }
    if (!COMPOSITE_KEY_TABLES.has(table) && Object.prototype.hasOwnProperty.call(rows[0], "id")) {
      const ids = rows.map((r) => r.id);
      const ops = rows.map((row) => ({
        replaceOne: {
          filter: { id: row.id },
          replacement: row,
          upsert: true
        }
      }));
      await col.bulkWrite(ops, { ordered: false });
      await col.deleteMany({ id: { $nin: ids } });
    } else {
      await col.deleteMany({});
      await col.insertMany(rows, { ordered: false });
    }
  }
  setMongooseLastSyncedAt((/* @__PURE__ */ new Date()).toISOString());
}
function queueMongoTableSync(sqliteDb2, tables) {
  if (!getMongoUri() || tables.length === 0) return;
  for (const t of tables) {
    if (ERP_TABLES_SET.has(t)) pendingTables.add(t);
  }
  if (pendingTables.size === 0) return;
  if (syncTimer) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    const batch = Array.from(pendingTables);
    pendingTables.clear();
    if (batch.length === 0) return;
    syncChain = syncChain.then(() => pushTablesToMongo(sqliteDb2, batch)).catch((err) => {
      setMongooseSyncError(err);
      console.error("MongoDB background sync error:", sanitizeMongoError(err));
    });
  }, 40);
}
async function syncAllTablesToMongo(sqliteDb2) {
  if (!getMongoUri()) return;
  syncChain = syncChain.then(() => pushTablesToMongo(sqliteDb2, [...ERP_TABLES])).catch((err) => {
    setMongooseSyncError(err);
    console.error("MongoDB full sync error:", sanitizeMongoError(err));
  });
  await syncChain;
}
async function flushMongoSync(sqliteDb2) {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (sqliteDb2 && pendingTables.size > 0 && getMongoUri()) {
    const batch = Array.from(pendingTables);
    pendingTables.clear();
    syncChain = syncChain.then(() => pushTablesToMongo(sqliteDb2, batch)).catch((err) => {
      setMongooseSyncError(err);
      console.error("MongoDB flush error:", sanitizeMongoError(err));
    });
  }
  await syncChain;
}
async function closeMongo() {
  await closeMongoose();
}

// server/db.ts
dotenv.config();
pg.types.setTypeParser(20, (val) => parseInt(val, 10));
pg.types.setTypeParser(1700, (val) => parseFloat(val));
pg.types.setTypeParser(1114, (val) => val);
pg.types.setTypeParser(1184, (val) => val);
var isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
function resolveWritableDataDir() {
  const fallbackDir = path.join(os.tmpdir(), "sonagrain-data");
  if (isServerlessRuntime) {
    if (!fs.existsSync(fallbackDir)) {
      fs.mkdirSync(fallbackDir, { recursive: true });
    }
    return fallbackDir;
  }
  const localDir = path.resolve(process.cwd(), "data");
  try {
    if (!fs.existsSync(localDir)) {
      fs.mkdirSync(localDir, { recursive: true });
    }
    fs.accessSync(localDir, fs.constants.W_OK);
    return localDir;
  } catch {
    if (!fs.existsSync(fallbackDir)) {
      fs.mkdirSync(fallbackDir, { recursive: true });
    }
    return fallbackDir;
  }
}
var DATA_DIR = resolveWritableDataDir();
var DB_PATH = path.join(DATA_DIR, "sonagrain.db");
var rawDbUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRESQL_URL || process.env.MYSQL_URL || process.env.MYSQL_PUBLIC_URL || process.env.MARIADB_URL || "").trim();
var rawDbHost = (process.env.DB_HOST || process.env.MYSQL_HOST || process.env.MARIADB_HOST || process.env.PGHOST || process.env.POSTGRES_HOST || "").trim();
var explicitClient = (process.env.DB_CLIENT || process.env.DB_TYPE || "").trim().toLowerCase();
var isPostgres = Boolean(
  /^postgres(ql)?:\/\//i.test(rawDbUrl) || process.env.PGHOST || process.env.POSTGRES_HOST || explicitClient === "postgres" || explicitClient === "postgresql" || explicitClient === "pg"
);
var isMysql = !isPostgres && Boolean(
  rawDbUrl && /^(mysql2?|mariadb):\/\//i.test(rawDbUrl) || rawDbHost || explicitClient === "mysql" || explicitClient === "mariadb"
);
var isMongo = !isPostgres && !isMysql && Boolean(getMongoUri());
var dbEngine = isPostgres ? "postgres" : isMysql ? "mysql" : isMongo ? "mongoose+mongodb" : "sqlite";
var txStorage = new AsyncLocalStorage();
var sqliteDb = null;
var mysqlPool = null;
var pgPool = null;
var sqliteTxChain = Promise.resolve();
var SERIAL_ID_TABLES = /* @__PURE__ */ new Set([
  "roles",
  "permissions",
  "employees",
  "warehouses",
  "parties",
  "product_units",
  "product_categories",
  "items",
  "accounts",
  "inventory_lots",
  "stock_ledger",
  "paddy_purchases",
  "paddy_purchase_returns",
  "paddy_purchase_documents",
  "stock_transfers",
  "paddy_sales",
  "paddy_sale_returns",
  "paddy_drying_batches",
  "chatal_batches",
  "chatal_batch_inputs",
  "chatal_batch_expenses",
  "chatal_expense_payments",
  "chatal_batch_dispatches",
  "production_batches",
  "production_outputs",
  "production_cost_sheets",
  "production_batch_inputs",
  "production_batch_expenses",
  "production_expense_payments",
  "sales_invoices",
  "sales_invoice_items",
  "sales_invoice_lot_allocations",
  "sales_returns",
  "weighbridge_logs",
  "journal_entries",
  "journal_lines",
  "payments",
  "sync_logs",
  "audit_logs",
  "backup_history",
  "supplier_bag_ledger"
]);
function sanitizeParams(params) {
  return params.map((p) => {
    if (p === void 0) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p;
  });
}
function normalizeSqlForMysql(sql) {
  return sql.replace(/\bdatetime\(\s*'now'\s*\)/gi, "NOW()").replace(/\bdate\(\s*'now'\s*\)/gi, "CURDATE()").replace(/\bINSERT\s+OR\s+IGNORE\b/gi, "INSERT IGNORE").replace(/\bINSERT\s+OR\s+REPLACE\b/gi, "REPLACE");
}
function normalizeSqlForPostgres(sql) {
  if (/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+qr_tags\b/i.test(sql)) {
    sql = sql.replace(/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+/i, "INSERT INTO ").trimEnd() + " ON CONFLICT (qr_code_uid) DO UPDATE SET entity_type = EXCLUDED.entity_type, entity_id = EXCLUDED.entity_id, entity_code = EXCLUDED.entity_code, payload_json = EXCLUDED.payload_json";
  } else if (/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+sync_logs\b/i.test(sql)) {
    sql = sql.replace(/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+/i, "INSERT INTO ").trimEnd() + " ON CONFLICT (client_uuid) DO UPDATE SET device_id = EXCLUDED.device_id, client_type = EXCLUDED.client_type, endpoint = EXCLUDED.endpoint, status = EXCLUDED.status, conflict_reason = EXCLUDED.conflict_reason, response_json = EXCLUDED.response_json, employee_id = EXCLUDED.employee_id";
  } else if (/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+app_meta\b/i.test(sql)) {
    sql = sql.replace(/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+/i, "INSERT INTO ").trimEnd() + " ON CONFLICT (meta_key) DO UPDATE SET meta_value = EXCLUDED.meta_value";
  } else if (/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+employees\b/i.test(sql)) {
    const colMatch = sql.match(/INSERT\s+OR\s+REPLACE\s+INTO\s+employees\s*\(([^)]+)\)/i);
    const cols = colMatch ? colMatch[1].split(",").map((c) => c.trim().replace(/["`]/g, "")).filter((c) => c && c.toLowerCase() !== "id") : ["employee_code", "full_name", "email", "phone", "password_hash", "role_id", "is_active"];
    const updates = cols.map((c) => `${c} = EXCLUDED.${c}`).join(", ");
    sql = sql.replace(/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+/i, "INSERT INTO ").trimEnd() + ` ON CONFLICT (id) DO UPDATE SET ${updates}`;
  }
  let appendOnConflictDoNothing = false;
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(sql)) {
    sql = sql.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i, "INSERT INTO");
    appendOnConflictDoNothing = true;
  }
  sql = sql.replace(/\bdatetime\(\s*'now'\s*\)/gi, "NOW()").replace(/\bdate\(\s*'now'\s*\)/gi, "TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')").replace(/\bdate\(\s*([^)]+?)\s*\)/gi, "CAST($1 AS DATE)");
  let out = "";
  let paramIdx = 0;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
    } else if (ch === "`") {
      out += '"';
    } else if (ch === "?") {
      paramIdx += 1;
      out += `$${paramIdx}`;
    } else {
      out += ch;
    }
  }
  out = out.replace(
    /('(?:''|[^'])*')|\b([aA][sS])\s+([a-z][a-z0-9_]*[A-Z][a-zA-Z0-9_]*)\b/g,
    (match, quotedStr, asKw, aliasName) => quotedStr ? quotedStr : `${asKw} "${aliasName}"`
  );
  if (appendOnConflictDoNothing && !/\bON\s+CONFLICT\b/i.test(out)) {
    out = out.replace(/;?\s*$/, "") + " ON CONFLICT DO NOTHING";
  }
  const insertMatch = out.match(/^\s*INSERT\s+INTO\s+"?([a-zA-Z0-9_]+)"?/i);
  if (insertMatch && SERIAL_ID_TABLES.has(insertMatch[1]) && !/\bRETURNING\b/i.test(out)) {
    out = out.replace(/;?\s*$/, "") + " RETURNING id";
  }
  return out;
}
function resolvePostgresSsl(sslModeParam, sslRootCertParam, hostHint) {
  const mode = (sslModeParam || process.env.PGSSLMODE || "").toLowerCase();
  const explicitSsl = process.env.DB_SSL === "true" || process.env.DB_SSL === "1";
  if (mode === "disable" || process.env.DB_SSL === "false") {
    return false;
  }
  const caEnv = (process.env.DB_SSL_CA || process.env.PGSSLROOTCERT || sslRootCertParam || "").trim();
  if (caEnv) {
    if (caEnv.includes("BEGIN CERTIFICATE")) {
      return { rejectUnauthorized: true, ca: caEnv };
    }
    const resolvedCaPath = path.resolve(process.cwd(), caEnv);
    if (fs.existsSync(resolvedCaPath)) {
      return { rejectUnauthorized: true, ca: fs.readFileSync(resolvedCaPath, "utf8") };
    }
  }
  const lowerHost = (hostHint || "").toLowerCase();
  const isManagedCloudHost = lowerHost.includes("neon.tech") || lowerHost.includes("supabase.") || lowerHost.includes("railway.app") || lowerHost.includes("render.com") || lowerHost.includes("vercel-storage.com");
  if (explicitSsl || isManagedCloudHost || ["require", "verify-ca", "verify-full", "prefer", "true", "1"].includes(mode)) {
    return { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === "true" };
  }
  return false;
}
function createPostgresPool() {
  if (rawDbUrl && /^postgres(ql)?:\/\//i.test(rawDbUrl)) {
    const parsed = new URL(rawDbUrl);
    const sslMode = parsed.searchParams.get("sslmode") || parsed.searchParams.get("ssl") || "";
    const sslRootCert = parsed.searchParams.get("sslrootcert") || "";
    const ssl2 = resolvePostgresSsl(sslMode, sslRootCert, parsed.hostname);
    return new pg.Pool({
      host: parsed.hostname,
      port: Number(parsed.port || process.env.DB_PORT || process.env.PGPORT || 5432),
      user: decodeURIComponent(parsed.username || process.env.DB_USER || process.env.PGUSER || "postgres"),
      password: decodeURIComponent(parsed.password || process.env.DB_PASS || process.env.DB_PASSWORD || process.env.PGPASSWORD || ""),
      database: parsed.pathname.replace(/^\//, "") || process.env.DB_NAME || process.env.PGDATABASE || "postgres",
      max: Number(process.env.PG_POOL_MAX || 4),
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 15e3,
      keepAlive: true,
      ...ssl2 ? { ssl: ssl2 } : {}
    });
  }
  const host = rawDbHost || "127.0.0.1";
  const ssl = resolvePostgresSsl(void 0, void 0, host);
  return new pg.Pool({
    host,
    port: Number(process.env.DB_PORT || process.env.PGPORT || process.env.POSTGRES_PORT || 5432),
    user: process.env.DB_USER || process.env.PGUSER || process.env.POSTGRES_USER || "postgres",
    password: process.env.DB_PASS ?? process.env.DB_PASSWORD ?? process.env.PGPASSWORD ?? process.env.POSTGRES_PASSWORD ?? "",
    database: process.env.DB_NAME || process.env.PGDATABASE || process.env.POSTGRES_DB || "app",
    max: Number(process.env.PG_POOL_MAX || 4),
    idleTimeoutMillis: 3e4,
    connectionTimeoutMillis: 15e3,
    keepAlive: true,
    ...ssl ? { ssl } : {}
  });
}
function createMysqlPool() {
  if (rawDbUrl && /^(mysql2?|mariadb):\/\//i.test(rawDbUrl)) {
    const parsed = new URL(rawDbUrl.replace(/^(mysql2?|mariadb):\/\//i, "mysql://"));
    const sslParam = (parsed.searchParams.get("ssl") || parsed.searchParams.get("ssl-mode") || parsed.searchParams.get("sslmode") || "").toLowerCase();
    const sslRootCert = parsed.searchParams.get("sslrootcert") || parsed.searchParams.get("sslca") || "";
    const ssl2 = resolvePostgresSsl(sslParam, sslRootCert);
    return mysql.createPool({
      host: parsed.hostname,
      port: Number(parsed.port || process.env.DB_PORT || process.env.MYSQL_PORT || process.env.MARIADB_PORT || 3306),
      user: decodeURIComponent(parsed.username || process.env.DB_USER || process.env.MYSQL_USER || process.env.MARIADB_USER || "root"),
      password: decodeURIComponent(
        parsed.password || process.env.DB_PASS || process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD || process.env.MARIADB_PASSWORD || ""
      ),
      database: parsed.pathname.replace(/^\//, "") || process.env.DB_NAME || process.env.MYSQL_DATABASE || process.env.MARIADB_DATABASE || "sonagrain_erp",
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      decimalNumbers: true,
      dateStrings: true,
      charset: "utf8mb4",
      ...ssl2 ? { ssl: ssl2 } : {}
    });
  }
  const ssl = resolvePostgresSsl();
  return mysql.createPool({
    host: rawDbHost,
    port: Number(process.env.DB_PORT || process.env.MYSQL_PORT || process.env.MARIADB_PORT || 3306),
    user: process.env.DB_USER || process.env.MYSQL_USER || process.env.MARIADB_USER || "root",
    password: process.env.DB_PASS ?? process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? process.env.MARIADB_PASSWORD ?? process.env.MYSQL_ROOT_PASSWORD ?? "",
    database: process.env.DB_NAME || process.env.MYSQL_DATABASE || process.env.MARIADB_DATABASE || "sonagrain_erp",
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    decimalNumbers: true,
    dateStrings: true,
    charset: "utf8mb4",
    ...ssl ? { ssl } : {}
  });
}
if (isPostgres) {
  pgPool = createPostgresPool();
  pgPool.on("error", (err) => {
    console.error("PostgreSQL pool idle client error:", err.message);
  });
} else if (isMysql) {
  mysqlPool = createMysqlPool();
} else {
  sqliteDb = new Database(DB_PATH);
  sqliteDb.pragma("journal_mode = DELETE");
  sqliteDb.pragma("synchronous = FULL");
  sqliteDb.pragma("foreign_keys = ON");
}
function getMysqlExecutor() {
  const store = txStorage.getStore();
  if (store?.conn) return store.conn;
  if (!mysqlPool) throw new Error("MySQL connection pool is not initialized");
  return mysqlPool;
}
function getPgExecutor() {
  const store = txStorage.getStore();
  if (store?.pgClient) return store.pgClient;
  if (!pgPool) throw new Error("PostgreSQL connection pool is not initialized");
  return pgPool;
}
var db = {
  prepare(sql) {
    if (isPostgres) {
      const normalizedSql = normalizeSqlForPostgres(sql);
      return {
        async get(...params) {
          const executor = getPgExecutor();
          const result = await executor.query(normalizedSql, sanitizeParams(params));
          return result.rows[0];
        },
        async all(...params) {
          const executor = getPgExecutor();
          const result = await executor.query(normalizedSql, sanitizeParams(params));
          return result.rows;
        },
        async run(...params) {
          const executor = getPgExecutor();
          const result = await executor.query(normalizedSql, sanitizeParams(params));
          const insertedId = result.rows?.[0]?.id;
          return {
            lastInsertRowid: insertedId != null ? Number(insertedId) : 0,
            changes: Number(result.rowCount || 0)
          };
        }
      };
    }
    if (isMysql) {
      const normalizedSql = normalizeSqlForMysql(sql);
      return {
        async get(...params) {
          const executor = getMysqlExecutor();
          const [rows] = await executor.query(normalizedSql, sanitizeParams(params));
          return rows[0];
        },
        async all(...params) {
          const executor = getMysqlExecutor();
          const [rows] = await executor.query(normalizedSql, sanitizeParams(params));
          return rows;
        },
        async run(...params) {
          const executor = getMysqlExecutor();
          const [result] = await executor.query(normalizedSql, sanitizeParams(params));
          return {
            lastInsertRowid: Number(result.insertId || 0),
            changes: Number(result.affectedRows || 0)
          };
        }
      };
    }
    const stmt = sqliteDb.prepare(sql);
    return {
      async get(...params) {
        return stmt.get(...sanitizeParams(params));
      },
      async all(...params) {
        return stmt.all(...sanitizeParams(params));
      },
      async run(...params) {
        const info = stmt.run(...sanitizeParams(params));
        if (isMongo && info.changes > 0) {
          const modified = extractModifiedTablesFromSql(sql);
          if (modified.length > 0) {
            const store = txStorage.getStore();
            if (store?.dirtyTables) {
              for (const t of modified) store.dirtyTables.add(t);
            } else {
              queueMongoTableSync(sqliteDb, modified);
            }
          }
        }
        return {
          lastInsertRowid: Number(info.lastInsertRowid || 0),
          changes: Number(info.changes || 0)
        };
      }
    };
  },
  async exec(sql) {
    if (isPostgres) {
      const executor = getPgExecutor();
      await executor.query(sql);
      return;
    }
    if (isMysql) {
      const executor = getMysqlExecutor();
      const statements = sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s.length > 0);
      for (const s of statements) {
        await executor.query(normalizeSqlForMysql(s));
      }
      return;
    }
    sqliteDb.exec(sql);
  },
  transaction(fn) {
    return async () => {
      if (isPostgres) {
        const existing2 = txStorage.getStore();
        if (existing2?.pgClient) {
          return await fn();
        }
        if (!pgPool) throw new Error("PostgreSQL connection pool is not initialized");
        const pgClient = await pgPool.connect();
        try {
          await pgClient.query("BEGIN");
          const out = await txStorage.run({ pgClient }, fn);
          await pgClient.query("COMMIT");
          return out;
        } catch (err) {
          try {
            await pgClient.query("ROLLBACK");
          } catch {
          }
          throw err;
        } finally {
          pgClient.release();
        }
      }
      if (isMysql) {
        const existing2 = txStorage.getStore();
        if (existing2?.conn) {
          return await fn();
        }
        if (!mysqlPool) throw new Error("MySQL connection pool is not initialized");
        const conn = await mysqlPool.getConnection();
        try {
          await conn.beginTransaction();
          const out = await txStorage.run({ conn }, fn);
          await conn.commit();
          return out;
        } catch (err) {
          try {
            await conn.rollback();
          } catch {
          }
          throw err;
        } finally {
          conn.release();
        }
      }
      const existing = txStorage.getStore();
      if (existing) {
        return await fn();
      }
      const runTx = async () => {
        const dirtyTables = /* @__PURE__ */ new Set();
        sqliteDb.exec("BEGIN IMMEDIATE");
        try {
          const out = await txStorage.run({ conn: null, dirtyTables }, fn);
          sqliteDb.exec("COMMIT");
          if (isMongo && dirtyTables.size > 0) {
            queueMongoTableSync(sqliteDb, Array.from(dirtyTables));
          }
          return out;
        } catch (err) {
          try {
            sqliteDb.exec("ROLLBACK");
          } catch {
          }
          throw err;
        }
      };
      let release;
      const prev = sqliteTxChain;
      sqliteTxChain = new Promise((res) => {
        release = res;
      });
      await prev;
      try {
        return await runTx();
      } finally {
        release();
      }
    };
  }
};
var RESETTABLE_TABLES = /* @__PURE__ */ new Set([
  "sales_returns",
  "sales_invoice_lot_allocations",
  "stock_ledger",
  "production_outputs",
  "production_expense_payments",
  "production_batch_expenses",
  "production_batch_inputs",
  "production_cost_sheets",
  "production_batches",
  "chatal_batch_dispatches",
  "chatal_expense_payments",
  "chatal_batch_expenses",
  "chatal_batch_inputs",
  "chatal_batches",
  "paddy_drying_batches",
  "sales_invoice_items",
  "sales_invoices",
  "paddy_purchase_documents",
  "paddy_purchase_returns",
  "paddy_sale_returns",
  "paddy_sales",
  "stock_transfers",
  "supplier_bag_ledger",
  "paddy_purchases",
  "weighbridge_logs",
  "inventory_lots",
  "qr_tags",
  "journal_lines",
  "journal_entries",
  "payments",
  "sync_logs",
  "backup_history",
  "audit_logs",
  "parties",
  "items",
  "warehouses",
  "product_categories",
  "product_units"
]);
async function resetAutoIncrement(tableName) {
  if (!RESETTABLE_TABLES.has(tableName)) {
    throw new Error(`Invalid table for sequence reset: ${tableName}`);
  }
  if (isPostgres) {
    if (!SERIAL_ID_TABLES.has(tableName)) return;
    await db.prepare(`SELECT setval(pg_get_serial_sequence('${tableName}', 'id'), 1, false)`).get();
  } else if (isMysql) {
    await db.prepare(`ALTER TABLE \`${tableName}\` AUTO_INCREMENT = 1`).run();
  } else {
    await db.prepare("DELETE FROM sqlite_sequence WHERE name = ?").run(tableName);
  }
}
async function syncPostgresSequences() {
  if (!isPostgres) return;
  const doLines = Array.from(SERIAL_ID_TABLES).map(
    (tbl) => `PERFORM setval(pg_get_serial_sequence('${tbl}', 'id'), COALESCE((SELECT MAX(id) FROM "${tbl}"), 1), EXISTS(SELECT 1 FROM "${tbl}"));`
  );
  await db.exec(`DO $$ BEGIN
${doLines.join("\n")}
END $$;`);
}
async function ensureMysqlColumn(tableName, columnName, definitionSql) {
  const row = await db.prepare(
    `SELECT COUNT(*) as c FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`
  ).get(tableName, columnName);
  if (!row || Number(row.c) === 0) {
    await db.prepare(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definitionSql}`).run();
  }
}
function convertMysqlDdlToPostgres(ddl) {
  return ddl.replace(/\bINT\s+AUTO_INCREMENT\s+PRIMARY\s+KEY\b/gi, "SERIAL PRIMARY KEY").replace(/\bBIGINT\s+AUTO_INCREMENT\s+PRIMARY\s+KEY\b/gi, "BIGSERIAL PRIMARY KEY").replace(/\bTINYINT\b/gi, "SMALLINT").replace(/\bDOUBLE\b/gi, "DOUBLE PRECISION").replace(/\bLONGTEXT\b/gi, "TEXT").replace(/\bDATETIME\b/gi, "TIMESTAMP").replace(/\s*ENGINE=InnoDB\s+DEFAULT\s+CHARSET=utf8mb4\s+COLLATE=utf8mb4_unicode_ci/gi, "");
}
var MYSQL_DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS roles (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(64) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      description TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS permissions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      perm_key VARCHAR(100) NOT NULL UNIQUE,
      module VARCHAR(80) NOT NULL,
      description TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS role_permissions (
      role_id INT NOT NULL,
      permission_id INT NOT NULL,
      PRIMARY KEY (role_id, permission_id),
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS employees (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_code VARCHAR(50) NOT NULL UNIQUE,
      full_name VARCHAR(150) NOT NULL,
      email VARCHAR(191) NOT NULL UNIQUE,
      phone VARCHAR(50),
      password_hash VARCHAR(255) NOT NULL,
      role_id INT NOT NULL,
      is_active TINYINT NOT NULL DEFAULT 1,
      last_login_at VARCHAR(40),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (role_id) REFERENCES roles(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS warehouses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      warehouse_type VARCHAR(60) NOT NULL,
      location VARCHAR(255),
      capacity_kg DOUBLE NOT NULL DEFAULT 0,
      manager_employee_id INT,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (manager_employee_id) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS parties (
      id INT AUTO_INCREMENT PRIMARY KEY,
      party_code VARCHAR(50) NOT NULL UNIQUE,
      party_type VARCHAR(40) NOT NULL,
      name VARCHAR(191) NOT NULL,
      contact_person VARCHAR(150),
      phone VARCHAR(50),
      email VARCHAR(191),
      tax_id VARCHAR(80),
      address TEXT,
      credit_limit DOUBLE NOT NULL DEFAULT 0,
      opening_balance DOUBLE NOT NULL DEFAULT 0,
      current_balance DOUBLE NOT NULL DEFAULT 0,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS product_units (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      symbol VARCHAR(40) NOT NULL,
      base_weight_kg DOUBLE NOT NULL DEFAULT 1,
      description TEXT,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS product_categories (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(60) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      group_type VARCHAR(60) NOT NULL DEFAULT 'FINISHED_GOOD',
      default_costing_method VARCHAR(40) NOT NULL DEFAULT 'FIFO',
      description TEXT,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sku VARCHAR(60) NOT NULL UNIQUE,
      name VARCHAR(191) NOT NULL,
      category VARCHAR(60) NOT NULL,
      process_grade VARCHAR(60) NOT NULL,
      unit VARCHAR(40) NOT NULL DEFAULT 'KG',
      bag_weight_kg DOUBLE NOT NULL DEFAULT 50,
      costing_method VARCHAR(40) NOT NULL DEFAULT 'FIFO',
      default_rate DOUBLE NOT NULL DEFAULT 0,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS accounts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      account_code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(191) NOT NULL,
      account_type VARCHAR(40) NOT NULL,
      balance DOUBLE NOT NULL DEFAULT 0,
      is_system TINYINT NOT NULL DEFAULT 1
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inventory_lots (
      id INT AUTO_INCREMENT PRIMARY KEY,
      lot_code VARCHAR(64) NOT NULL UNIQUE,
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      item_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      source_type VARCHAR(60) NOT NULL,
      source_id INT,
      origin_batch_id INT,
      initial_qty_kg DOUBLE NOT NULL,
      remaining_qty_kg DOUBLE NOT NULL,
      initial_bags INT NOT NULL DEFAULT 0,
      remaining_bags INT NOT NULL DEFAULT 0,
      pack_size_kg DOUBLE NOT NULL DEFAULT 0,
      unit_cost_per_kg DOUBLE NOT NULL,
      moisture_pct DOUBLE,
      weight_pending TINYINT NOT NULL DEFAULT 0,
      pending_cost_total DOUBLE NOT NULL DEFAULT 0,
      dispatched_qty_kg DOUBLE NOT NULL DEFAULT 0,
      dispatched_bags INT NOT NULL DEFAULT 0,
      extra_torn_bags INT NOT NULL DEFAULT 0,
      received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      version INT NOT NULL DEFAULT 1,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS stock_ledger (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      lot_id INT NOT NULL,
      item_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      movement_type VARCHAR(60) NOT NULL,
      reference_type VARCHAR(60) NOT NULL,
      reference_id INT NOT NULL,
      qty_change_kg DOUBLE NOT NULL,
      unit_cost_per_kg DOUBLE NOT NULL,
      total_cost DOUBLE NOT NULL,
      balance_after_kg DOUBLE NOT NULL,
      employee_id INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (lot_id) REFERENCES inventory_lots(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (employee_id) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS paddy_purchases (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      purchase_no VARCHAR(64) NOT NULL UNIQUE,
      supplier_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      item_id INT NOT NULL,
      vehicle_no VARCHAR(80),
      challan_no VARCHAR(80),
      bag_count INT NOT NULL DEFAULT 0,
      jute_bag_count INT NOT NULL DEFAULT 0,
      plastic_bag_count INT NOT NULL DEFAULT 0,
      moisture_pct DOUBLE NOT NULL DEFAULT 14,
      supplier_claimed_weight_kg DOUBLE NOT NULL,
      scale_weight_kg DOUBLE NOT NULL,
      received_weight_kg DOUBLE NOT NULL,
      payment_weight_kg DOUBLE NOT NULL,
      weight_loss_kg DOUBLE NOT NULL DEFAULT 0,
      settlement_unit_kg DOUBLE NOT NULL DEFAULT 75.5,
      settlement_rate DOUBLE NOT NULL DEFAULT 0,
      weight_discrepancy_kg DOUBLE NOT NULL,
      discrepancy_flagged TINYINT NOT NULL DEFAULT 0,
      discrepancy_notes TEXT,
      rate_per_kg DOUBLE NOT NULL,
      total_payable DOUBLE NOT NULL,
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      returned_qty_kg DOUBLE NOT NULL DEFAULT 0,
      returned_amount DOUBLE NOT NULL DEFAULT 0,
      payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
      pricing_status VARCHAR(30) NOT NULL DEFAULT 'PRICED',
      paddy_condition VARCHAR(20) NOT NULL DEFAULT 'RAW_WET',
      split_summary_json LONGTEXT,
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      weighbridge_mode VARCHAR(40) NOT NULL DEFAULT 'MANUAL',
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (supplier_id) REFERENCES parties(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS paddy_purchase_returns (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      return_no VARCHAR(64) NOT NULL UNIQUE,
      purchase_id INT NOT NULL,
      supplier_id INT NOT NULL,
      item_id INT NOT NULL,
      return_qty_kg DOUBLE NOT NULL,
      return_bags INT NOT NULL DEFAULT 0,
      return_jute_bags INT NOT NULL DEFAULT 0,
      return_plastic_bags INT NOT NULL DEFAULT 0,
      return_amount DOUBLE NOT NULL,
      refund_mode VARCHAR(40) NOT NULL DEFAULT 'ADJUST_PAYABLE',
      account_id INT,
      reason TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (purchase_id) REFERENCES paddy_purchases(id),
      FOREIGN KEY (supplier_id) REFERENCES parties(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS paddy_purchase_documents (
      id INT AUTO_INCREMENT PRIMARY KEY,
      purchase_id INT NOT NULL,
      doc_type VARCHAR(40) NOT NULL DEFAULT 'SCALE_SLIP',
      title VARCHAR(191) NOT NULL DEFAULT '',
      file_name VARCHAR(191) NOT NULL DEFAULT '',
      mime_type VARCHAR(80) NOT NULL,
      file_size INT NOT NULL DEFAULT 0,
      data_url LONGTEXT NOT NULL,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (purchase_id) REFERENCES paddy_purchases(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS stock_transfers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      transfer_no VARCHAR(64) NOT NULL UNIQUE,
      from_warehouse_id INT NOT NULL,
      to_warehouse_id INT NOT NULL,
      item_id INT NOT NULL,
      qty_kg DOUBLE NOT NULL,
      bag_count INT NOT NULL DEFAULT 0,
      unit_divisor DOUBLE NOT NULL DEFAULT 75.5,
      net_units DOUBLE NOT NULL DEFAULT 0,
      bag_unit_rate DOUBLE NOT NULL DEFAULT 0,
      costing_method VARCHAR(40) NOT NULL DEFAULT 'FIFO',
      total_cost DOUBLE NOT NULL,
      vehicle_or_driver VARCHAR(150),
      notes TEXT,
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS paddy_sales (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      sale_no VARCHAR(64) NOT NULL UNIQUE,
      customer_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      item_id INT NOT NULL,
      qty_kg DOUBLE NOT NULL,
      rate_per_kg DOUBLE NOT NULL,
      total_amount DOUBLE NOT NULL,
      costing_method VARCHAR(40) NOT NULL DEFAULT 'FIFO',
      cogs_amount DOUBLE NOT NULL,
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
      vehicle_no VARCHAR(80),
      challan_no VARCHAR(80),
      bag_count INT NOT NULL DEFAULT 0,
      jute_bag_count INT NOT NULL DEFAULT 0,
      plastic_bag_count INT NOT NULL DEFAULT 0,
      moisture_pct DOUBLE NOT NULL DEFAULT 14,
      scale_weight_kg DOUBLE NOT NULL DEFAULT 0,
      payment_weight_kg DOUBLE NOT NULL DEFAULT 0,
      weight_loss_kg DOUBLE NOT NULL DEFAULT 0,
      settlement_unit_kg DOUBLE NOT NULL DEFAULT 75.5,
      settlement_rate DOUBLE NOT NULL DEFAULT 0,
      source_lot_id INT,
      extra_torn_bags INT NOT NULL DEFAULT 0,
      returned_qty_kg DOUBLE NOT NULL DEFAULT 0,
      returned_amount DOUBLE NOT NULL DEFAULT 0,
      notes TEXT,
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES parties(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS paddy_sale_returns (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      return_no VARCHAR(64) NOT NULL UNIQUE,
      sale_id INT NOT NULL,
      customer_id INT NOT NULL,
      item_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      return_type VARCHAR(40) NOT NULL DEFAULT 'PHYSICAL_RETURN',
      return_qty_kg DOUBLE NOT NULL DEFAULT 0,
      return_bags INT NOT NULL DEFAULT 0,
      return_jute_bags INT NOT NULL DEFAULT 0,
      return_plastic_bags INT NOT NULL DEFAULT 0,
      return_amount DOUBLE NOT NULL,
      cogs_reversed DOUBLE NOT NULL DEFAULT 0,
      refund_mode VARCHAR(40) NOT NULL DEFAULT 'ADJUST_RECEIVABLE',
      account_id INT,
      reason TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (sale_id) REFERENCES paddy_sales(id),
      FOREIGN KEY (customer_id) REFERENCES parties(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS paddy_drying_batches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      drying_no VARCHAR(64) NOT NULL UNIQUE,
      purchase_id INT NULL,
      source_warehouse_id INT NOT NULL,
      dest_warehouse_id INT NOT NULL,
      item_id INT NOT NULL,
      drying_method VARCHAR(60) NOT NULL,
      input_qty_kg DOUBLE NOT NULL,
      input_bags INT NOT NULL DEFAULT 0,
      output_bags INT NOT NULL DEFAULT 0,
      dispatched_bags INT NOT NULL DEFAULT 0,
      extra_torn_bags INT NOT NULL DEFAULT 0,
      weight_pending TINYINT NOT NULL DEFAULT 0,
      initial_moisture_pct DOUBLE NOT NULL,
      final_moisture_pct DOUBLE NOT NULL,
      output_qty_kg DOUBLE NOT NULL,
      moisture_loss_kg DOUBLE NOT NULL,
      fuel_power_cost DOUBLE NOT NULL DEFAULT 0,
      labor_cost DOUBLE NOT NULL DEFAULT 0,
      input_paddy_cost DOUBLE NOT NULL,
      output_unit_cost_per_kg DOUBLE NOT NULL,
      exit_settlement_unit_kg DOUBLE NOT NULL DEFAULT 75.5,
      exit_settlement_rate DOUBLE NOT NULL DEFAULT 0,
      exit_total_value DOUBLE NOT NULL DEFAULT 0,
      notes TEXT,
      status VARCHAR(40) NOT NULL DEFAULT 'COMPLETED',
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (dest_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS production_batches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      batch_no VARCHAR(64) NOT NULL UNIQUE,
      process_type VARCHAR(60) NOT NULL,
      source_warehouse_id INT NOT NULL,
      paddy_item_id INT NOT NULL,
      input_paddy_qty_kg DOUBLE NOT NULL,
      input_bag_count INT NOT NULL DEFAULT 0,
      dryer_no VARCHAR(80) NOT NULL DEFAULT '',
      dryer_count DOUBLE NOT NULL DEFAULT 1,
      unit_divisor DOUBLE NOT NULL DEFAULT 75.5,
      paddy_net_units DOUBLE NOT NULL DEFAULT 0,
      paddy_bag_unit_rate DOUBLE NOT NULL DEFAULT 0,
      paddy_formula_cost DOUBLE NOT NULL DEFAULT 0,
      costing_method VARCHAR(40) NOT NULL DEFAULT 'FIFO',
      soaking_hours DOUBLE NOT NULL DEFAULT 0,
      steaming_temp_c DOUBLE NOT NULL DEFAULT 0,
      head_rice_qty_kg DOUBLE NOT NULL DEFAULT 0,
      broken_rice_qty_kg DOUBLE NOT NULL DEFAULT 0,
      bran_qty_kg DOUBLE NOT NULL DEFAULT 0,
      husk_qty_kg DOUBLE NOT NULL DEFAULT 0,
      wastage_qty_kg DOUBLE NOT NULL DEFAULT 0,
      head_rice_yield_pct DOUBLE NOT NULL DEFAULT 0,
      total_recovery_pct DOUBLE NOT NULL DEFAULT 0,
      status VARCHAR(40) NOT NULL DEFAULT 'COMPLETED',
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      notes TEXT,
      created_by INT NOT NULL,
      started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS production_outputs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      batch_id INT NOT NULL,
      item_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      output_type VARCHAR(60) NOT NULL,
      pack_size_kg DOUBLE NOT NULL DEFAULT 0,
      bag_count INT NOT NULL DEFAULT 0,
      rate_per_bag DOUBLE NOT NULL DEFAULT 0,
      qty_kg DOUBLE NOT NULL,
      allocated_unit_cost_per_kg DOUBLE NOT NULL,
      total_value DOUBLE NOT NULL,
      lot_id INT,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (lot_id) REFERENCES inventory_lots(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS production_cost_sheets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      batch_id INT NOT NULL UNIQUE,
      raw_paddy_cost DOUBLE NOT NULL,
      labor_cost DOUBLE NOT NULL DEFAULT 0,
      electricity_cost DOUBLE NOT NULL DEFAULT 0,
      fuel_boiler_cost DOUBLE NOT NULL DEFAULT 0,
      machinery_overhead_cost DOUBLE NOT NULL DEFAULT 0,
      packaging_cost DOUBLE NOT NULL DEFAULT 0,
      gross_batch_cost DOUBLE NOT NULL,
      byproduct_credit_value DOUBLE NOT NULL DEFAULT 0,
      net_head_rice_cost DOUBLE NOT NULL,
      cost_per_kg_head_rice DOUBLE NOT NULL,
      cost_per_bag_head_rice DOUBLE NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS production_batch_inputs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      batch_id INT NOT NULL,
      source_warehouse_id INT NOT NULL,
      paddy_item_id INT NOT NULL,
      bag_count INT NOT NULL DEFAULT 0,
      qty_kg DOUBLE NOT NULL,
      unit_divisor DOUBLE NOT NULL DEFAULT 75.5,
      net_units DOUBLE NOT NULL DEFAULT 0,
      bag_unit_rate DOUBLE NOT NULL DEFAULT 0,
      paddy_cost DOUBLE NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS production_batch_expenses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      batch_id INT NOT NULL,
      expense_category VARCHAR(60) NOT NULL DEFAULT 'GENERAL',
      vendor_name VARCHAR(191) DEFAULT '',
      labor_cost DOUBLE NOT NULL DEFAULT 0,
      electricity_cost DOUBLE NOT NULL DEFAULT 0,
      fuel_boiler_cost DOUBLE NOT NULL DEFAULT 0,
      machinery_overhead_cost DOUBLE NOT NULL DEFAULT 0,
      packaging_cost DOUBLE NOT NULL DEFAULT 0,
      total_amount DOUBLE NOT NULL DEFAULT 0,
      payment_status VARCHAR(30) NOT NULL DEFAULT 'PAID',
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      account_id INT,
      paid_at DATETIME,
      notes TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS production_expense_payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      expense_id INT NOT NULL,
      batch_id INT NOT NULL,
      account_id INT NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode VARCHAR(40) NOT NULL DEFAULT 'CASH',
      reference_no VARCHAR(100),
      receipt_no VARCHAR(64),
      notes TEXT,
      paid_by INT,
      paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (expense_id) REFERENCES production_batch_expenses(id) ON DELETE CASCADE,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (paid_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS chatal_batches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      chatal_no VARCHAR(64) NOT NULL UNIQUE,
      title VARCHAR(191) NOT NULL DEFAULT '',
      chatal_warehouse_id INT NOT NULL,
      paddy_item_id INT NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
      total_intake_bags INT NOT NULL DEFAULT 0,
      total_intake_kg DOUBLE NOT NULL DEFAULT 0,
      total_paddy_cost DOUBLE NOT NULL DEFAULT 0,
      drying_cost DOUBLE NOT NULL DEFAULT 0,
      khamal_cost DOUBLE NOT NULL DEFAULT 0,
      other_cost DOUBLE NOT NULL DEFAULT 0,
      moisture_loss_kg DOUBLE NOT NULL DEFAULT 0,
      notes TEXT,
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at DATETIME,
      FOREIGN KEY (chatal_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS chatal_batch_inputs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      chatal_batch_id INT NOT NULL,
      source_warehouse_id INT NOT NULL,
      paddy_item_id INT NOT NULL,
      purchase_id INT,
      lot_id INT,
      bag_count INT NOT NULL DEFAULT 0,
      qty_kg DOUBLE NOT NULL,
      unit_divisor DOUBLE NOT NULL DEFAULT 75.5,
      net_units DOUBLE NOT NULL DEFAULT 0,
      bag_unit_rate DOUBLE NOT NULL DEFAULT 0,
      paddy_cost DOUBLE NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (chatal_batch_id) REFERENCES chatal_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS chatal_batch_expenses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      chatal_batch_id INT NOT NULL,
      expense_type VARCHAR(50) NOT NULL DEFAULT 'DRYING',
      vendor_name VARCHAR(191) DEFAULT '',
      total_amount DOUBLE NOT NULL DEFAULT 0,
      payment_status VARCHAR(30) NOT NULL DEFAULT 'PAID',
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      account_id INT,
      paid_at DATETIME,
      notes TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (chatal_batch_id) REFERENCES chatal_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS chatal_expense_payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      receipt_no VARCHAR(64),
      expense_id INT NOT NULL,
      chatal_batch_id INT NOT NULL,
      account_id INT NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode VARCHAR(40) NOT NULL DEFAULT 'CASH',
      reference_no VARCHAR(100),
      notes TEXT,
      paid_by INT,
      paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (expense_id) REFERENCES chatal_batch_expenses(id) ON DELETE CASCADE,
      FOREIGN KEY (chatal_batch_id) REFERENCES chatal_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (paid_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS chatal_batch_dispatches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      chatal_batch_id INT NOT NULL,
      round_no INT NOT NULL DEFAULT 1,
      from_warehouse_id INT NOT NULL,
      dest_warehouse_id INT NOT NULL,
      dest_lot_id INT,
      paddy_item_id INT NOT NULL,
      bag_count INT NOT NULL DEFAULT 0,
      qty_kg DOUBLE NOT NULL DEFAULT 0,
      weight_pending TINYINT NOT NULL DEFAULT 0,
      allocated_cost DOUBLE NOT NULL DEFAULT 0,
      sale_style_unit_kg DOUBLE NOT NULL DEFAULT 75.5,
      sale_style_rate DOUBLE NOT NULL DEFAULT 0,
      sale_style_est_value DOUBLE NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (chatal_batch_id) REFERENCES chatal_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (dest_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (dest_lot_id) REFERENCES inventory_lots(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sales_invoices (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      invoice_no VARCHAR(64) NOT NULL UNIQUE,
      customer_id INT NOT NULL,
      subtotal_amount DOUBLE NOT NULL,
      tax_amount DOUBLE NOT NULL DEFAULT 0,
      discount_amount DOUBLE NOT NULL DEFAULT 0,
      total_amount DOUBLE NOT NULL,
      total_cogs DOUBLE NOT NULL,
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      returned_qty_kg DOUBLE NOT NULL DEFAULT 0,
      returned_amount DOUBLE NOT NULL DEFAULT 0,
      payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
      vehicle_no VARCHAR(80),
      qr_code_uid VARCHAR(64) NOT NULL UNIQUE,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES parties(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sales_invoice_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_id INT NOT NULL,
      item_id INT NOT NULL,
      warehouse_id INT NOT NULL,
      qty_kg DOUBLE NOT NULL,
      bag_count INT NOT NULL DEFAULT 0,
      pack_size_kg DOUBLE NOT NULL DEFAULT 50,
      rate_per_bag DOUBLE NOT NULL DEFAULT 0,
      rate_per_kg DOUBLE NOT NULL,
      line_total DOUBLE NOT NULL,
      costing_method VARCHAR(40) NOT NULL DEFAULT 'FIFO',
      line_cogs DOUBLE NOT NULL,
      FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sales_invoice_lot_allocations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_id INT NOT NULL,
      invoice_item_id INT,
      lot_id INT NOT NULL,
      batch_id INT,
      item_id INT NOT NULL,
      qty_kg DOUBLE NOT NULL,
      bag_count INT NOT NULL DEFAULT 0,
      cost_per_kg DOUBLE NOT NULL,
      cost_amount DOUBLE NOT NULL,
      sale_rate_per_kg DOUBLE NOT NULL,
      sale_amount DOUBLE NOT NULL,
      profit_amount DOUBLE NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
      FOREIGN KEY (lot_id) REFERENCES inventory_lots(id),
      FOREIGN KEY (batch_id) REFERENCES production_batches(id),
      FOREIGN KEY (item_id) REFERENCES items(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sales_returns (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      return_no VARCHAR(64) NOT NULL UNIQUE,
      invoice_id INT NOT NULL,
      customer_id INT NOT NULL,
      return_type VARCHAR(40) NOT NULL DEFAULT 'PHYSICAL_RETURN',
      total_qty_kg DOUBLE NOT NULL DEFAULT 0,
      total_bags INT NOT NULL DEFAULT 0,
      return_amount DOUBLE NOT NULL,
      cogs_reversed DOUBLE NOT NULL DEFAULT 0,
      refund_mode VARCHAR(40) NOT NULL DEFAULT 'ADJUST_RECEIVABLE',
      account_id INT,
      items_json LONGTEXT,
      reason TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id),
      FOREIGN KEY (customer_id) REFERENCES parties(id),
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS weighbridge_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      ticket_no VARCHAR(64) NOT NULL UNIQUE,
      vehicle_no VARCHAR(80) NOT NULL,
      driver_name VARCHAR(150),
      gross_weight_kg DOUBLE NOT NULL,
      tare_weight_kg DOUBLE NOT NULL,
      net_weight_kg DOUBLE NOT NULL,
      device_mode VARCHAR(40) NOT NULL,
      raw_device_string TEXT,
      linked_type VARCHAR(60),
      linked_id INT,
      operator_id INT NOT NULL,
      captured_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (operator_id) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS qr_tags (
      qr_code_uid VARCHAR(64) PRIMARY KEY,
      entity_type VARCHAR(60) NOT NULL,
      entity_id INT NOT NULL,
      entity_code VARCHAR(80) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS journal_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      voucher_no VARCHAR(64) NOT NULL UNIQUE,
      entry_date VARCHAR(20) NOT NULL,
      description TEXT NOT NULL,
      reference_type VARCHAR(60),
      reference_id INT,
      is_posted TINYINT NOT NULL DEFAULT 1,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS journal_lines (
      id INT AUTO_INCREMENT PRIMARY KEY,
      journal_entry_id INT NOT NULL,
      account_id INT NOT NULL,
      debit DOUBLE NOT NULL DEFAULT 0,
      credit DOUBLE NOT NULL DEFAULT 0,
      party_id INT,
      FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (party_id) REFERENCES parties(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      payment_no VARCHAR(64) NOT NULL UNIQUE,
      direction VARCHAR(30) NOT NULL,
      voucher_type VARCHAR(50) NOT NULL DEFAULT 'DUE_SETTLEMENT',
      party_id INT NOT NULL,
      account_id INT NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode VARCHAR(40) NOT NULL,
      reference_no VARCHAR(100),
      settled_ref_no VARCHAR(150),
      notes TEXT,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (party_id) REFERENCES parties(id),
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sync_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      device_id VARCHAR(80) NOT NULL,
      client_type VARCHAR(40) NOT NULL,
      endpoint VARCHAR(191) NOT NULL,
      status VARCHAR(40) NOT NULL,
      conflict_reason TEXT,
      response_json LONGTEXT,
      employee_id INT NOT NULL,
      synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (employee_id) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT,
      employee_name VARCHAR(150) NOT NULL,
      action VARCHAR(80) NOT NULL,
      entity_type VARCHAR(60) NOT NULL,
      entity_id VARCHAR(100) NOT NULL,
      before_json LONGTEXT,
      after_json LONGTEXT,
      ip_address VARCHAR(80),
      device_type VARCHAR(40),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS backup_history (
      id INT AUTO_INCREMENT PRIMARY KEY,
      backup_name VARCHAR(191) NOT NULL,
      file_size_bytes BIGINT NOT NULL,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS company_settings (
      id INT PRIMARY KEY,
      company_name_en VARCHAR(191) NOT NULL DEFAULT 'Maya Special Rice',
      company_name_bn VARCHAR(191) NOT NULL DEFAULT '\u09AE\u09BE\u09DF\u09BE \u09B8\u09CD\u09AA\u09C7\u09B6\u09BE\u09B2 \u09B0\u09BE\u0987\u09B8',
      short_code VARCHAR(16) NOT NULL DEFAULT 'MS',
      tagline_en VARCHAR(255) NOT NULL DEFAULT 'Automated Parboiled & Raw Rice Mill \xB7 Weighbridge, Milling & Wholesale Trade',
      tagline_bn VARCHAR(255) NOT NULL DEFAULT '\u0985\u099F\u09CB\u09AE\u09C7\u099F\u09BF\u0995 \u09B8\u09BF\u09A6\u09CD\u09A7 \u0993 \u0986\u09A4\u09AA \u09B0\u09BE\u0987\u09B8 \u09AE\u09BF\u09B2 \xB7 \u09A1\u09BF\u099C\u09BF\u099F\u09BE\u09B2 \u0993\u09AF\u09BC\u09C7\u09AC\u09CD\u09B0\u09BF\u099C, \u09AA\u09CD\u09B0\u09B8\u09C7\u09B8\u09BF\u0982 \u0993 \u099A\u09BE\u09B2 \u09AC\u09BF\u09AA\u09A3\u09A8',
      address_en VARCHAR(255) NOT NULL DEFAULT 'Plot 14, BSCIC Industrial Estate, Bogura-5800, Bangladesh',
      address_bn VARCHAR(255) NOT NULL DEFAULT '\u09AA\u09CD\u09B2\u099F \u09E7\u09EA, \u09AC\u09BF\u09B8\u09BF\u0995 \u09B6\u09BF\u09B2\u09CD\u09AA \u09A8\u0997\u09B0\u09C0, \u09AC\u0997\u09C1\u09A1\u09BC\u09BE-\u09EB\u09EE\u09E6\u09E6, \u09AC\u09BE\u0982\u09B2\u09BE\u09A6\u09C7\u09B6',
      phone VARCHAR(60) NOT NULL DEFAULT '+880 1711-000000',
      email VARCHAR(191) NOT NULL DEFAULT 'admin@gmail.com',
      tax_id VARCHAR(100) NOT NULL DEFAULT 'BIN: 001234567-0101',
      logo_data_url LONGTEXT,
      apk_download_url VARCHAR(1000) NOT NULL DEFAULT '',
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supplier_bag_ledger (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_uuid VARCHAR(64) NOT NULL UNIQUE,
      entry_no VARCHAR(64) NOT NULL UNIQUE,
      supplier_id INT NOT NULL,
      entry_type VARCHAR(50) NOT NULL,
      direction VARCHAR(40) NOT NULL,
      jute_qty INT NOT NULL DEFAULT 0,
      plastic_qty INT NOT NULL DEFAULT 0,
      total_qty INT NOT NULL DEFAULT 0,
      reference_type VARCHAR(50),
      reference_id INT,
      reference_no VARCHAR(80),
      entry_date VARCHAR(20) NOT NULL DEFAULT '',
      notes TEXT,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (supplier_id) REFERENCES parties(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS app_meta (
      meta_key VARCHAR(100) PRIMARY KEY,
      meta_value TEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sms_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      entity_type VARCHAR(50) NOT NULL,
      entity_id INT NOT NULL DEFAULT 0,
      entity_code VARCHAR(80) NOT NULL DEFAULT '',
      party_id INT,
      party_name VARCHAR(191) NOT NULL DEFAULT '',
      phone VARCHAR(40) NOT NULL DEFAULT '',
      provider VARCHAR(40) NOT NULL DEFAULT 'NONE',
      message_body TEXT NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'SKIPPED',
      provider_response TEXT,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];
async function initMysqlSchema() {
  for (const ddl of MYSQL_DDL_STATEMENTS) {
    await db.prepare(ddl).run();
  }
  await db.prepare("INSERT IGNORE INTO company_settings (id) VALUES (1)").run();
  await ensureMysqlColumn("paddy_purchases", "pricing_status", "VARCHAR(30) NOT NULL DEFAULT 'PRICED'");
  await ensureMysqlColumn("paddy_purchases", "paddy_condition", "VARCHAR(20) NOT NULL DEFAULT 'RAW_WET'");
  await ensureMysqlColumn("paddy_purchases", "split_summary_json", "LONGTEXT");
  await ensureMysqlColumn("company_settings", "logo_data_url", "LONGTEXT");
  await ensureMysqlColumn("company_settings", "apk_download_url", "VARCHAR(1000) NOT NULL DEFAULT ''");
  await ensureMysqlColumn("inventory_lots", "weight_pending", "TINYINT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("inventory_lots", "pending_cost_total", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("inventory_lots", "dispatched_qty_kg", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("inventory_lots", "dispatched_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("inventory_lots", "extra_torn_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "purchase_id", "INT");
  await ensureMysqlColumn("paddy_drying_batches", "input_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "output_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "dispatched_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "extra_torn_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "weight_pending", "TINYINT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "exit_settlement_unit_kg", "DOUBLE NOT NULL DEFAULT 75.5");
  await ensureMysqlColumn("paddy_drying_batches", "exit_settlement_rate", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "exit_total_value", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_drying_batches", "notes", "TEXT");
  await ensureMysqlColumn("paddy_sales", "source_lot_id", "INT");
  await ensureMysqlColumn("paddy_sales", "extra_torn_bags", "INT NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_sales", "returned_qty_kg", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("paddy_sales", "returned_amount", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("sales_invoices", "returned_qty_kg", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("sales_invoices", "returned_amount", "DOUBLE NOT NULL DEFAULT 0");
  await ensureMysqlColumn("inventory_lots", "chatal_batch_id", "INT");
  await ensureMysqlColumn("production_batches", "chatal_batch_id", "INT");
  await ensureMysqlColumn("paddy_sales", "chatal_batch_id", "INT");
}
async function initPostgresSchema() {
  const [tableRows, colRows, indexRows] = await Promise.all([
    db.prepare(`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`).all(),
    db.prepare(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`).all(),
    db.prepare(`SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()`).all()
  ]);
  const existingTables = new Set(tableRows.map((r) => r.table_name));
  const existingCols = new Set(colRows.map((r) => `${r.table_name}.${r.column_name}`));
  const existingIndexes = new Set(indexRows.map((r) => r.indexname));
  const missingDdls = MYSQL_DDL_STATEMENTS.filter((ddl) => {
    const match = ddl.match(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?([a-zA-Z0-9_]+)`?/i);
    return !match || !existingTables.has(match[1]);
  });
  const createdTables = missingDdls.length > 0;
  const newlyCreatedTables = /* @__PURE__ */ new Set();
  if (createdTables) {
    for (const ddl of missingDdls) {
      const match = ddl.match(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?([a-zA-Z0-9_]+)`?/i);
      if (match) newlyCreatedTables.add(match[1]);
      await db.prepare(convertMysqlDdlToPostgres(ddl)).run();
    }
    await db.prepare("INSERT INTO company_settings (id) VALUES (1) ON CONFLICT DO NOTHING").run();
  }
  const requiredColumns = [
    ["paddy_purchases", "pricing_status", "VARCHAR(30) NOT NULL DEFAULT 'PRICED'"],
    ["paddy_purchases", "paddy_condition", "VARCHAR(20) NOT NULL DEFAULT 'RAW_WET'"],
    ["paddy_purchases", "split_summary_json", "TEXT"],
    ["company_settings", "logo_data_url", "TEXT"],
    ["company_settings", "apk_download_url", "VARCHAR(1000) NOT NULL DEFAULT ''"],
    ["inventory_lots", "weight_pending", "SMALLINT NOT NULL DEFAULT 0"],
    ["inventory_lots", "pending_cost_total", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["inventory_lots", "dispatched_qty_kg", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["inventory_lots", "dispatched_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["inventory_lots", "extra_torn_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "purchase_id", "INTEGER"],
    ["paddy_drying_batches", "input_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "output_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "dispatched_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "extra_torn_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "weight_pending", "SMALLINT NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "exit_settlement_unit_kg", "DOUBLE PRECISION NOT NULL DEFAULT 75.5"],
    ["paddy_drying_batches", "exit_settlement_rate", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "exit_total_value", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["paddy_drying_batches", "notes", "TEXT"],
    ["paddy_sales", "source_lot_id", "INTEGER"],
    ["paddy_sales", "extra_torn_bags", "INTEGER NOT NULL DEFAULT 0"],
    ["paddy_sales", "returned_qty_kg", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["paddy_sales", "returned_amount", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["sales_invoices", "returned_qty_kg", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["sales_invoices", "returned_amount", "DOUBLE PRECISION NOT NULL DEFAULT 0"],
    ["inventory_lots", "chatal_batch_id", "INTEGER"],
    ["production_batches", "chatal_batch_id", "INTEGER"],
    ["paddy_sales", "chatal_batch_id", "INTEGER"]
  ];
  const missingCols = requiredColumns.filter(([tableName, colName]) => !existingCols.has(`${tableName}.${colName}`));
  const alterStmts = missingCols.map(
    ([tableName, colName, defSql]) => `ALTER TABLE "${tableName}" ADD COLUMN IF NOT EXISTS "${colName}" ${defSql};`
  );
  if (alterStmts.length > 0) {
    await db.exec(alterStmts.join("\n"));
    for (const [tableName, colName] of missingCols) {
      existingCols.add(`${tableName}.${colName}`);
    }
  }
  const desiredIndexes = [
    // inventory_lots
    ["idx_inventory_lots_item_wh", "inventory_lots", ["item_id", "warehouse_id"]],
    ["idx_inventory_lots_warehouse", "inventory_lots", ["warehouse_id"]],
    ["idx_inventory_lots_source", "inventory_lots", ["source_type", "source_id"]],
    ["idx_inventory_lots_origin_batch", "inventory_lots", ["origin_batch_id"]],
    ["idx_inventory_lots_chatal_batch", "inventory_lots", ["chatal_batch_id"]],
    ["idx_inventory_lots_received_at", "inventory_lots", ["received_at"]],
    // stock_ledger
    ["idx_stock_ledger_lot", "stock_ledger", ["lot_id"]],
    ["idx_stock_ledger_item_wh", "stock_ledger", ["item_id", "warehouse_id"]],
    ["idx_stock_ledger_ref", "stock_ledger", ["reference_type", "reference_id"]],
    ["idx_stock_ledger_created_at", "stock_ledger", ["created_at"]],
    // paddy_purchases & related
    ["idx_paddy_purchases_supplier", "paddy_purchases", ["supplier_id"]],
    ["idx_paddy_purchases_warehouse", "paddy_purchases", ["warehouse_id"]],
    ["idx_paddy_purchases_item", "paddy_purchases", ["item_id"]],
    ["idx_paddy_purchases_status", "paddy_purchases", ["payment_status"]],
    ["idx_paddy_purchases_pricing_status", "paddy_purchases", ["pricing_status"]],
    ["idx_paddy_purchases_created_at", "paddy_purchases", ["created_at"]],
    ["idx_paddy_purchase_returns_purchase", "paddy_purchase_returns", ["purchase_id"]],
    ["idx_paddy_purchase_returns_supplier", "paddy_purchase_returns", ["supplier_id"]],
    ["idx_paddy_purchase_docs_purchase", "paddy_purchase_documents", ["purchase_id"]],
    // stock_transfers
    ["idx_stock_transfers_from_wh", "stock_transfers", ["from_warehouse_id"]],
    ["idx_stock_transfers_to_wh", "stock_transfers", ["to_warehouse_id"]],
    ["idx_stock_transfers_item", "stock_transfers", ["item_id"]],
    ["idx_stock_transfers_created_at", "stock_transfers", ["created_at"]],
    // paddy_sales & returns
    ["idx_paddy_sales_customer", "paddy_sales", ["customer_id"]],
    ["idx_paddy_sales_warehouse", "paddy_sales", ["warehouse_id"]],
    ["idx_paddy_sales_item", "paddy_sales", ["item_id"]],
    ["idx_paddy_sales_source_lot", "paddy_sales", ["source_lot_id"]],
    ["idx_paddy_sales_chatal_batch", "paddy_sales", ["chatal_batch_id"]],
    ["idx_paddy_sales_status", "paddy_sales", ["payment_status"]],
    ["idx_paddy_sales_created_at", "paddy_sales", ["created_at"]],
    ["idx_paddy_sale_returns_sale", "paddy_sale_returns", ["sale_id"]],
    ["idx_paddy_sale_returns_customer", "paddy_sale_returns", ["customer_id"]],
    // paddy_drying_batches
    ["idx_paddy_drying_purchase", "paddy_drying_batches", ["purchase_id"]],
    ["idx_paddy_drying_src_wh", "paddy_drying_batches", ["source_warehouse_id"]],
    ["idx_paddy_drying_dst_wh", "paddy_drying_batches", ["dest_warehouse_id"]],
    ["idx_paddy_drying_item", "paddy_drying_batches", ["item_id"]],
    ["idx_paddy_drying_status", "paddy_drying_batches", ["status"]],
    ["idx_paddy_drying_created_at", "paddy_drying_batches", ["created_at"]],
    // production_batches & child tables
    ["idx_prod_batches_src_wh", "production_batches", ["source_warehouse_id"]],
    ["idx_prod_batches_item", "production_batches", ["paddy_item_id"]],
    ["idx_prod_batches_chatal", "production_batches", ["chatal_batch_id"]],
    ["idx_prod_batches_status", "production_batches", ["status"]],
    ["idx_prod_batches_started_at", "production_batches", ["started_at"]],
    ["idx_prod_outputs_batch", "production_outputs", ["batch_id"]],
    ["idx_prod_outputs_item_wh", "production_outputs", ["item_id", "warehouse_id"]],
    ["idx_prod_outputs_lot", "production_outputs", ["lot_id"]],
    ["idx_prod_inputs_batch", "production_batch_inputs", ["batch_id"]],
    ["idx_prod_expenses_batch", "production_batch_expenses", ["batch_id"]],
    ["idx_prod_expenses_status", "production_batch_expenses", ["payment_status"]],
    ["idx_prod_exp_pay_expense", "production_expense_payments", ["expense_id"]],
    ["idx_prod_exp_pay_batch", "production_expense_payments", ["batch_id"]],
    // chatal_batches & child tables
    ["idx_chatal_batches_wh", "chatal_batches", ["chatal_warehouse_id"]],
    ["idx_chatal_batches_item", "chatal_batches", ["paddy_item_id"]],
    ["idx_chatal_batches_status", "chatal_batches", ["status"]],
    ["idx_chatal_batches_created_at", "chatal_batches", ["created_at"]],
    ["idx_chatal_inputs_batch", "chatal_batch_inputs", ["chatal_batch_id"]],
    ["idx_chatal_inputs_purchase", "chatal_batch_inputs", ["purchase_id"]],
    ["idx_chatal_inputs_lot", "chatal_batch_inputs", ["lot_id"]],
    ["idx_chatal_expenses_batch", "chatal_batch_expenses", ["chatal_batch_id"]],
    ["idx_chatal_expenses_status", "chatal_batch_expenses", ["payment_status"]],
    ["idx_chatal_exp_pay_expense", "chatal_expense_payments", ["expense_id"]],
    ["idx_chatal_exp_pay_batch", "chatal_expense_payments", ["chatal_batch_id"]],
    ["idx_chatal_dispatches_batch", "chatal_batch_dispatches", ["chatal_batch_id"]],
    ["idx_chatal_dispatches_dest_lot", "chatal_batch_dispatches", ["dest_lot_id"]],
    // sales_invoices & child tables
    ["idx_sales_invoices_customer", "sales_invoices", ["customer_id"]],
    ["idx_sales_invoices_status", "sales_invoices", ["payment_status"]],
    ["idx_sales_invoices_created_at", "sales_invoices", ["created_at"]],
    ["idx_sales_inv_items_invoice", "sales_invoice_items", ["invoice_id"]],
    ["idx_sales_inv_items_item_wh", "sales_invoice_items", ["item_id", "warehouse_id"]],
    ["idx_sales_lot_alloc_invoice", "sales_invoice_lot_allocations", ["invoice_id"]],
    ["idx_sales_lot_alloc_lot", "sales_invoice_lot_allocations", ["lot_id"]],
    ["idx_sales_lot_alloc_batch", "sales_invoice_lot_allocations", ["batch_id"]],
    ["idx_sales_returns_invoice", "sales_returns", ["invoice_id"]],
    ["idx_sales_returns_customer", "sales_returns", ["customer_id"]],
    // accounting, payments & ledgers
    ["idx_journal_entries_date", "journal_entries", ["entry_date"]],
    ["idx_journal_entries_ref", "journal_entries", ["reference_type", "reference_id"]],
    ["idx_journal_entries_created_at", "journal_entries", ["created_at"]],
    ["idx_journal_lines_entry", "journal_lines", ["journal_entry_id"]],
    ["idx_journal_lines_account", "journal_lines", ["account_id"]],
    ["idx_journal_lines_party", "journal_lines", ["party_id"]],
    ["idx_payments_party", "payments", ["party_id"]],
    ["idx_payments_account", "payments", ["account_id"]],
    ["idx_payments_direction", "payments", ["direction"]],
    ["idx_payments_created_at", "payments", ["created_at"]],
    ["idx_supplier_bag_ledger_supplier", "supplier_bag_ledger", ["supplier_id"]],
    ["idx_supplier_bag_ledger_date", "supplier_bag_ledger", ["entry_date"]],
    ["idx_supplier_bag_ledger_ref", "supplier_bag_ledger", ["reference_type", "reference_id"]],
    // misc operational tables
    ["idx_weighbridge_linked", "weighbridge_logs", ["linked_type", "linked_id"]],
    ["idx_weighbridge_captured_at", "weighbridge_logs", ["captured_at"]],
    ["idx_qr_tags_entity", "qr_tags", ["entity_type", "entity_id"]],
    ["idx_audit_logs_entity", "audit_logs", ["entity_type", "entity_id"]],
    ["idx_audit_logs_created_at", "audit_logs", ["created_at"]],
    ["idx_sync_logs_status", "sync_logs", ["status"]],
    ["idx_sync_logs_synced_at", "sync_logs", ["synced_at"]],
    ["idx_items_category", "items", ["category"]],
    ["idx_items_unit", "items", ["unit"]],
    ["idx_parties_type", "parties", ["party_type"]]
  ];
  const missingIdxStmts = desiredIndexes.filter(([idxName, tableName, cols]) => {
    if (existingIndexes.has(idxName)) return false;
    const tablePresent = existingTables.has(tableName) || newlyCreatedTables.has(tableName);
    if (!tablePresent) return false;
    if (!newlyCreatedTables.has(tableName) && cols.some((c) => !existingCols.has(`${tableName}.${c}`))) {
      return false;
    }
    return true;
  }).map(
    ([idxName, tableName, cols]) => `CREATE INDEX IF NOT EXISTS "${idxName}" ON "${tableName}" (${cols.map((c) => `"${c}"`).join(", ")});`
  );
  if (missingIdxStmts.length > 0) {
    await db.exec(missingIdxStmts.join("\n"));
  }
  if (!createdTables) {
    await db.prepare("INSERT INTO company_settings (id) VALUES (1) ON CONFLICT DO NOTHING").run();
  }
  return createdTables;
}
async function initSqliteSchema() {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      perm_key TEXT NOT NULL UNIQUE,
      module TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id INTEGER NOT NULL,
      permission_id INTEGER NOT NULL,
      PRIMARY KEY (role_id, permission_id),
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (role_id) REFERENCES roles(id)
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      warehouse_type TEXT NOT NULL,
      location TEXT,
      capacity_kg REAL NOT NULL DEFAULT 0,
      manager_employee_id INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (manager_employee_id) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_code TEXT NOT NULL UNIQUE,
      party_type TEXT NOT NULL,
      name TEXT NOT NULL,
      contact_person TEXT,
      phone TEXT,
      email TEXT,
      tax_id TEXT,
      address TEXT,
      credit_limit REAL NOT NULL DEFAULT 0,
      opening_balance REAL NOT NULL DEFAULT 0,
      current_balance REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS product_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      symbol TEXT NOT NULL,
      base_weight_kg REAL NOT NULL DEFAULT 1,
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS product_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      group_type TEXT NOT NULL DEFAULT 'FINISHED_GOOD',
      default_costing_method TEXT NOT NULL DEFAULT 'FIFO',
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      process_grade TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'KG',
      bag_weight_kg REAL NOT NULL DEFAULT 50,
      costing_method TEXT NOT NULL DEFAULT 'FIFO',
      default_rate REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory_lots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_code TEXT NOT NULL UNIQUE,
      qr_code_uid TEXT NOT NULL UNIQUE,
      item_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      source_id INTEGER,
      initial_qty_kg REAL NOT NULL,
      remaining_qty_kg REAL NOT NULL CHECK (remaining_qty_kg >= 0),
      initial_bags INTEGER NOT NULL DEFAULT 0,
      remaining_bags INTEGER NOT NULL DEFAULT 0,
      unit_cost_per_kg REAL NOT NULL,
      moisture_pct REAL,
      received_at TEXT NOT NULL DEFAULT (datetime('now')),
      version INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    );

    CREATE TABLE IF NOT EXISTS stock_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      movement_type TEXT NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id INTEGER NOT NULL,
      qty_change_kg REAL NOT NULL,
      unit_cost_per_kg REAL NOT NULL,
      total_cost REAL NOT NULL,
      balance_after_kg REAL NOT NULL,
      employee_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (lot_id) REFERENCES inventory_lots(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (employee_id) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS paddy_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      purchase_no TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      vehicle_no TEXT,
      challan_no TEXT,
      bag_count INTEGER NOT NULL DEFAULT 0,
      jute_bag_count INTEGER NOT NULL DEFAULT 0,
      plastic_bag_count INTEGER NOT NULL DEFAULT 0,
      moisture_pct REAL NOT NULL DEFAULT 14,
      supplier_claimed_weight_kg REAL NOT NULL,
      scale_weight_kg REAL NOT NULL,
      received_weight_kg REAL NOT NULL,
      payment_weight_kg REAL NOT NULL,
      weight_loss_kg REAL NOT NULL DEFAULT 0,
      settlement_unit_kg REAL NOT NULL DEFAULT 75.5,
      settlement_rate REAL NOT NULL DEFAULT 0,
      weight_discrepancy_kg REAL NOT NULL,
      discrepancy_flagged INTEGER NOT NULL DEFAULT 0,
      discrepancy_notes TEXT,
      rate_per_kg REAL NOT NULL,
      total_payable REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'UNPAID',
      paddy_condition TEXT NOT NULL DEFAULT 'RAW_WET',
      qr_code_uid TEXT NOT NULL UNIQUE,
      weighbridge_mode TEXT NOT NULL DEFAULT 'MANUAL',
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (supplier_id) REFERENCES parties(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      transfer_no TEXT NOT NULL UNIQUE,
      from_warehouse_id INTEGER NOT NULL,
      to_warehouse_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      qty_kg REAL NOT NULL,
      bag_count INTEGER NOT NULL DEFAULT 0,
      unit_divisor REAL NOT NULL DEFAULT 75.5,
      net_units REAL NOT NULL DEFAULT 0,
      bag_unit_rate REAL NOT NULL DEFAULT 0,
      costing_method TEXT NOT NULL DEFAULT 'FIFO',
      total_cost REAL NOT NULL,
      vehicle_or_driver TEXT,
      notes TEXT,
      qr_code_uid TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS paddy_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      sale_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      qty_kg REAL NOT NULL,
      rate_per_kg REAL NOT NULL,
      total_amount REAL NOT NULL,
      costing_method TEXT NOT NULL DEFAULT 'FIFO',
      cogs_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'UNPAID',
      vehicle_no TEXT,
      qr_code_uid TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES parties(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS paddy_drying_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      drying_no TEXT NOT NULL UNIQUE,
      purchase_id INTEGER,
      source_warehouse_id INTEGER NOT NULL,
      dest_warehouse_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      drying_method TEXT NOT NULL,
      input_qty_kg REAL NOT NULL,
      initial_moisture_pct REAL NOT NULL,
      final_moisture_pct REAL NOT NULL,
      output_qty_kg REAL NOT NULL,
      moisture_loss_kg REAL NOT NULL,
      fuel_power_cost REAL NOT NULL DEFAULT 0,
      labor_cost REAL NOT NULL DEFAULT 0,
      input_paddy_cost REAL NOT NULL,
      output_unit_cost_per_kg REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      qr_code_uid TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (dest_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS production_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      batch_no TEXT NOT NULL UNIQUE,
      process_type TEXT NOT NULL,
      source_warehouse_id INTEGER NOT NULL,
      paddy_item_id INTEGER NOT NULL,
      input_paddy_qty_kg REAL NOT NULL,
      input_bag_count INTEGER NOT NULL DEFAULT 0,
      dryer_no TEXT NOT NULL DEFAULT '',
      dryer_count REAL NOT NULL DEFAULT 1,
      unit_divisor REAL NOT NULL DEFAULT 75.5,
      paddy_net_units REAL NOT NULL DEFAULT 0,
      paddy_bag_unit_rate REAL NOT NULL DEFAULT 0,
      paddy_formula_cost REAL NOT NULL DEFAULT 0,
      costing_method TEXT NOT NULL DEFAULT 'FIFO',
      soaking_hours REAL NOT NULL DEFAULT 0,
      steaming_temp_c REAL NOT NULL DEFAULT 0,
      head_rice_qty_kg REAL NOT NULL DEFAULT 0,
      broken_rice_qty_kg REAL NOT NULL DEFAULT 0,
      bran_qty_kg REAL NOT NULL DEFAULT 0,
      husk_qty_kg REAL NOT NULL DEFAULT 0,
      wastage_qty_kg REAL NOT NULL DEFAULT 0,
      head_rice_yield_pct REAL NOT NULL DEFAULT 0,
      total_recovery_pct REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      qr_code_uid TEXT NOT NULL UNIQUE,
      notes TEXT,
      created_by INTEGER NOT NULL,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS production_outputs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      output_type TEXT NOT NULL,
      pack_size_kg REAL NOT NULL DEFAULT 0,
      bag_count INTEGER NOT NULL DEFAULT 0,
      qty_kg REAL NOT NULL,
      allocated_unit_cost_per_kg REAL NOT NULL,
      total_value REAL NOT NULL,
      lot_id INTEGER,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (lot_id) REFERENCES inventory_lots(id)
    );

    CREATE TABLE IF NOT EXISTS production_cost_sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL UNIQUE,
      raw_paddy_cost REAL NOT NULL,
      labor_cost REAL NOT NULL DEFAULT 0,
      electricity_cost REAL NOT NULL DEFAULT 0,
      fuel_boiler_cost REAL NOT NULL DEFAULT 0,
      machinery_overhead_cost REAL NOT NULL DEFAULT 0,
      packaging_cost REAL NOT NULL DEFAULT 0,
      gross_batch_cost REAL NOT NULL,
      byproduct_credit_value REAL NOT NULL DEFAULT 0,
      net_head_rice_cost REAL NOT NULL,
      cost_per_kg_head_rice REAL NOT NULL,
      cost_per_bag_head_rice REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS production_batch_inputs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      source_warehouse_id INTEGER NOT NULL,
      paddy_item_id INTEGER NOT NULL,
      bag_count INTEGER NOT NULL DEFAULT 0,
      qty_kg REAL NOT NULL,
      unit_divisor REAL NOT NULL DEFAULT 75.5,
      net_units REAL NOT NULL DEFAULT 0,
      bag_unit_rate REAL NOT NULL DEFAULT 0,
      paddy_cost REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (paddy_item_id) REFERENCES items(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS production_batch_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      expense_category TEXT NOT NULL DEFAULT 'GENERAL',
      vendor_name TEXT DEFAULT '',
      labor_cost REAL NOT NULL DEFAULT 0,
      electricity_cost REAL NOT NULL DEFAULT 0,
      fuel_boiler_cost REAL NOT NULL DEFAULT 0,
      machinery_overhead_cost REAL NOT NULL DEFAULT 0,
      packaging_cost REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'PAID',
      paid_amount REAL NOT NULL DEFAULT 0,
      account_id INTEGER,
      paid_at TEXT,
      notes TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      balance REAL NOT NULL DEFAULT 0,
      is_system INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS production_expense_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL,
      batch_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      reference_no TEXT,
      notes TEXT,
      paid_by INTEGER,
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (expense_id) REFERENCES production_batch_expenses(id) ON DELETE CASCADE,
      FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (paid_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS sales_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      invoice_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      subtotal_amount REAL NOT NULL,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      total_cogs REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'UNPAID',
      vehicle_no TEXT,
      qr_code_uid TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES parties(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS sales_invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      qty_kg REAL NOT NULL,
      rate_per_kg REAL NOT NULL,
      line_total REAL NOT NULL,
      costing_method TEXT NOT NULL DEFAULT 'FIFO',
      line_cogs REAL NOT NULL,
      FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    );

    CREATE TABLE IF NOT EXISTS sales_invoice_lot_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL,
      invoice_item_id INTEGER,
      lot_id INTEGER NOT NULL,
      batch_id INTEGER,
      item_id INTEGER NOT NULL,
      qty_kg REAL NOT NULL,
      bag_count INTEGER NOT NULL DEFAULT 0,
      cost_per_kg REAL NOT NULL,
      cost_amount REAL NOT NULL,
      sale_rate_per_kg REAL NOT NULL,
      sale_amount REAL NOT NULL,
      profit_amount REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
      FOREIGN KEY (lot_id) REFERENCES inventory_lots(id),
      FOREIGN KEY (batch_id) REFERENCES production_batches(id),
      FOREIGN KEY (item_id) REFERENCES items(id)
    );

    CREATE TABLE IF NOT EXISTS weighbridge_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      ticket_no TEXT NOT NULL UNIQUE,
      vehicle_no TEXT NOT NULL,
      driver_name TEXT,
      gross_weight_kg REAL NOT NULL,
      tare_weight_kg REAL NOT NULL,
      net_weight_kg REAL NOT NULL,
      device_mode TEXT NOT NULL,
      raw_device_string TEXT,
      linked_type TEXT,
      linked_id INTEGER,
      operator_id INTEGER NOT NULL,
      captured_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (operator_id) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS qr_tags (
      qr_code_uid TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      entity_code TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      voucher_no TEXT NOT NULL UNIQUE,
      entry_date TEXT NOT NULL,
      description TEXT NOT NULL,
      reference_type TEXT,
      reference_id INTEGER,
      is_posted INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journal_entry_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      party_id INTEGER,
      FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (party_id) REFERENCES parties(id)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      payment_no TEXT NOT NULL UNIQUE,
      direction TEXT NOT NULL,
      voucher_type TEXT NOT NULL DEFAULT 'DUE_SETTLEMENT',
      party_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL,
      reference_no TEXT,
      settled_ref_no TEXT,
      notes TEXT,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (party_id) REFERENCES parties(id),
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      device_id TEXT NOT NULL,
      client_type TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      status TEXT NOT NULL,
      conflict_reason TEXT,
      response_json TEXT,
      employee_id INTEGER NOT NULL,
      synced_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER,
      employee_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      ip_address TEXT,
      device_type TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_name TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name_en TEXT NOT NULL DEFAULT 'Maya Special Rice',
      company_name_bn TEXT NOT NULL DEFAULT '\u09AE\u09BE\u09DF\u09BE \u09B8\u09CD\u09AA\u09C7\u09B6\u09BE\u09B2 \u09B0\u09BE\u0987\u09B8',
      short_code TEXT NOT NULL DEFAULT 'MS',
      tagline_en TEXT NOT NULL DEFAULT 'Automated Parboiled & Raw Rice Mill \xB7 Weighbridge, Milling & Wholesale Trade',
      tagline_bn TEXT NOT NULL DEFAULT '\u0985\u099F\u09CB\u09AE\u09C7\u099F\u09BF\u0995 \u09B8\u09BF\u09A6\u09CD\u09A7 \u0993 \u0986\u09A4\u09AA \u09B0\u09BE\u0987\u09B8 \u09AE\u09BF\u09B2 \xB7 \u09A1\u09BF\u099C\u09BF\u099F\u09BE\u09B2 \u0993\u09AF\u09BC\u09C7\u09AC\u09CD\u09B0\u09BF\u099C, \u09AA\u09CD\u09B0\u09B8\u09C7\u09B8\u09BF\u0982 \u0993 \u099A\u09BE\u09B2 \u09AC\u09BF\u09AA\u09A3\u09A8',
      address_en TEXT NOT NULL DEFAULT 'Plot 14, BSCIC Industrial Estate, Bogura-5800, Bangladesh',
      address_bn TEXT NOT NULL DEFAULT '\u09AA\u09CD\u09B2\u099F \u09E7\u09EA, \u09AC\u09BF\u09B8\u09BF\u0995 \u09B6\u09BF\u09B2\u09CD\u09AA \u09A8\u0997\u09B0\u09C0, \u09AC\u0997\u09C1\u09A1\u09BC\u09BE-\u09EB\u09EE\u09E6\u09E6, \u09AC\u09BE\u0982\u09B2\u09BE\u09A6\u09C7\u09B6',
      phone TEXT NOT NULL DEFAULT '+880 1711-000000',
      email TEXT NOT NULL DEFAULT 'admin@gmail.com',
      tax_id TEXT NOT NULL DEFAULT 'BIN: 001234567-0101',
      logo_data_url TEXT,
      apk_download_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS supplier_bag_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      entry_no TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL,
      entry_type TEXT NOT NULL,
      direction TEXT NOT NULL,
      jute_qty INTEGER NOT NULL DEFAULT 0,
      plastic_qty INTEGER NOT NULL DEFAULT 0,
      total_qty INTEGER NOT NULL DEFAULT 0,
      reference_type TEXT,
      reference_id INTEGER,
      reference_no TEXT,
      entry_date TEXT NOT NULL DEFAULT (date('now')),
      notes TEXT,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (supplier_id) REFERENCES parties(id),
      FOREIGN KEY (created_by) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      meta_key TEXT PRIMARY KEY,
      meta_value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sms_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL DEFAULT 0,
      entity_code TEXT NOT NULL DEFAULT '',
      party_id INTEGER,
      party_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT 'NONE',
      message_body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SKIPPED',
      provider_response TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    INSERT OR IGNORE INTO company_settings (id) VALUES (1);
  `);
  const payCols = await db.prepare("PRAGMA table_info(payments)").all();
  const payColNames = new Set(payCols.map((c) => c.name));
  if (!payColNames.has("voucher_type")) {
    await db.exec("ALTER TABLE payments ADD COLUMN voucher_type TEXT NOT NULL DEFAULT 'DUE_SETTLEMENT'");
  }
  if (!payColNames.has("settled_ref_no")) {
    await db.exec("ALTER TABLE payments ADD COLUMN settled_ref_no TEXT");
  }
  const purCols = await db.prepare("PRAGMA table_info(paddy_purchases)").all();
  const purColNames = new Set(purCols.map((c) => c.name));
  if (!purColNames.has("weight_loss_kg")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN weight_loss_kg REAL NOT NULL DEFAULT 0");
  }
  if (!purColNames.has("settlement_unit_kg")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN settlement_unit_kg REAL NOT NULL DEFAULT 75.5");
  }
  if (!purColNames.has("settlement_rate")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN settlement_rate REAL NOT NULL DEFAULT 0");
  }
  if (!purColNames.has("jute_bag_count")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN jute_bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!purColNames.has("plastic_bag_count")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN plastic_bag_count INTEGER NOT NULL DEFAULT 0");
    await db.exec("UPDATE paddy_purchases SET jute_bag_count = bag_count WHERE jute_bag_count = 0 AND plastic_bag_count = 0 AND bag_count > 0");
  }
  const bagLedgerCount = (await db.prepare("SELECT COUNT(*) as c FROM supplier_bag_ledger").get()).c;
  const existingPurchaseCount = (await db.prepare("SELECT COUNT(*) as c FROM paddy_purchases").get()).c;
  if (bagLedgerCount === 0 && existingPurchaseCount > 0) {
    const purchasesForBags = await db.prepare("SELECT id, purchase_no, supplier_id, bag_count, jute_bag_count, plastic_bag_count, created_by, created_at FROM paddy_purchases WHERE bag_count > 0").all();
    const insBag = db.prepare(
      `INSERT INTO supplier_bag_ledger (
        client_uuid, entry_no, supplier_id, entry_type, direction,
        jute_qty, plastic_qty, total_qty, reference_type, reference_id, reference_no, entry_date, notes, created_by, created_at
      ) VALUES (?, ?, ?, 'PADDY_DEPOSIT', 'IN_FROM_SUPPLIER', ?, ?, ?, 'PADDY_PURCHASE', ?, ?, ?, ?, ?, ?)`
    );
    for (let idx = 0; idx < purchasesForBags.length; idx++) {
      const p = purchasesForBags[idx];
      const jute = p.jute_bag_count > 0 || p.plastic_bag_count > 0 ? p.jute_bag_count : p.bag_count;
      const plastic = p.plastic_bag_count || 0;
      const total = jute + plastic;
      await insBag.run(
        crypto2.randomUUID(),
        `BAG-2026-${String(idx + 1).padStart(4, "0")}`,
        p.supplier_id,
        jute,
        plastic,
        total,
        p.id,
        p.purchase_no,
        String(p.created_at || "").slice(0, 10) || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
        `Paddy purchase bag deposit (${p.purchase_no})`,
        p.created_by,
        p.created_at
      );
    }
  }
  const lotCols = await db.prepare("PRAGMA table_info(inventory_lots)").all();
  const lotColNames = new Set(lotCols.map((c) => c.name));
  if (!lotColNames.has("initial_bags")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN initial_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!lotColNames.has("remaining_bags")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN remaining_bags INTEGER NOT NULL DEFAULT 0");
    await db.exec(`
      UPDATE inventory_lots
      SET initial_bags = CASE
        WHEN source_type = 'PADDY_PURCHASE' AND COALESCE((SELECT bag_count FROM paddy_purchases WHERE id = inventory_lots.source_id), 0) > 0
          THEN (SELECT bag_count FROM paddy_purchases WHERE id = inventory_lots.source_id)
        ELSE CAST(ROUND(initial_qty_kg / COALESCE(NULLIF((SELECT bag_weight_kg FROM items WHERE id = inventory_lots.item_id), 0), 50)) AS INTEGER)
      END,
      remaining_bags = CASE
        WHEN remaining_qty_kg <= 0.0001 THEN 0
        WHEN source_type = 'PADDY_PURCHASE' AND initial_qty_kg > 0 AND COALESCE((SELECT bag_count FROM paddy_purchases WHERE id = inventory_lots.source_id), 0) > 0
          THEN CAST(ROUND(remaining_qty_kg * (SELECT bag_count FROM paddy_purchases WHERE id = inventory_lots.source_id) / initial_qty_kg) AS INTEGER)
        ELSE CAST(ROUND(remaining_qty_kg / COALESCE(NULLIF((SELECT bag_weight_kg FROM items WHERE id = inventory_lots.item_id), 0), 50)) AS INTEGER)
      END
    `);
  }
  if (!lotColNames.has("pack_size_kg")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN pack_size_kg REAL NOT NULL DEFAULT 0");
    await db.exec(`
      UPDATE inventory_lots
      SET pack_size_kg = COALESCE(NULLIF((SELECT bag_weight_kg FROM items WHERE id = inventory_lots.item_id), 0), 50)
      WHERE pack_size_kg = 0
    `);
  }
  const outCols = await db.prepare("PRAGMA table_info(production_outputs)").all();
  const outColNames = new Set(outCols.map((c) => c.name));
  if (!outColNames.has("pack_size_kg")) {
    await db.exec("ALTER TABLE production_outputs ADD COLUMN pack_size_kg REAL NOT NULL DEFAULT 0");
  }
  if (!outColNames.has("bag_count")) {
    await db.exec("ALTER TABLE production_outputs ADD COLUMN bag_count INTEGER NOT NULL DEFAULT 0");
  }
  const expCols = await db.prepare("PRAGMA table_info(production_batch_expenses)").all();
  const expColNames = new Set(expCols.map((c) => c.name));
  if (!expColNames.has("expense_category")) {
    await db.exec("ALTER TABLE production_batch_expenses ADD COLUMN expense_category TEXT NOT NULL DEFAULT 'GENERAL'");
  }
  if (!expColNames.has("vendor_name")) {
    await db.exec("ALTER TABLE production_batch_expenses ADD COLUMN vendor_name TEXT DEFAULT ''");
  }
  if (!expColNames.has("payment_status")) {
    await db.exec("ALTER TABLE production_batch_expenses ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'PAID'");
  }
  if (!expColNames.has("paid_amount")) {
    await db.exec("ALTER TABLE production_batch_expenses ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0");
    await db.exec("UPDATE production_batch_expenses SET paid_amount = total_amount WHERE payment_status = 'PAID' AND paid_amount = 0");
  }
  if (!expColNames.has("account_id")) {
    await db.exec("ALTER TABLE production_batch_expenses ADD COLUMN account_id INTEGER");
  }
  if (!expColNames.has("paid_at")) {
    await db.exec("ALTER TABLE production_batch_expenses ADD COLUMN paid_at TEXT");
  }
  const batchCols = await db.prepare("PRAGMA table_info(production_batches)").all();
  const batchColNames = new Set(batchCols.map((c) => c.name));
  if (!batchColNames.has("input_bag_count")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN input_bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!batchColNames.has("dryer_no")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN dryer_no TEXT NOT NULL DEFAULT ''");
  }
  if (!batchColNames.has("dryer_count")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN dryer_count REAL NOT NULL DEFAULT 1");
  }
  if (!batchColNames.has("unit_divisor")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN unit_divisor REAL NOT NULL DEFAULT 75.5");
  }
  if (!batchColNames.has("paddy_net_units")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN paddy_net_units REAL NOT NULL DEFAULT 0");
  }
  if (!batchColNames.has("paddy_bag_unit_rate")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN paddy_bag_unit_rate REAL NOT NULL DEFAULT 0");
  }
  if (!batchColNames.has("paddy_formula_cost")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN paddy_formula_cost REAL NOT NULL DEFAULT 0");
    await db.exec(`
      UPDATE production_batches
      SET input_bag_count = CAST(ROUND(input_paddy_qty_kg / COALESCE(NULLIF((SELECT bag_weight_kg FROM items WHERE id = production_batches.paddy_item_id), 0), 60)) AS INTEGER),
          dryer_no = CASE WHEN process_type = 'PARBOILED_SIDDHO' THEN 'Dryer-1' ELSE 'Dryer-2' END,
          dryer_count = 1,
          unit_divisor = 75.5
      WHERE input_bag_count = 0 AND input_paddy_qty_kg > 0;
      UPDATE production_batches
      SET paddy_net_units = ROUND(MAX(0, input_paddy_qty_kg - input_bag_count) / 75.5, 4),
          paddy_formula_cost = COALESCE((SELECT raw_paddy_cost FROM production_cost_sheets WHERE batch_id = production_batches.id), 0),
          paddy_bag_unit_rate = CASE
            WHEN MAX(0, input_paddy_qty_kg - input_bag_count) > 0
              THEN ROUND(COALESCE((SELECT raw_paddy_cost FROM production_cost_sheets WHERE batch_id = production_batches.id), 0) / ((input_paddy_qty_kg - input_bag_count) / 75.5), 2)
            ELSE 0
          END
      WHERE paddy_formula_cost = 0 AND input_paddy_qty_kg > 0;
    `);
  }
  const trCols = await db.prepare("PRAGMA table_info(stock_transfers)").all();
  const trColNames = new Set(trCols.map((c) => c.name));
  if (!trColNames.has("bag_count")) {
    await db.exec("ALTER TABLE stock_transfers ADD COLUMN bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!trColNames.has("unit_divisor")) {
    await db.exec("ALTER TABLE stock_transfers ADD COLUMN unit_divisor REAL NOT NULL DEFAULT 75.5");
  }
  if (!trColNames.has("net_units")) {
    await db.exec("ALTER TABLE stock_transfers ADD COLUMN net_units REAL NOT NULL DEFAULT 0");
  }
  if (!trColNames.has("bag_unit_rate")) {
    await db.exec("ALTER TABLE stock_transfers ADD COLUMN bag_unit_rate REAL NOT NULL DEFAULT 0");
    await db.exec(`
      UPDATE stock_transfers
      SET bag_count = CAST(ROUND(qty_kg / COALESCE(NULLIF((SELECT bag_weight_kg FROM items WHERE id = stock_transfers.item_id), 0), 60)) AS INTEGER),
          unit_divisor = 75.5
      WHERE bag_count = 0 AND qty_kg > 0;
      UPDATE stock_transfers
      SET net_units = ROUND(MAX(0, qty_kg - bag_count) / 75.5, 4),
          bag_unit_rate = CASE
            WHEN MAX(0, qty_kg - bag_count) > 0
              THEN ROUND(total_cost / ((qty_kg - bag_count) / 75.5), 2)
            ELSE 0
          END
      WHERE net_units = 0 AND qty_kg > 0;
    `);
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS paddy_purchase_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      return_no TEXT NOT NULL UNIQUE,
      purchase_id INTEGER NOT NULL REFERENCES paddy_purchases(id),
      supplier_id INTEGER NOT NULL REFERENCES parties(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      return_qty_kg REAL NOT NULL,
      return_bags INTEGER NOT NULL DEFAULT 0,
      return_jute_bags INTEGER NOT NULL DEFAULT 0,
      return_plastic_bags INTEGER NOT NULL DEFAULT 0,
      return_amount REAL NOT NULL,
      refund_mode TEXT NOT NULL DEFAULT 'ADJUST_PAYABLE',
      account_id INTEGER REFERENCES accounts(id),
      reason TEXT DEFAULT '',
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS paddy_purchase_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL REFERENCES paddy_purchases(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL DEFAULT 'SCALE_SLIP',
      title TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      data_url TEXT NOT NULL,
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const ppCols = await db.prepare("PRAGMA table_info(paddy_purchases)").all();
  const ppColNames = new Set(ppCols.map((c) => c.name));
  if (!ppColNames.has("returned_qty_kg")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN returned_qty_kg REAL NOT NULL DEFAULT 0");
  }
  if (!ppColNames.has("returned_amount")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN returned_amount REAL NOT NULL DEFAULT 0");
  }
  if (!ppColNames.has("split_summary_json")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN split_summary_json TEXT");
  }
  if (!ppColNames.has("pricing_status")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN pricing_status TEXT NOT NULL DEFAULT 'PRICED'");
  }
  if (!ppColNames.has("paddy_condition")) {
    await db.exec("ALTER TABLE paddy_purchases ADD COLUMN paddy_condition TEXT NOT NULL DEFAULT 'RAW_WET'");
  }
  const csCols = await db.prepare("PRAGMA table_info(company_settings)").all();
  const csColNames = new Set(csCols.map((c) => c.name));
  if (!csColNames.has("logo_data_url")) {
    await db.exec("ALTER TABLE company_settings ADD COLUMN logo_data_url TEXT");
  }
  if (!csColNames.has("apk_download_url")) {
    await db.exec("ALTER TABLE company_settings ADD COLUMN apk_download_url TEXT NOT NULL DEFAULT ''");
  }
  const pepCols = await db.prepare("PRAGMA table_info(production_expense_payments)").all();
  const pepColNames = new Set(pepCols.map((c) => c.name));
  if (!pepColNames.has("receipt_no")) {
    await db.exec("ALTER TABLE production_expense_payments ADD COLUMN receipt_no TEXT");
    const existingPeps = await db.prepare("SELECT id FROM production_expense_payments WHERE receipt_no IS NULL ORDER BY id ASC").all();
    const updPep = db.prepare("UPDATE production_expense_payments SET receipt_no = ? WHERE id = ?");
    for (const row of existingPeps) {
      await updPep.run(`EXPR-2026-${String(row.id).padStart(4, "0")}`, row.id);
    }
  }
  const lotCols2 = await db.prepare("PRAGMA table_info(inventory_lots)").all();
  const lotColNames2 = new Set(lotCols2.map((c) => c.name));
  if (!lotColNames2.has("origin_batch_id")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN origin_batch_id INTEGER");
    await db.exec("UPDATE inventory_lots SET origin_batch_id = source_id WHERE source_type = 'PRODUCTION_OUTPUT' AND origin_batch_id IS NULL");
  }
  const outCols2 = await db.prepare("PRAGMA table_info(production_outputs)").all();
  const outColNames2 = new Set(outCols2.map((c) => c.name));
  if (!outColNames2.has("rate_per_bag")) {
    await db.exec("ALTER TABLE production_outputs ADD COLUMN rate_per_bag REAL NOT NULL DEFAULT 0");
    await db.exec("UPDATE production_outputs SET rate_per_bag = CASE WHEN bag_count > 0 THEN ROUND(total_value / bag_count, 2) ELSE 0 END WHERE rate_per_bag = 0");
  }
  const psCols = await db.prepare("PRAGMA table_info(paddy_sales)").all();
  const psColNames = new Set(psCols.map((c) => c.name));
  if (!psColNames.has("challan_no")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN challan_no TEXT");
  }
  if (!psColNames.has("bag_count")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!psColNames.has("jute_bag_count")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN jute_bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!psColNames.has("plastic_bag_count")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN plastic_bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!psColNames.has("moisture_pct")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN moisture_pct REAL NOT NULL DEFAULT 14");
  }
  if (!psColNames.has("scale_weight_kg")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN scale_weight_kg REAL NOT NULL DEFAULT 0");
    await db.exec("UPDATE paddy_sales SET scale_weight_kg = qty_kg WHERE scale_weight_kg = 0");
  }
  if (!psColNames.has("payment_weight_kg")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN payment_weight_kg REAL NOT NULL DEFAULT 0");
    await db.exec("UPDATE paddy_sales SET payment_weight_kg = qty_kg WHERE payment_weight_kg = 0");
  }
  if (!psColNames.has("weight_loss_kg")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN weight_loss_kg REAL NOT NULL DEFAULT 0");
  }
  if (!psColNames.has("settlement_unit_kg")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN settlement_unit_kg REAL NOT NULL DEFAULT 75.5");
  }
  if (!psColNames.has("settlement_rate")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN settlement_rate REAL NOT NULL DEFAULT 0");
    await db.exec("UPDATE paddy_sales SET settlement_rate = ROUND(rate_per_kg * 75.5, 2) WHERE settlement_rate = 0");
  }
  if (!psColNames.has("notes")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN notes TEXT");
  }
  const siiCols = await db.prepare("PRAGMA table_info(sales_invoice_items)").all();
  const siiColNames = new Set(siiCols.map((c) => c.name));
  if (!siiColNames.has("bag_count")) {
    await db.exec("ALTER TABLE sales_invoice_items ADD COLUMN bag_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!siiColNames.has("pack_size_kg")) {
    await db.exec("ALTER TABLE sales_invoice_items ADD COLUMN pack_size_kg REAL NOT NULL DEFAULT 50");
  }
  if (!siiColNames.has("rate_per_bag")) {
    await db.exec("ALTER TABLE sales_invoice_items ADD COLUMN rate_per_bag REAL NOT NULL DEFAULT 0");
  }
  const lotCols3 = await db.prepare("PRAGMA table_info(inventory_lots)").all();
  const lotColNames3 = new Set(lotCols3.map((c) => c.name));
  if (!lotColNames3.has("weight_pending")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN weight_pending INTEGER NOT NULL DEFAULT 0");
  }
  if (!lotColNames3.has("pending_cost_total")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN pending_cost_total REAL NOT NULL DEFAULT 0");
  }
  if (!lotColNames3.has("dispatched_qty_kg")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN dispatched_qty_kg REAL NOT NULL DEFAULT 0");
  }
  if (!lotColNames3.has("dispatched_bags")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN dispatched_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!lotColNames3.has("extra_torn_bags")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN extra_torn_bags INTEGER NOT NULL DEFAULT 0");
  }
  const dryCols = await db.prepare("PRAGMA table_info(paddy_drying_batches)").all();
  const dryColNames = new Set(dryCols.map((c) => c.name));
  if (!dryColNames.has("purchase_id")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN purchase_id INTEGER");
  }
  if (!dryColNames.has("input_bags")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN input_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("output_bags")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN output_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("dispatched_bags")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN dispatched_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("extra_torn_bags")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN extra_torn_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("weight_pending")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN weight_pending INTEGER NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("exit_settlement_unit_kg")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN exit_settlement_unit_kg REAL NOT NULL DEFAULT 75.5");
  }
  if (!dryColNames.has("exit_settlement_rate")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN exit_settlement_rate REAL NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("exit_total_value")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN exit_total_value REAL NOT NULL DEFAULT 0");
  }
  if (!dryColNames.has("notes")) {
    await db.exec("ALTER TABLE paddy_drying_batches ADD COLUMN notes TEXT");
  }
  const psCols2 = await db.prepare("PRAGMA table_info(paddy_sales)").all();
  const psColNames2 = new Set(psCols2.map((c) => c.name));
  if (!psColNames2.has("source_lot_id")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN source_lot_id INTEGER");
  }
  if (!psColNames2.has("extra_torn_bags")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN extra_torn_bags INTEGER NOT NULL DEFAULT 0");
  }
  if (!psColNames2.has("chatal_batch_id")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN chatal_batch_id INTEGER");
  }
  if (!psColNames2.has("returned_qty_kg")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN returned_qty_kg REAL NOT NULL DEFAULT 0");
  }
  if (!psColNames2.has("returned_amount")) {
    await db.exec("ALTER TABLE paddy_sales ADD COLUMN returned_amount REAL NOT NULL DEFAULT 0");
  }
  const siCols = await db.prepare("PRAGMA table_info(sales_invoices)").all();
  const siColNames = new Set(siCols.map((c) => c.name));
  if (!siColNames.has("returned_qty_kg")) {
    await db.exec("ALTER TABLE sales_invoices ADD COLUMN returned_qty_kg REAL NOT NULL DEFAULT 0");
  }
  if (!siColNames.has("returned_amount")) {
    await db.exec("ALTER TABLE sales_invoices ADD COLUMN returned_amount REAL NOT NULL DEFAULT 0");
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS sales_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      return_no TEXT NOT NULL UNIQUE,
      invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id),
      customer_id INTEGER NOT NULL REFERENCES parties(id),
      return_type TEXT NOT NULL DEFAULT 'PHYSICAL_RETURN',
      total_qty_kg REAL NOT NULL DEFAULT 0,
      total_bags INTEGER NOT NULL DEFAULT 0,
      return_amount REAL NOT NULL,
      cogs_reversed REAL NOT NULL DEFAULT 0,
      refund_mode TEXT NOT NULL DEFAULT 'ADJUST_RECEIVABLE',
      account_id INTEGER REFERENCES accounts(id),
      items_json TEXT,
      reason TEXT DEFAULT '',
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS paddy_sale_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      return_no TEXT NOT NULL UNIQUE,
      sale_id INTEGER NOT NULL REFERENCES paddy_sales(id),
      customer_id INTEGER NOT NULL REFERENCES parties(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      return_type TEXT NOT NULL DEFAULT 'PHYSICAL_RETURN',
      return_qty_kg REAL NOT NULL DEFAULT 0,
      return_bags INTEGER NOT NULL DEFAULT 0,
      return_jute_bags INTEGER NOT NULL DEFAULT 0,
      return_plastic_bags INTEGER NOT NULL DEFAULT 0,
      return_amount REAL NOT NULL,
      cogs_reversed REAL NOT NULL DEFAULT 0,
      refund_mode TEXT NOT NULL DEFAULT 'ADJUST_RECEIVABLE',
      account_id INTEGER REFERENCES accounts(id),
      reason TEXT DEFAULT '',
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const lotCols4 = await db.prepare("PRAGMA table_info(inventory_lots)").all();
  const lotColNames4 = new Set(lotCols4.map((c) => c.name));
  if (!lotColNames4.has("chatal_batch_id")) {
    await db.exec("ALTER TABLE inventory_lots ADD COLUMN chatal_batch_id INTEGER");
  }
  const pbColsChatal = await db.prepare("PRAGMA table_info(production_batches)").all();
  const pbColNamesChatal = new Set(pbColsChatal.map((c) => c.name));
  if (!pbColNamesChatal.has("chatal_batch_id")) {
    await db.exec("ALTER TABLE production_batches ADD COLUMN chatal_batch_id INTEGER");
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS chatal_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_uuid TEXT NOT NULL UNIQUE,
      chatal_no TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL DEFAULT '',
      chatal_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      paddy_item_id INTEGER NOT NULL REFERENCES items(id),
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      total_intake_bags INTEGER NOT NULL DEFAULT 0,
      total_intake_kg REAL NOT NULL DEFAULT 0,
      total_paddy_cost REAL NOT NULL DEFAULT 0,
      drying_cost REAL NOT NULL DEFAULT 0,
      khamal_cost REAL NOT NULL DEFAULT 0,
      other_cost REAL NOT NULL DEFAULT 0,
      moisture_loss_kg REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      qr_code_uid TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS chatal_batch_inputs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chatal_batch_id INTEGER NOT NULL REFERENCES chatal_batches(id) ON DELETE CASCADE,
      source_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      paddy_item_id INTEGER NOT NULL REFERENCES items(id),
      purchase_id INTEGER,
      lot_id INTEGER,
      bag_count INTEGER NOT NULL DEFAULT 0,
      qty_kg REAL NOT NULL,
      unit_divisor REAL NOT NULL DEFAULT 75.5,
      net_units REAL NOT NULL DEFAULT 0,
      bag_unit_rate REAL NOT NULL DEFAULT 0,
      paddy_cost REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chatal_batch_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chatal_batch_id INTEGER NOT NULL REFERENCES chatal_batches(id) ON DELETE CASCADE,
      expense_type TEXT NOT NULL DEFAULT 'DRYING',
      vendor_name TEXT DEFAULT '',
      total_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'PAID',
      paid_amount REAL NOT NULL DEFAULT 0,
      account_id INTEGER,
      paid_at TEXT,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chatal_expense_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_no TEXT,
      expense_id INTEGER NOT NULL REFERENCES chatal_batch_expenses(id) ON DELETE CASCADE,
      chatal_batch_id INTEGER NOT NULL REFERENCES chatal_batches(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      reference_no TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      paid_by INTEGER REFERENCES employees(id),
      paid_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chatal_batch_dispatches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chatal_batch_id INTEGER NOT NULL REFERENCES chatal_batches(id) ON DELETE CASCADE,
      round_no INTEGER NOT NULL DEFAULT 1,
      from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      dest_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      dest_lot_id INTEGER REFERENCES inventory_lots(id),
      paddy_item_id INTEGER NOT NULL REFERENCES items(id),
      bag_count INTEGER NOT NULL DEFAULT 0,
      qty_kg REAL NOT NULL DEFAULT 0,
      weight_pending INTEGER NOT NULL DEFAULT 0,
      allocated_cost REAL NOT NULL DEFAULT 0,
      sale_style_unit_kg REAL NOT NULL DEFAULT 75.5,
      sale_style_rate REAL NOT NULL DEFAULT 0,
      sale_style_est_value REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}
async function initDatabase() {
  let mongoHydrateResult = "disabled";
  let schemaJustCreated = false;
  let seeded = false;
  if (isPostgres) {
    schemaJustCreated = await initPostgresSchema();
  } else if (isMysql) {
    await initMysqlSchema();
  } else {
    if (isMongo) {
      await connectMongoose();
    }
    await initSqliteSchema();
    if (isMongo && sqliteDb) {
      mongoHydrateResult = await hydrateSqliteFromMongo(sqliteDb);
    }
  }
  const [empCountRow, accCountRow] = await Promise.all([
    db.prepare("SELECT COUNT(*) as c FROM employees").get(),
    db.prepare("SELECT COUNT(*) as c FROM accounts").get()
  ]);
  const empCount = Number(empCountRow.c);
  const accCount = Number(accCountRow.c);
  if (empCount === 0 || accCount === 0) {
    await seedInitialData();
    await seedMasterCatalogDefaults();
    seeded = true;
  } else {
    await db.prepare(
      "INSERT OR IGNORE INTO accounts (account_code, name, account_type, balance, is_system) VALUES ('2002', 'Accrued Milling & Vendor Expenses Payable', 'LIABILITY', 0, 1)"
    ).run();
  }
  await ensureGodownKeeperRoleAndUser();
  if (isPostgres && (schemaJustCreated || seeded)) {
    await syncPostgresSequences();
  }
  if (isMongo) {
    await seedMongooseAuthIfEmpty();
    if (sqliteDb) {
      if (mongoHydrateResult === "empty") {
        await syncAllTablesToMongo(sqliteDb);
      } else if (mongoHydrateResult === "hydrated") {
        await flushMongoSync(sqliteDb);
      }
    }
  }
}
async function flushDatabaseSync() {
  if (isMongo && sqliteDb) {
    await flushMongoSync(sqliteDb);
  }
}
async function getDatabaseDiagnostics() {
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  let hostHint = rawDbHost;
  let sslModeHint = "";
  if (rawDbUrl && /^postgres(ql)?:\/\//i.test(rawDbUrl)) {
    try {
      const parsed = new URL(rawDbUrl);
      hostHint = parsed.hostname;
      sslModeHint = parsed.searchParams.get("sslmode") || parsed.searchParams.get("ssl") || "";
    } catch {
    }
  }
  const isNeon = hostHint.toLowerCase().includes("neon.tech");
  const providerLabel = isPostgres ? isNeon ? "Neon PostgreSQL" : "PostgreSQL" : isMysql ? "MySQL / MariaDB" : isMongo ? "MongoDB (Mongoose)" : "SQLite (Local File)";
  const sslEnabled = isPostgres ? Boolean(resolvePostgresSsl(sslModeHint, void 0, hostHint)) : false;
  const envConfigured = Boolean(rawDbUrl || rawDbHost || getMongoUri());
  const start = Date.now();
  try {
    await db.prepare("SELECT 1 AS ok").get();
    const latencyMs = Date.now() - start;
    let tableCount = null;
    let employeeCount = null;
    if (isPostgres) {
      const [tblRow, empRow] = await Promise.all([
        db.prepare("SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema = 'public'").get(),
        db.prepare("SELECT COUNT(*)::int AS c FROM employees").get()
      ]);
      tableCount = tblRow ? Number(tblRow.c) : null;
      employeeCount = empRow ? Number(empRow.c) : null;
    } else if (isMysql) {
      const [tblRow, empRow] = await Promise.all([
        db.prepare("SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE()").get(),
        db.prepare("SELECT COUNT(*) AS c FROM employees").get()
      ]);
      tableCount = tblRow ? Number(tblRow.c) : null;
      employeeCount = empRow ? Number(empRow.c) : null;
    } else {
      const [tblRow, empRow] = await Promise.all([
        db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get(),
        db.prepare("SELECT COUNT(*) AS c FROM employees").get()
      ]);
      tableCount = tblRow ? Number(tblRow.c) : null;
      employeeCount = empRow ? Number(empRow.c) : null;
    }
    return {
      connected: true,
      db_engine: dbEngine,
      provider_label: providerLabel,
      ssl_enabled: sslEnabled,
      latency_ms: latencyMs,
      table_count: tableCount,
      employee_count: employeeCount,
      env_configured: envConfigured,
      error: null,
      checked_at: checkedAt
    };
  } catch (err) {
    return {
      connected: false,
      db_engine: dbEngine,
      provider_label: providerLabel,
      ssl_enabled: sslEnabled,
      latency_ms: null,
      table_count: null,
      employee_count: null,
      env_configured: envConfigured,
      error: err.message || "Database ping failed",
      checked_at: checkedAt
    };
  }
}
async function closeDatabaseConnections() {
  if (isPostgres && pgPool) {
    await pgPool.end();
  } else if (isMysql && mysqlPool) {
    await mysqlPool.end();
  } else if (isMongo && sqliteDb) {
    await flushMongoSync(sqliteDb);
    await closeMongo();
  }
}
async function getOrCreateServerJwtSecret() {
  const envSecret = (process.env.JWT_SECRET || "").trim();
  if (envSecret) return envSecret;
  if (isMongo) {
    const mongoJwt = await getOrCreateJwtSecretMongo();
    if (mongoJwt) return mongoJwt;
  }
  const existing = await db.prepare("SELECT meta_value FROM app_meta WHERE meta_key = 'jwt_secret'").get();
  if (existing?.meta_value) {
    return existing.meta_value;
  }
  const generated = crypto2.randomBytes(32).toString("hex");
  await db.prepare("INSERT OR IGNORE INTO app_meta (meta_key, meta_value) VALUES ('jwt_secret', ?)").run(generated);
  const stored = await db.prepare("SELECT meta_value FROM app_meta WHERE meta_key = 'jwt_secret'").get();
  return stored?.meta_value || generated;
}
async function ensureGodownKeeperRoleAndUser() {
  await db.prepare(
    "INSERT OR IGNORE INTO roles (code, name, description) VALUES ('GODOWN_KEEPER', 'Godown Keeper (\u0997\u09CB\u09A1\u09BE\u0989\u09A8 \u0995\u09BF\u09AA\u09BE\u09B0)', 'Physical paddy intake, bag ledger, godown stock & transfers only (no monetary access)')"
  ).run();
  const gkRole = await db.prepare("SELECT id FROM roles WHERE code = 'GODOWN_KEEPER'").get();
  if (!gkRole) return;
  const gkPermKeys = ["dashboard.view", "paddy.purchase.create", "stock.transfer", "weighbridge.operate", "qr.scan"];
  const getPermId = db.prepare("SELECT id FROM permissions WHERE perm_key = ?");
  const insertRp = db.prepare("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)");
  for (const key of gkPermKeys) {
    const p = await getPermId.get(key);
    if (p) await insertRp.run(gkRole.id, p.id);
  }
  const existingGkEmp = await db.prepare("SELECT id FROM employees WHERE role_id = ? LIMIT 1").get(gkRole.id);
  if (!existingGkEmp) {
    const hash = bcrypt2.hashSync("Mill@2026", 10);
    await db.prepare(
      "INSERT OR IGNORE INTO employees (employee_code, full_name, email, phone, password_hash, role_id) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("EMP-006", "\u09B0\u09A4\u09A8 \u09AE\u09A3\u09CD\u09A1\u09B2 (\u0997\u09CB\u09A1\u09BE\u0989\u09A8 \u0995\u09BF\u09AA\u09BE\u09B0)", "godown@sonagrain.com", "+880 1711-000606", hash, gkRole.id);
  }
}
async function seedMasterCatalogDefaults() {
  const unitCount = Number((await db.prepare("SELECT COUNT(*) as c FROM product_units").get()).c);
  if (unitCount === 0) {
    const insertUnit = db.prepare(
      "INSERT INTO product_units (code, name, symbol, base_weight_kg, description, is_active) VALUES (?, ?, ?, ?, ?, 1)"
    );
    await insertUnit.run("KG", "Kilogram", "kg", 1, "Standard base weight unit for weighbridge and stock valuation");
    await insertUnit.run("BAG", "Standard Mill Bag (50 kg)", "bag", 50, "Packed rice and bran sack equivalent to 50 kg");
    await insertUnit.run("PADBAG", "Paddy Gunny Sack (60 kg)", "sack", 60, "Raw paddy farm arrival jute sack");
    await insertUnit.run("QTL", "Quintal", "qtl", 100, "Wholesale grain trading unit (100 kg)");
    await insertUnit.run("MT", "Metric Ton", "MT", 1e3, "Bulk mill capacity & institutional dispatch unit (1,000 kg)");
  }
  const catCount = Number((await db.prepare("SELECT COUNT(*) as c FROM product_categories").get()).c);
  if (catCount === 0) {
    const insertCat = db.prepare(
      "INSERT INTO product_categories (code, name, group_type, default_costing_method, description, is_active) VALUES (?, ?, ?, ?, ?, 1)"
    );
    await insertCat.run("PADDY", "Raw Paddy", "RAW_MATERIAL", "FIFO", "Unmilled farm paddy varieties procured for drying or milling");
    await insertCat.run("HEAD_RICE", "Head Rice", "FINISHED_GOOD", "FIFO", "Whole parboiled (Siddho) and raw (Atap) finished rice");
    await insertCat.run("BROKEN_RICE", "Broken Rice (Khud)", "BY_PRODUCT", "WEIGHTED_AVERAGE", "Grading broken rice fractions from milling");
    await insertCat.run("RICE_BRAN", "Rice Bran (Kura)", "BY_PRODUCT", "WEIGHTED_AVERAGE", "Polishing bran sold to solvent oil extraction mills");
    await insertCat.run("HUSK", "Paddy Husk (Tush)", "BY_PRODUCT", "WEIGHTED_AVERAGE", "Hulling husk used for parboiling boilers and sale");
  }
}
async function seedInitialData() {
  const tx = db.transaction(async () => {
    const insertRole = db.prepare("INSERT OR IGNORE INTO roles (id, code, name, description) VALUES (?, ?, ?, ?)");
    await insertRole.run(1, "OWNER", "Mill Owner / Admin", "Full unrestricted access including financial overrides, backups, and RBAC");
    await insertRole.run(2, "MANAGER", "Mill Manager", "Operations across godowns, purchases, drying, milling, and sales");
    await insertRole.run(3, "WEIGHBRIDGE", "Weighbridge Operator", "Paddy purchase weigh-ins, weight discrepancy logging, and QR tagging");
    await insertRole.run(4, "PRODUCTION", "Production Supervisor", "Drying batches, Siddho/Atap production runs, and cost sheets");
    await insertRole.run(5, "ACCOUNTANT", "Chief Accountant", "Cash/bank vouchers, party payments, financial reports, and audit logs");
    await insertRole.run(6, "SALES", "Sales & Dispatch Officer", "Direct paddy sales, rice & by-product invoicing, and gate-pass QR");
    await insertRole.run(7, "GODOWN_KEEPER", "Godown Keeper (\u0997\u09CB\u09A1\u09BE\u0989\u09A8 \u0995\u09BF\u09AA\u09BE\u09B0)", "Physical paddy intake, bag ledger, godown stock & transfers only (no monetary access)");
    const perms = [
      ["dashboard.view", "Dashboard", "View executive analytics and KPIs"],
      ["paddy.purchase.create", "Procurement", "Record paddy purchases and weighbridge entries"],
      ["stock.transfer", "Inventory", "Execute inter-godown stock transfers"],
      ["paddy.sale.create", "Sales", "Execute direct paddy sales without milling"],
      ["drying.manage", "Drying", "Create and complete paddy drying cycles"],
      ["production.manage", "Production", "Manage Siddho & Atap milling batches and cost sheets"],
      ["rice.sale.create", "Sales", "Create rice and by-product sales invoices"],
      ["weighbridge.operate", "Weighbridge", "Operate digital/manual weighbridge scale"],
      ["qr.scan", "Traceability", "Scan and inspect QR lot traceability"],
      ["parties.manage", "Parties", "Manage suppliers and customers"],
      ["accounting.view", "Accounting", "View cash, bank, and trial balance ledgers"],
      ["accounting.post", "Accounting", "Post payments, receipts, and journal vouchers"],
      ["employees.manage", "Admin", "Create/update employees and role permissions"],
      ["reports.export", "Reports", "Export PDF and Excel reports"],
      ["audit.view", "Security", "View immutable audit logs"],
      ["backup.manage", "Security", "Create and restore database backups"]
    ];
    const insertPerm = db.prepare("INSERT OR IGNORE INTO permissions (id, perm_key, module, description) VALUES (?, ?, ?, ?)");
    const insertRp = db.prepare("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)");
    for (let idx = 0; idx < perms.length; idx++) {
      const p = perms[idx];
      const pid = idx + 1;
      await insertPerm.run(pid, p[0], p[1], p[2]);
      await insertRp.run(1, pid);
      if (!["employees.manage", "backup.manage"].includes(p[0])) await insertRp.run(2, pid);
      if (["dashboard.view", "paddy.purchase.create", "weighbridge.operate", "qr.scan"].includes(p[0])) await insertRp.run(3, pid);
      if (["dashboard.view", "drying.manage", "production.manage", "stock.transfer", "qr.scan"].includes(p[0])) await insertRp.run(4, pid);
      if (["dashboard.view", "accounting.view", "accounting.post", "parties.manage", "reports.export", "audit.view"].includes(p[0])) await insertRp.run(5, pid);
      if (["dashboard.view", "paddy.sale.create", "rice.sale.create", "parties.manage", "qr.scan", "reports.export"].includes(p[0])) await insertRp.run(6, pid);
      if (["dashboard.view", "paddy.purchase.create", "stock.transfer", "weighbridge.operate", "qr.scan"].includes(p[0])) await insertRp.run(7, pid);
    }
    const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase() || "admin@gmail.com";
    const adminPassword = (process.env.ADMIN_PASSWORD || "").trim() || "admin";
    const adminHash = bcrypt2.hashSync(adminPassword, 10);
    const hash = bcrypt2.hashSync("Mill@2026", 10);
    const insertEmp = db.prepare(
      "INSERT OR IGNORE INTO employees (id, employee_code, full_name, email, phone, password_hash, role_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    await insertEmp.run(1, "EMP-001", "Admin", adminEmail, "+880 1711-000000", adminHash, 1);
    await insertEmp.run(2, "EMP-002", "Suman Das", "weighbridge@sonagrain.com", "+91 98300 11002", hash, 3);
    await insertEmp.run(3, "EMP-003", "Prakash Sen", "production@sonagrain.com", "+91 98300 11003", hash, 4);
    await insertEmp.run(4, "EMP-004", "Meera Chatterjee", "accounts@sonagrain.com", "+91 98300 11004", hash, 5);
    await insertEmp.run(5, "EMP-005", "Debashis Paul", "sales@sonagrain.com", "+91 98300 11005", hash, 6);
    await insertEmp.run(6, "EMP-006", "\u09B0\u09A4\u09A8 \u09AE\u09A3\u09CD\u09A1\u09B2 (\u0997\u09CB\u09A1\u09BE\u0989\u09A8 \u0995\u09BF\u09AA\u09BE\u09B0)", "godown@sonagrain.com", "+880 1711-000606", hash, 7);
    const insertAcc = db.prepare("INSERT OR IGNORE INTO accounts (id, account_code, name, account_type, balance) VALUES (?, ?, ?, ?, ?)");
    await insertAcc.run(1, "1001", "Cash in Hand (Mill Counter)", "ASSET", 0);
    await insertAcc.run(2, "1002", "State Bank Current A/C", "ASSET", 0);
    await insertAcc.run(3, "1100", "Accounts Receivable (Customers)", "ASSET", 0);
    await insertAcc.run(4, "1200", "Paddy & Rice Inventory", "ASSET", 0);
    await insertAcc.run(5, "2001", "Accounts Payable (Suppliers)", "LIABILITY", 0);
    await insertAcc.run(6, "3001", "Owner Capital Equity", "EQUITY", 0);
    await insertAcc.run(7, "4001", "Rice & By-Product Sales Revenue", "REVENUE", 0);
    await insertAcc.run(8, "4002", "Direct Paddy Sales Revenue", "REVENUE", 0);
    await insertAcc.run(9, "5001", "Cost of Goods Sold (COGS)", "EXPENSE", 0);
    await insertAcc.run(10, "5100", "Milling Power, Fuel & Labor Expense", "EXPENSE", 0);
    await insertAcc.run(11, "5200", "Weight Discrepancy & Drying Variance", "EXPENSE", 0);
    await insertAcc.run(12, "5300", "Transport, Freight & Loading Expense", "EXPENSE", 0);
    await insertAcc.run(13, "5400", "Mill Rent, Office & Admin Expense", "EXPENSE", 0);
    await insertAcc.run(14, "2002", "Accrued Milling & Vendor Expenses Payable", "LIABILITY", 0);
  });
  await tx();
}

// server/services/erpEngine.ts
import crypto3 from "crypto";
var InsufficientStockError = class extends Error {
  constructor(message, availableKg, requestedKg) {
    super(message);
    this.name = "InsufficientStockError";
    this.availableKg = availableKg;
    this.requestedKg = requestedKg;
  }
};
async function consumeWarehouseStock(params) {
  const {
    itemId,
    warehouseId,
    qtyKg,
    bagCount,
    preferredLotId,
    preferredBatchId,
    costingMethod,
    movementType,
    referenceType,
    referenceId,
    employeeId
  } = params;
  if (qtyKg <= 0) {
    throw new Error("Quantity must be greater than zero");
  }
  let lots = await db.prepare(
    `SELECT l.*, COALESCE(NULLIF(l.pack_size_kg, 0), NULLIF(i.bag_weight_kg, 0), 50) as resolved_pack_kg
       FROM inventory_lots l
       JOIN items i ON i.id = l.item_id
       WHERE l.item_id = ? AND l.warehouse_id = ? AND l.remaining_qty_kg > 0.0001
       ORDER BY l.received_at ASC, l.id ASC`
  ).all(itemId, warehouseId);
  if (preferredLotId) {
    const specificLot = await db.prepare("SELECT id, weight_pending FROM inventory_lots WHERE id = ? AND item_id = ? AND warehouse_id = ?").get(preferredLotId, itemId, warehouseId);
    if (specificLot && Number(specificLot.weight_pending || 0) === 1) {
      const pendingRes = await consumePendingWeightLot({
        lotId: preferredLotId,
        qtyKg,
        bagCount: bagCount && bagCount > 0 ? Math.round(bagCount) : 0,
        closeLot: false,
        movementType,
        referenceType,
        referenceId,
        employeeId
      });
      return {
        totalCost: pendingRes.totalCost,
        avgUnitCost: pendingRes.avgUnitCost,
        consumedLots: [pendingRes.consumedLot]
      };
    }
    lots = lots.filter((l) => l.id === preferredLotId);
  } else if (preferredBatchId) {
    lots = lots.sort((a, b) => {
      const aOrigin = a.origin_batch_id ?? (a.source_type === "PRODUCTION_OUTPUT" ? a.source_id : null);
      const bOrigin = b.origin_batch_id ?? (b.source_type === "PRODUCTION_OUTPUT" ? b.source_id : null);
      const aMatch = Number(aOrigin) === preferredBatchId ? 0 : 1;
      const bMatch = Number(bOrigin) === preferredBatchId ? 0 : 1;
      return aMatch - bMatch;
    });
  }
  const totalAvailable = lots.reduce((sum, l) => sum + Number(l.remaining_qty_kg), 0);
  if (totalAvailable + 1e-4 < qtyKg) {
    if (!preferredLotId && totalAvailable <= 1e-4) {
      const pendingLot = await db.prepare(
        `SELECT id, remaining_bags FROM inventory_lots
           WHERE item_id = ? AND warehouse_id = ? AND COALESCE(weight_pending, 0) = 1
           ORDER BY received_at ASC, id ASC LIMIT 1`
      ).get(itemId, warehouseId);
      if (pendingLot) {
        const exitBags = bagCount && bagCount > 0 ? Math.round(bagCount) : Number(pendingLot.remaining_bags || 0);
        const pendingRes = await consumePendingWeightLot({
          lotId: pendingLot.id,
          qtyKg,
          bagCount: exitBags,
          closeLot: exitBags >= Number(pendingLot.remaining_bags || 0),
          movementType,
          referenceType,
          referenceId,
          employeeId
        });
        return {
          totalCost: pendingRes.totalCost,
          avgUnitCost: pendingRes.avgUnitCost,
          consumedLots: [pendingRes.consumedLot]
        };
      }
    }
    const itemRow = await db.prepare("SELECT name FROM items WHERE id = ?").get(itemId);
    const whRow = await db.prepare("SELECT name FROM warehouses WHERE id = ?").get(warehouseId);
    throw new InsufficientStockError(
      `Insufficient stock for ${itemRow?.name ?? "Item"} in ${whRow?.name ?? "Warehouse"}: Available ${totalAvailable.toFixed(2)} kg, Requested ${qtyKg.toFixed(2)} kg.`,
      totalAvailable,
      qtyKg
    );
  }
  const totalInventoryValue = lots.reduce(
    (sum, l) => sum + Number(l.remaining_qty_kg) * Number(l.unit_cost_per_kg),
    0
  );
  const weightedAvgRate = totalAvailable > 0 ? totalInventoryValue / totalAvailable : 0;
  let remainingToConsume = qtyKg;
  let remainingBagsToConsume = bagCount && bagCount > 0 ? Math.round(bagCount) : 0;
  let totalCost = 0;
  const consumedLots = [];
  const updateLotStmt = db.prepare(
    "UPDATE inventory_lots SET remaining_qty_kg = ?, remaining_bags = ?, version = version + 1 WHERE id = ? AND version = ?"
  );
  const insertLedgerStmt = db.prepare(
    `INSERT INTO stock_ledger (
      lot_id, item_id, warehouse_id, movement_type, reference_type, reference_id,
      qty_change_kg, unit_cost_per_kg, total_cost, balance_after_kg, employee_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    if (remainingToConsume <= 1e-4) break;
    const take = Math.min(Number(lot.remaining_qty_kg), remainingToConsume);
    const effectiveRate = costingMethod === "WEIGHTED_AVERAGE" ? weightedAvgRate : Number(lot.unit_cost_per_kg);
    const lineCost = take * effectiveRate;
    const newRemaining = Math.max(0, Number((Number(lot.remaining_qty_kg) - take).toFixed(4)));
    const curBags = Number(lot.remaining_bags || 0);
    let bagsTaken = 0;
    let newRemainingBags = 0;
    if (curBags > 0) {
      if (bagCount && bagCount > 0) {
        const isLastTake = remainingToConsume - take <= 1e-4 || i === lots.length - 1;
        bagsTaken = isLastTake ? Math.min(curBags, remainingBagsToConsume) : Math.min(curBags, Math.round(take / qtyKg * bagCount));
        remainingBagsToConsume = Math.max(0, remainingBagsToConsume - bagsTaken);
        newRemainingBags = newRemaining > 1e-4 ? Math.max(0, curBags - bagsTaken) : 0;
      } else {
        bagsTaken = Math.min(curBags, Math.round(take / Number(lot.remaining_qty_kg) * curBags));
        newRemainingBags = newRemaining > 1e-4 ? Math.max(0, curBags - bagsTaken) : 0;
      }
    }
    const res = await updateLotStmt.run(newRemaining, newRemainingBags, lot.id, lot.version);
    if (res.changes === 0) {
      throw new Error(`Concurrency conflict on lot ${lot.lot_code}. Please retry.`);
    }
    await insertLedgerStmt.run(
      lot.id,
      itemId,
      warehouseId,
      movementType,
      referenceType,
      referenceId,
      -take,
      effectiveRate,
      lineCost,
      newRemaining,
      employeeId
    );
    consumedLots.push({
      lot_id: lot.id,
      lot_code: lot.lot_code,
      source_type: lot.source_type,
      source_id: lot.source_id,
      origin_batch_id: lot.origin_batch_id ?? (lot.source_type === "PRODUCTION_OUTPUT" ? lot.source_id : null),
      chatal_batch_id: lot.chatal_batch_id ?? (lot.source_type === "CHATAL_YARD" ? lot.source_id : null),
      pack_size_kg: Number(lot.resolved_pack_kg || 50),
      bags_taken: bagsTaken,
      qty_taken_kg: take,
      unit_cost_per_kg: effectiveRate,
      cost_amount: lineCost
    });
    totalCost += lineCost;
    remainingToConsume -= take;
  }
  return {
    totalCost: Number(totalCost.toFixed(2)),
    avgUnitCost: Number((totalCost / qtyKg).toFixed(4)),
    consumedLots
  };
}
async function consumePendingWeightLot(params) {
  const { lotId, qtyKg, bagCount, closeLot = false, movementType, referenceType, referenceId, employeeId } = params;
  if (qtyKg <= 0) {
    throw new Error("Exit weight (kg) must be greater than zero");
  }
  const lot = await db.prepare(
    `SELECT l.*, COALESCE(NULLIF(l.pack_size_kg, 0), NULLIF(i.bag_weight_kg, 0), 60) as resolved_pack_kg
       FROM inventory_lots l
       JOIN items i ON i.id = l.item_id
       WHERE l.id = ?`
  ).get(lotId);
  if (!lot) {
    throw new Error("Selected inventory lot was not found");
  }
  if (Number(lot.weight_pending || 0) !== 1) {
    throw new Error(`Lot ${lot.lot_code} is already weighed or closed`);
  }
  const exitBags = Math.max(0, Math.round(bagCount));
  const curRemBags = Math.max(0, Number(lot.remaining_bags || 0));
  const curPendingCost = Math.max(0, Number(lot.pending_cost_total || 0));
  const extraTornThisExit = exitBags > curRemBags ? exitBags - curRemBags : 0;
  let costAllocated = 0;
  let nextPendingCost = curPendingCost;
  let nextRemBags = curRemBags;
  let nextWeightPending = 1;
  if (closeLot) {
    costAllocated = Number(curPendingCost.toFixed(2));
    nextPendingCost = 0;
    nextRemBags = 0;
    nextWeightPending = 0;
  } else if (curRemBags <= 0 || exitBags >= curRemBags) {
    costAllocated = Number(curPendingCost.toFixed(2));
    nextPendingCost = 0;
    nextRemBags = 0;
    nextWeightPending = 1;
  } else {
    const share = exitBags > 0 ? Math.min(1, exitBags / curRemBags) : 0;
    costAllocated = Number((curPendingCost * share).toFixed(2));
    nextPendingCost = Number(Math.max(0, curPendingCost - costAllocated).toFixed(2));
    nextRemBags = Math.max(0, curRemBags - exitBags);
    nextWeightPending = 1;
  }
  const newDispatchedQtyKg = Number((Number(lot.dispatched_qty_kg || 0) + qtyKg).toFixed(3));
  const newDispatchedBags = Number(lot.dispatched_bags || 0) + exitBags;
  const totalExtraTornBags = Math.max(0, newDispatchedBags - Number(lot.initial_bags || 0));
  const effectiveUnitCost = qtyKg > 0 ? Number((costAllocated / qtyKg).toFixed(4)) : 0;
  const upd = await db.prepare(
    `UPDATE inventory_lots
       SET remaining_bags = ?, pending_cost_total = ?, dispatched_qty_kg = ?, dispatched_bags = ?,
           extra_torn_bags = ?, weight_pending = ?, version = version + 1
       WHERE id = ? AND version = ?`
  ).run(
    nextRemBags,
    nextPendingCost,
    newDispatchedQtyKg,
    newDispatchedBags,
    totalExtraTornBags,
    nextWeightPending,
    lot.id,
    lot.version
  );
  if (upd.changes === 0) {
    throw new Error(`Concurrency conflict on pending-weight lot ${lot.lot_code}. Please retry.`);
  }
  await db.prepare(
    `INSERT INTO stock_ledger (
        lot_id, item_id, warehouse_id, movement_type, reference_type, reference_id,
        qty_change_kg, unit_cost_per_kg, total_cost, balance_after_kg, employee_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    lot.id,
    lot.item_id,
    lot.warehouse_id,
    movementType,
    referenceType,
    referenceId,
    -qtyKg,
    effectiveUnitCost,
    costAllocated,
    0,
    employeeId
  );
  if (lot.source_type === "DRYING_OUTPUT" && lot.source_id) {
    const dryRow = await db.prepare("SELECT id, input_qty_kg, input_paddy_cost, fuel_power_cost, labor_cost FROM paddy_drying_batches WHERE id = ?").get(lot.source_id);
    if (dryRow) {
      const totalDryCost = Number(dryRow.input_paddy_cost || 0) + Number(dryRow.fuel_power_cost || 0) + Number(dryRow.labor_cost || 0);
      const moistureLoss = Number((Number(dryRow.input_qty_kg || 0) - newDispatchedQtyKg).toFixed(3));
      const unitCost = newDispatchedQtyKg > 0 ? Number((totalDryCost / newDispatchedQtyKg).toFixed(4)) : 0;
      const nextStatus = nextWeightPending === 0 ? "COMPLETED" : "PENDING_WEIGHT";
      await db.prepare(
        `UPDATE paddy_drying_batches
           SET output_qty_kg = ?, moisture_loss_kg = ?, dispatched_bags = ?, extra_torn_bags = ?,
               output_unit_cost_per_kg = ?, weight_pending = ?, status = ?
           WHERE id = ?`
      ).run(
        newDispatchedQtyKg,
        moistureLoss,
        newDispatchedBags,
        totalExtraTornBags,
        unitCost,
        nextWeightPending,
        nextStatus,
        dryRow.id
      );
    }
  }
  return {
    totalCost: costAllocated,
    avgUnitCost: effectiveUnitCost,
    extraTornThisExit,
    totalExtraTornBags,
    closed: nextWeightPending === 0,
    consumedLot: {
      lot_id: lot.id,
      lot_code: lot.lot_code,
      source_type: lot.source_type,
      source_id: lot.source_id,
      origin_batch_id: lot.origin_batch_id ?? null,
      chatal_batch_id: lot.chatal_batch_id ?? (lot.source_type === "CHATAL_YARD" ? lot.source_id : null),
      pack_size_kg: Number(lot.resolved_pack_kg || 60),
      bags_taken: exitBags,
      qty_taken_kg: qtyKg,
      unit_cost_per_kg: effectiveUnitCost,
      cost_amount: costAllocated
    }
  };
}
async function createInventoryLot(params) {
  const qrCodeUid = params.qrUid ?? crypto3.randomUUID();
  const seqRow = await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM inventory_lots").get();
  const seq = Number(seqRow.nextId);
  const lotCode = `${params.prefix}-${String(seq).padStart(4, "0")}`;
  const itemInfo = await db.prepare("SELECT bag_weight_kg FROM items WHERE id = ?").get(params.itemId);
  const bagWeight = params.packSizeKg && params.packSizeKg > 0 ? params.packSizeKg : itemInfo?.bag_weight_kg && itemInfo.bag_weight_kg > 0 ? itemInfo.bag_weight_kg : 50;
  const isWeightPending = Boolean(params.weightPending);
  const resolvedBags = params.bagCount !== void 0 && params.bagCount >= 0 ? Math.round(params.bagCount) : Math.round(params.qtyKg / bagWeight);
  const resolvedOriginBatchId = params.originBatchId !== void 0 ? params.originBatchId : params.sourceType === "PRODUCTION_OUTPUT" ? params.sourceId : null;
  const resolvedChatalBatchId = params.chatalBatchId !== void 0 ? params.chatalBatchId : params.sourceType === "CHATAL_YARD" ? params.sourceId : null;
  const effectiveQtyKg = isWeightPending ? 0 : params.qtyKg;
  const pendingCost = isWeightPending ? Number((params.pendingCostTotal || 0).toFixed(2)) : 0;
  const info = await db.prepare(
    `INSERT INTO inventory_lots (
        lot_code, qr_code_uid, item_id, warehouse_id, source_type, source_id, origin_batch_id, chatal_batch_id,
        initial_qty_kg, remaining_qty_kg, initial_bags, remaining_bags, pack_size_kg, unit_cost_per_kg,
        moisture_pct, weight_pending, pending_cost_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    lotCode,
    qrCodeUid,
    params.itemId,
    params.warehouseId,
    params.sourceType,
    params.sourceId,
    resolvedOriginBatchId,
    resolvedChatalBatchId,
    effectiveQtyKg,
    effectiveQtyKg,
    resolvedBags,
    resolvedBags,
    bagWeight,
    isWeightPending ? 0 : params.unitCostPerKg,
    params.moisturePct ?? null,
    isWeightPending ? 1 : 0,
    pendingCost
  );
  const lotId = Number(info.lastInsertRowid);
  await db.prepare(
    `INSERT INTO stock_ledger (
        lot_id, item_id, warehouse_id, movement_type, reference_type, reference_id,
        qty_change_kg, unit_cost_per_kg, total_cost, balance_after_kg, employee_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    lotId,
    params.itemId,
    params.warehouseId,
    params.movementType,
    params.sourceType,
    params.sourceId,
    effectiveQtyKg,
    isWeightPending ? 0 : params.unitCostPerKg,
    isWeightPending ? pendingCost : Number((effectiveQtyKg * params.unitCostPerKg).toFixed(2)),
    effectiveQtyKg,
    params.employeeId
  );
  return { lotId, lotCode, qrCodeUid };
}
async function postJournalEntry(params) {
  const totalDebit = params.lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = params.lines.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.05) {
    throw new Error(`Unbalanced journal entry: Debit ${totalDebit.toFixed(2)} != Credit ${totalCredit.toFixed(2)}`);
  }
  const seqRow = await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM journal_entries").get();
  const seq = Number(seqRow.nextId);
  const prefix = params.voucherPrefix || "JV";
  const voucherNo = `${prefix}-2026-${String(seq).padStart(4, "0")}`;
  const entryDate = params.entryDate || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const info = await db.prepare(
    `INSERT INTO journal_entries (client_uuid, voucher_no, entry_date, description, reference_type, reference_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.clientUuid ?? crypto3.randomUUID(),
    voucherNo,
    entryDate,
    params.description,
    params.referenceType,
    params.referenceId,
    params.employeeId
  );
  const jeId = Number(info.lastInsertRowid);
  const getAcc = db.prepare("SELECT id, account_type FROM accounts WHERE account_code = ?");
  const insertLine = db.prepare("INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, party_id) VALUES (?, ?, ?, ?, ?)");
  const updateAcc = db.prepare("UPDATE accounts SET balance = balance + ? WHERE id = ?");
  for (const line of params.lines) {
    if (line.debit === 0 && line.credit === 0) continue;
    const acc = await getAcc.get(line.accountCode);
    if (!acc) throw new Error(`Account code ${line.accountCode} not found`);
    await insertLine.run(jeId, acc.id, Number(line.debit.toFixed(2)), Number(line.credit.toFixed(2)), line.partyId ?? null);
    const delta = acc.account_type === "ASSET" || acc.account_type === "EXPENSE" ? line.debit - line.credit : line.credit - line.debit;
    await updateAcc.run(Number(delta.toFixed(2)), acc.id);
  }
  return jeId;
}
async function writeAuditLog(params) {
  await db.prepare(
    `INSERT INTO audit_logs (employee_id, employee_name, action, entity_type, entity_id, before_json, after_json, ip_address, device_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.employeeId ?? null,
    params.employeeName,
    params.action,
    params.entityType,
    params.entityId,
    params.beforeObj ? JSON.stringify(params.beforeObj) : null,
    params.afterObj ? JSON.stringify(params.afterObj) : null,
    params.ipAddress ?? "127.0.0.1",
    params.deviceType ?? "WEB_PWA"
  );
}
async function registerQrTag(params) {
  await db.prepare(
    `INSERT OR REPLACE INTO qr_tags (qr_code_uid, entity_type, entity_id, entity_code, payload_json)
       VALUES (?, ?, ?, ?, ?)`
  ).run(params.qrCodeUid, params.entityType, params.entityId, params.entityCode, JSON.stringify(params.payload));
}
async function checkIdempotency(clientUuid) {
  if (!clientUuid) return { duplicate: false };
  const row = await db.prepare("SELECT status, response_json FROM sync_logs WHERE client_uuid = ?").get(clientUuid);
  if (row && (row.status === "SYNCED" || row.status === "DUPLICATE_SKIPPED")) {
    return {
      duplicate: true,
      cachedResponse: row.response_json ? JSON.parse(row.response_json) : { status: "ALREADY_SYNCED", client_uuid: clientUuid }
    };
  }
  return { duplicate: false };
}
async function recordSyncLog(params) {
  await db.prepare(
    `INSERT OR REPLACE INTO sync_logs (client_uuid, device_id, client_type, endpoint, status, conflict_reason, response_json, employee_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.clientUuid,
    params.deviceId,
    params.clientType,
    params.endpoint,
    params.status,
    params.conflictReason ?? null,
    params.responseObj ? JSON.stringify(params.responseObj) : null,
    params.employeeId
  );
}

// server/services/smsService.ts
import net from "net";
var META_KEY = "sms_gateway_config";
var DEFAULT_SMS_CONFIG = {
  provider: "NONE",
  enabled: false,
  auto_on_paddy_purchase: true,
  auto_on_paddy_price: true,
  lang_mode: "bn",
  sender_id: "",
  api_key: "",
  webhook_url: "",
  message_template: ""
};
function normalizeBdPhoneServer(raw) {
  const digits = String(raw || "").replace(/[^\d]/g, "");
  if (!digits || digits.length < 10 || digits.length > 15) {
    return { valid: false, local: "", intl: "", e164: "" };
  }
  if (digits.startsWith("8801") && digits.length === 13) {
    return { valid: true, local: `0${digits.slice(3)}`, intl: digits, e164: `+${digits}` };
  }
  if (digits.startsWith("01") && digits.length === 11) {
    return { valid: true, local: digits, intl: `88${digits}`, e164: `+88${digits}` };
  }
  if (digits.startsWith("1") && digits.length === 10) {
    return { valid: true, local: `0${digits}`, intl: `880${digits}`, e164: `+880${digits}` };
  }
  return { valid: true, local: digits, intl: digits, e164: `+${digits}` };
}
function isPrivateOrDisallowedHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host === "::1" || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    return true;
  }
  const ipVer = net.isIP(host);
  if (ipVer === 4) {
    const parts = host.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVer === 6) {
    if (host === "::" || host === "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return true;
    }
  }
  return false;
}
function validateExternalWebhookUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Webhook URL must be a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URL must use HTTPS");
  }
  if (isPrivateOrDisallowedHost(parsed.hostname)) {
    throw new Error("Private, loopback, or internal webhook hosts are not allowed");
  }
  return parsed.toString();
}
async function getSmsGatewayStoredConfig() {
  const row = await db.prepare("SELECT meta_value FROM app_meta WHERE meta_key = ?").get(META_KEY);
  if (!row?.meta_value) {
    return { ...DEFAULT_SMS_CONFIG };
  }
  try {
    const parsed = JSON.parse(row.meta_value);
    return {
      ...DEFAULT_SMS_CONFIG,
      ...parsed,
      provider: ["NONE", "BULKSMSBD", "SMSNETBD", "SSLWIRELESS", "WEBHOOK"].includes(String(parsed.provider || "")) ? parsed.provider : "NONE",
      lang_mode: parsed.lang_mode === "en" ? "en" : "bn"
    };
  } catch {
    return { ...DEFAULT_SMS_CONFIG };
  }
}
function maskSmsConfig(cfg) {
  return {
    provider: cfg.provider,
    enabled: Boolean(cfg.enabled),
    auto_on_paddy_purchase: Boolean(cfg.auto_on_paddy_purchase),
    auto_on_paddy_price: Boolean(cfg.auto_on_paddy_price),
    lang_mode: cfg.lang_mode === "en" ? "en" : "bn",
    sender_id: cfg.sender_id || "",
    webhook_url: cfg.webhook_url || "",
    message_template: cfg.message_template || "",
    has_api_key: Boolean(cfg.api_key && cfg.api_key.trim().length > 0),
    updated_at: cfg.updated_at
  };
}
async function saveSmsGatewayConfig(input) {
  const current = await getSmsGatewayStoredConfig();
  const provider = ["NONE", "BULKSMSBD", "SMSNETBD", "SSLWIRELESS", "WEBHOOK"].includes(String(input.provider || "")) ? input.provider : current.provider;
  const webhookUrl = typeof input.webhook_url === "string" ? input.webhook_url.trim() ? validateExternalWebhookUrl(input.webhook_url) : "" : current.webhook_url;
  const nextApiKey = input.clear_api_key ? "" : typeof input.api_key === "string" && input.api_key.trim().length > 0 ? input.api_key.trim() : current.api_key;
  const next = {
    provider,
    enabled: Boolean(input.enabled ?? current.enabled) && provider !== "NONE",
    auto_on_paddy_purchase: Boolean(input.auto_on_paddy_purchase ?? current.auto_on_paddy_purchase),
    auto_on_paddy_price: Boolean(input.auto_on_paddy_price ?? current.auto_on_paddy_price),
    lang_mode: input.lang_mode === "en" ? "en" : "bn",
    sender_id: typeof input.sender_id === "string" ? input.sender_id.trim().slice(0, 64) : current.sender_id,
    api_key: nextApiKey,
    webhook_url: webhookUrl,
    message_template: typeof input.message_template === "string" ? input.message_template.trim().slice(0, 500) : current.message_template,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
  if (next.enabled) {
    if (next.provider === "WEBHOOK" && !next.webhook_url) {
      throw new Error("HTTPS Webhook URL is required when Webhook provider is enabled");
    }
    if (next.provider !== "WEBHOOK" && !next.api_key) {
      throw new Error("Gateway API Key / Token is required when SMS Gateway is enabled");
    }
  }
  const serialized = JSON.stringify(next);
  const existing = await db.prepare("SELECT meta_key FROM app_meta WHERE meta_key = ?").get(META_KEY);
  if (existing) {
    await db.prepare("UPDATE app_meta SET meta_value = ? WHERE meta_key = ?").run(serialized, META_KEY);
  } else {
    await db.prepare("INSERT INTO app_meta (meta_key, meta_value) VALUES (?, ?)").run(META_KEY, serialized);
  }
  return maskSmsConfig(next);
}
async function formatServerPaddySmsMessage(purchase, langMode, template) {
  const company = await db.prepare("SELECT company_name_en, company_name_bn FROM company_settings WHERE id = 1").get();
  const companyName = (langMode === "bn" ? company?.company_name_bn : company?.company_name_en) || company?.company_name_en || "Maya Special Rice";
  const partyName = String(purchase.supplier_name || (langMode === "bn" ? "\u09B8\u09AE\u09CD\u09AE\u09BE\u09A8\u09BF\u09A4 \u0997\u09CD\u09B0\u09BE\u09B9\u0995" : "Valued Party"));
  const purchaseNo = String(purchase.purchase_no || "");
  const variety = String(purchase.item_name || (langMode === "bn" ? "\u09A7\u09BE\u09A8" : "Paddy"));
  const bags = Math.max(0, Number(purchase.bag_count || 0));
  const receivedKg = Number(purchase.received_weight_kg || 0);
  const netKg = Math.max(0, Number((Number(purchase.payment_weight_kg || 0) - Number(purchase.weight_loss_kg || 0)).toFixed(2)));
  const isPending = String(purchase.pricing_status || "PRICED") === "PENDING_RATE";
  const total = Number(purchase.total_payable || 0);
  const paid = Number(purchase.paid_amount || 0);
  const due = Math.max(0, Number((total - paid).toFixed(2)));
  const dateStr = String(purchase.created_at || (/* @__PURE__ */ new Date()).toISOString()).slice(0, 10);
  if (template && template.trim() && !isPending) {
    return template.replace(/\{company\}/gi, companyName).replace(/\{party\}/gi, partyName).replace(/\{purchase_no\}/gi, purchaseNo).replace(/\{variety\}/gi, variety).replace(/\{bags\}/gi, String(bags)).replace(/\{received_kg\}/gi, receivedKg.toLocaleString("en-IN")).replace(/\{payment_kg\}/gi, netKg.toLocaleString("en-IN")).replace(/\{total\}/gi, total.toLocaleString("en-IN")).replace(/\{paid\}/gi, paid.toLocaleString("en-IN")).replace(/\{due\}/gi, due.toLocaleString("en-IN")).replace(/\{date\}/gi, dateStr);
  }
  if (langMode === "bn") {
    if (isPending) {
      return `${companyName}: \u09AA\u09CD\u09B0\u09BF\u09AF\u09BC ${partyName}, \u0986\u09AA\u09A8\u09BE\u09B0 \u09A7\u09BE\u09A8 \u0997\u09CD\u09B0\u09B9\u09A3 \u09B8\u09CD\u09B2\u09BF\u09AA #${purchaseNo} \u09B8\u09AE\u09CD\u09AA\u09A8\u09CD\u09A8 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964 \u099C\u09BE\u09A4: ${variety}, \u09AC\u09B8\u09CD\u09A4\u09BE: ${bags}\u099F\u09BF, \u0997\u09C3\u09B9\u09C0\u09A4 \u0993\u099C\u09A8: ${receivedKg.toLocaleString("en-IN")} \u0995\u09C7\u099C\u09BF (\u09A6\u09B0 \u09A8\u09BF\u09B0\u09CD\u09A7\u09BE\u09B0\u09A3 \u09AC\u09BE\u0995\u09BF)\u0964 \u09A7\u09A8\u09CD\u09AF\u09AC\u09BE\u09A6\u0964`;
    }
    return `${companyName}: \u09AA\u09CD\u09B0\u09BF\u09AF\u09BC ${partyName}, \u0986\u09AA\u09A8\u09BE\u09B0 \u09A7\u09BE\u09A8 \u0995\u09CD\u09B0\u09AF\u09BC \u09B0\u09B8\u09BF\u09A6 #${purchaseNo} \u09B8\u09AE\u09CD\u09AA\u09A8\u09CD\u09A8 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964 \u099C\u09BE\u09A4: ${variety}, \u09AC\u09B8\u09CD\u09A4\u09BE: ${bags}\u099F\u09BF, \u09AC\u09BF\u09B2\u09AF\u09CB\u0997\u09CD\u09AF \u0993\u099C\u09A8: ${netKg.toLocaleString("en-IN")} \u0995\u09C7\u099C\u09BF, \u09AE\u09CB\u099F \u09AC\u09BF\u09B2: \u09F3${total.toLocaleString("en-IN")}, \u09AA\u09B0\u09BF\u09B6\u09CB\u09A7: \u09F3${paid.toLocaleString("en-IN")}, \u09AC\u09BE\u0995\u09BF: \u09F3${due.toLocaleString("en-IN")}\u0964 \u09A7\u09A8\u09CD\u09AF\u09AC\u09BE\u09A6\u0964`;
  }
  if (isPending) {
    return `${companyName}: Dear ${partyName}, paddy intake slip #${purchaseNo} recorded. Variety: ${variety}, Bags: ${bags}, Received Wt: ${receivedKg.toLocaleString("en-IN")} kg (Rate pending). Thank you.`;
  }
  return `${companyName}: Dear ${partyName}, paddy purchase #${purchaseNo} completed. Variety: ${variety}, Bags: ${bags}, Net Wt: ${netKg.toLocaleString("en-IN")} kg, Total: BDT ${total.toLocaleString("en-IN")}, Paid: BDT ${paid.toLocaleString("en-IN")}, Due: BDT ${due.toLocaleString("en-IN")}. Thank you.`;
}
async function dispatchGatewayHttp(cfg, phoneRaw, message, meta) {
  const norm = normalizeBdPhoneServer(phoneRaw);
  if (!norm.valid) {
    return { ok: false, responseText: "Invalid or missing recipient phone number" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    if (cfg.provider === "BULKSMSBD") {
      const params = new URLSearchParams({
        api_key: cfg.api_key,
        type: "text",
        number: norm.intl,
        senderid: cfg.sender_id || "",
        message
      });
      const res = await fetch("https://bulksmsbd.net/api/smsapi", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
        signal: controller.signal
      });
      const txt = await res.text();
      let ok = res.ok;
      try {
        const j = JSON.parse(txt);
        if (typeof j.response_code === "number") {
          ok = j.response_code === 202;
        }
      } catch {
      }
      return { ok, responseText: txt.slice(0, 400) };
    }
    if (cfg.provider === "SMSNETBD") {
      const form = new URLSearchParams({
        api_key: cfg.api_key,
        msg: message,
        to: norm.intl
      });
      if (cfg.sender_id) form.set("sender_id", cfg.sender_id);
      const res = await fetch("https://api.sms.net.bd/sendsms", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: controller.signal
      });
      const txt = await res.text();
      let ok = res.ok;
      try {
        const j = JSON.parse(txt);
        if (typeof j.error === "number") {
          ok = j.error === 0;
        }
      } catch {
      }
      return { ok, responseText: txt.slice(0, 400) };
    }
    if (cfg.provider === "SSLWIRELESS") {
      const res = await fetch("https://smsplus.sslwireless.com/api/v3/send-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_token: cfg.api_key,
          sid: cfg.sender_id,
          msisdn: norm.intl,
          sms: message,
          csms_id: `${meta.entityCode}-${Date.now()}`.slice(0, 32)
        }),
        signal: controller.signal
      });
      const txt = await res.text();
      let ok = res.ok;
      try {
        const j = JSON.parse(txt);
        if (j.status) ok = j.status.toUpperCase() === "SUCCESS";
      } catch {
      }
      return { ok, responseText: txt.slice(0, 400) };
    }
    if (cfg.provider === "WEBHOOK") {
      const safeUrl = validateExternalWebhookUrl(cfg.webhook_url);
      const headers = { "Content-Type": "application/json" };
      if (cfg.api_key) {
        headers["Authorization"] = `Bearer ${cfg.api_key}`;
      }
      const res = await fetch(safeUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          to: norm.intl,
          phone_local: norm.local,
          phone_e164: norm.e164,
          sender_id: cfg.sender_id || void 0,
          message,
          party_name: meta.partyName,
          entity_type: meta.entityType,
          reference_no: meta.entityCode,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        }),
        signal: controller.signal
      });
      const txt = await res.text();
      return { ok: res.ok, responseText: txt.slice(0, 400) || `HTTP ${res.status}` };
    }
    return { ok: false, responseText: "No SMS gateway provider configured" };
  } catch (err) {
    return { ok: false, responseText: err.message.slice(0, 400) };
  } finally {
    clearTimeout(timer);
  }
}
async function recordSmsLog(entry) {
  await db.prepare(
    `INSERT INTO sms_logs (
         entity_type, entity_id, entity_code, party_id, party_name, phone,
         provider, message_body, status, provider_response, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.entityType,
    entry.entityId,
    entry.entityCode,
    entry.partyId ?? null,
    entry.partyName,
    entry.phone,
    entry.provider,
    entry.messageBody,
    entry.status,
    entry.providerResponse,
    entry.createdBy ?? null
  );
}
async function dispatchPaddyPurchaseSms(params) {
  const cfg = await getSmsGatewayStoredConfig();
  const langMode = params.overrideLang || cfg.lang_mode || "bn";
  const message = await formatServerPaddySmsMessage(params.purchase, langMode, cfg.message_template);
  const rawPhone = String(params.overridePhone || params.purchase.supplier_phone || "").trim();
  const partyName = String(params.purchase.supplier_name || "");
  const purchaseId = Number(params.purchase.id || 0);
  const purchaseNo = String(params.purchase.purchase_no || "");
  const partyId = Number(params.purchase.supplier_id || 0) || null;
  if (!cfg.enabled || cfg.provider === "NONE") {
    return {
      attempted: false,
      status: "NOT_CONFIGURED",
      phone: rawPhone,
      provider: cfg.provider,
      message_preview: message
    };
  }
  if (!params.forceManualSend) {
    if (params.triggerType === "CREATE" && !cfg.auto_on_paddy_purchase) {
      return {
        attempted: false,
        status: "SKIPPED",
        phone: rawPhone,
        provider: cfg.provider,
        message_preview: message
      };
    }
    if (params.triggerType === "PRICE" && !cfg.auto_on_paddy_price) {
      return {
        attempted: false,
        status: "SKIPPED",
        phone: rawPhone,
        provider: cfg.provider,
        message_preview: message
      };
    }
  }
  const norm = normalizeBdPhoneServer(rawPhone);
  if (!norm.valid) {
    await recordSmsLog({
      entityType: "PADDY_PURCHASE",
      entityId: purchaseId,
      entityCode: purchaseNo,
      partyId,
      partyName,
      phone: rawPhone,
      provider: cfg.provider,
      messageBody: message,
      status: "SKIPPED",
      providerResponse: "Missing or invalid supplier phone number",
      createdBy: params.employeeId
    });
    return {
      attempted: false,
      status: "SKIPPED",
      phone: rawPhone,
      provider: cfg.provider,
      message_preview: message,
      error: "Missing or invalid supplier phone number"
    };
  }
  const dispatch = await dispatchGatewayHttp(cfg, norm.intl, message, {
    entityType: "PADDY_PURCHASE",
    entityCode: purchaseNo,
    partyName
  });
  await recordSmsLog({
    entityType: "PADDY_PURCHASE",
    entityId: purchaseId,
    entityCode: purchaseNo,
    partyId,
    partyName,
    phone: norm.local,
    provider: cfg.provider,
    messageBody: message,
    status: dispatch.ok ? "SENT" : "FAILED",
    providerResponse: dispatch.responseText,
    createdBy: params.employeeId
  });
  return {
    attempted: true,
    status: dispatch.ok ? "SENT" : "FAILED",
    phone: norm.local,
    provider: cfg.provider,
    message_preview: message,
    error: dispatch.ok ? void 0 : dispatch.responseText
  };
}
async function sendTestSmsMessage(params) {
  const cfg = await getSmsGatewayStoredConfig();
  if (!cfg.enabled || cfg.provider === "NONE") {
    throw new Error("Enable an SMS gateway provider before sending a test message");
  }
  const norm = normalizeBdPhoneServer(params.phone);
  if (!norm.valid) {
    throw new Error("Valid recipient mobile number is required (e.g. 017XXXXXXXX)");
  }
  const text = (params.message || "").trim() || (cfg.lang_mode === "bn" ? "\u099F\u09C7\u09B8\u09CD\u099F SMS: \u0986\u09AA\u09A8\u09BE\u09B0 \u09B0\u09BE\u0987\u09B8 \u09AE\u09BF\u09B2 ERP \u0985\u099F\u09CB \u09AE\u09C7\u09B8\u09C7\u099C\u09BF\u0982 \u09B8\u09BF\u09B8\u09CD\u099F\u09C7\u09AE \u09B8\u09A0\u09BF\u0995\u09AD\u09BE\u09AC\u09C7 \u0995\u09BE\u099C \u0995\u09B0\u099B\u09C7\u0964" : "Test SMS: Your Rice Mill ERP auto-messaging gateway is configured properly.");
  const res = await dispatchGatewayHttp(cfg, norm.intl, text, {
    entityType: "TEST",
    entityCode: "TEST-SMS",
    partyName: "Admin Test"
  });
  await recordSmsLog({
    entityType: "TEST",
    entityId: 0,
    entityCode: "TEST-SMS",
    partyId: null,
    partyName: "Admin Test",
    phone: norm.local,
    provider: cfg.provider,
    messageBody: text,
    status: res.ok ? "SENT" : "FAILED",
    providerResponse: res.responseText,
    createdBy: params.employeeId
  });
  return {
    ok: res.ok,
    status: res.ok ? "SENT" : "FAILED",
    providerResponse: res.responseText,
    phone: norm.local
  };
}

// server.ts
dotenv2.config();
var JWT_SECRET = (process.env.JWT_SECRET || "").trim() || crypto4.randomBytes(32).toString("hex");
var rawPort = Number(process.env.PORT || process.env.SERVER_PORT || 3e3);
var PORT = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 3e3;
var serverReady = false;
var serverInitError = null;
var AUTH_USER_CACHE_TTL_MS = 2e4;
var authUserCache = /* @__PURE__ */ new Map();
function invalidateAuthUserCache(employeeId) {
  if (typeof employeeId === "number" && Number.isFinite(employeeId)) {
    authUserCache.delete(employeeId);
  } else {
    authUserCache.clear();
  }
}
async function getEmployeeWithPermissions(employeeId) {
  const now = Date.now();
  const cached = authUserCache.get(employeeId);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }
  let result = null;
  if (isMongooseConnected()) {
    const mongoUser = await getEmployeeWithPermissionsMongo(employeeId);
    result = mongoUser || null;
  } else {
    const emp = await db.prepare(
      `SELECT e.id, e.employee_code, e.full_name, e.email, e.role_id, e.is_active,
                r.code as role_code, r.name as role_name
         FROM employees e
         JOIN roles r ON r.id = e.role_id
         WHERE e.id = ?`
    ).get(employeeId);
    if (emp && emp.is_active) {
      const permRows = await db.prepare(
        `SELECT p.perm_key FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id
           WHERE rp.role_id = ?`
      ).all(emp.role_id);
      result = {
        id: emp.id,
        employee_code: emp.employee_code,
        full_name: emp.full_name,
        email: emp.email,
        role_id: emp.role_id,
        role_code: emp.role_code,
        role_name: emp.role_name,
        permissions: permRows.map((p) => p.perm_key)
      };
    }
  }
  if (authUserCache.size > 500) {
    authUserCache.clear();
  }
  authUserCache.set(employeeId, { user: result, expiresAt: now + AUTH_USER_CACHE_TTL_MS });
  return result;
}
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication token required" });
    return;
  }
  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getEmployeeWithPermissions(decoded.sub);
    if (!user) {
      res.status(401).json({ error: "Employee account is inactive or missing" });
      return;
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired session token" });
  }
}
function requirePermission(perm) {
  return async (req, res, next) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (req.user.role_code === "OWNER" || req.user.permissions.includes(perm)) {
      next();
      return;
    }
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "PERMISSION_DENIED",
      entityType: "API_ENDPOINT",
      entityId: req.originalUrl,
      afterObj: { required_permission: perm },
      ipAddress: req.ip
    });
    res.status(403).json({ error: `Permission denied: requires ${perm}` });
  };
}
async function requireOwner(req, res, next) {
  if (!req.user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (req.user.role_code === "OWNER") {
    next();
    return;
  }
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "PERMISSION_DENIED",
    entityType: "API_ENDPOINT",
    entityId: req.originalUrl,
    afterObj: { required_role: "OWNER", actual_role: req.user.role_code },
    ipAddress: req.ip
  });
  res.status(403).json({ error: "Only Admin (OWNER) can delete audit or sync logs" });
}
function isPhysicalOnlyUser(user) {
  return user?.role_code === "GODOWN_KEEPER";
}
function rejectPhysicalOnlyUser(req, res, message = "Financial and commercial records are restricted for Godown Keeper role") {
  if (isPhysicalOnlyUser(req.user)) {
    res.status(403).json({ error: message });
    return true;
  }
  return false;
}
function sanitizePurchaseForPhysical(p) {
  const splits = Array.isArray(p.splits) ? p.splits.map((s) => ({
    ...s,
    allocated_amount: 0
  })) : [];
  const returnLogs = Array.isArray(p.return_logs) ? p.return_logs.map((r) => ({
    ...r,
    return_amount: 0,
    account_id: null,
    account_name: ""
  })) : [];
  return {
    ...p,
    settlement_rate: 0,
    rate_per_kg: 0,
    total_payable: 0,
    paid_amount: 0,
    returned_amount: 0,
    payment_status: "UNPAID",
    split_summary_json: null,
    splits,
    return_logs: returnLogs
  };
}
function sanitizeQrPayloadForPhysical(obj) {
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeQrPayloadForPhysical(item));
  }
  if (obj && typeof obj === "object") {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (/amount|cost|rate|price|payable|paid|profit|loss|revenue|balance|value|budget|valuation|expense/i.test(k)) {
        continue;
      }
      out[k] = sanitizeQrPayloadForPhysical(v);
    }
    return out;
  }
  return obj;
}
var app = express();
app.use(express.json({ limit: "25mb" }));
var wrapAsyncHandler = (fn) => {
  if (typeof fn !== "function" || fn.length >= 4) return fn;
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
for (const method of ["get", "post", "put", "patch", "delete"]) {
  const orig = app[method].bind(app);
  app[method] = (...args) => {
    if (method === "get" && args.length === 1) return orig(...args);
    return orig(args[0], ...args.slice(1).map(wrapAsyncHandler));
  };
}
var isServerlessRuntime2 = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Client-Type");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (isServerlessRuntime2 && req.method !== "GET" && req.method !== "HEAD") {
    const origJson = res.json.bind(res);
    res.json = ((body) => {
      void flushDatabaseSync().catch(() => void 0).finally(() => {
        origJson(body);
      });
      return res;
    });
  }
  next();
});
var SPEED_PROBE_BUFFER = crypto4.randomBytes(1024 * 1024);
app.get("/api/v1/health", async (_req, res) => {
  const mongo = getMongoStatus();
  res.json({
    status: "ok",
    db_ready: serverReady,
    db_init_error: serverInitError,
    api_version: "1.0.0",
    engine: "SonaGrain-Node-Parity",
    db_engine: dbEngine,
    mongodb: {
      enabled: mongo.enabled,
      connected: mongo.connected,
      driver: mongo.driver,
      db_name: mongo.dbName || null,
      last_synced_at: mongo.lastSyncedAt,
      error: mongo.error
    },
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
});
app.get("/api/v1/admin/db-status", authenticate, async (req, res) => {
  if (!req.user || req.user.role_code !== "OWNER" && req.user.role_code !== "MANAGER") {
    res.status(403).json({ error: "Only Owner or Manager can inspect database status" });
    return;
  }
  const diagnostics = await getDatabaseDiagnostics();
  res.json(diagnostics);
});
app.use("/api/v1", async (req, res, next) => {
  if (serverReady || req.path === "/health" || req.path === "/speed-probe") {
    next();
    return;
  }
  try {
    await ensureServerInitialized();
    next();
  } catch (err) {
    res.status(503).json({ error: err.message || "Server is still initializing database" });
  }
});
app.get(["/privacy-policy", "/privacy-policy.html"], (_req, res) => {
  const candidates = [
    path2.resolve(process.cwd(), "dist", "privacy-policy.html"),
    path2.resolve(process.cwd(), "public", "privacy-policy.html")
  ];
  const found = candidates.find((p) => fs2.existsSync(p));
  if (found) {
    res.sendFile(found);
    return;
  }
  res.status(404).send("Privacy policy not found");
});
var ANDROID_PACKAGE_ID = "com.mayaspecialrice.erp";
var ANDROID_APK_FILENAME = "Maya-Special-Rice.apk";
var GITHUB_ACTIONS_APK_URL = "https://github.com/mpsmukulroy10/msr/actions/workflows/android-playstore.yml";
function getWritableApkPath() {
  const dataDir = path2.resolve(path2.dirname(DB_PATH));
  const resolved = path2.resolve(dataDir, "maya-special-rice.apk");
  if (!resolved.startsWith(dataDir + path2.sep)) {
    throw new Error("Invalid APK storage path");
  }
  return resolved;
}
function findLocalApkFile() {
  const candidates = [
    getWritableApkPath(),
    path2.resolve(process.cwd(), "public", "downloads", "maya-special-rice.apk"),
    path2.resolve(process.cwd(), "dist", "downloads", "maya-special-rice.apk")
  ];
  for (const candidate of candidates) {
    try {
      if (fs2.existsSync(candidate)) {
        const stat = fs2.statSync(candidate);
        if (stat.isFile() && stat.size > 1024) {
          return {
            path: candidate,
            size: stat.size,
            updatedAt: stat.mtime.toISOString()
          };
        }
      }
    } catch {
    }
  }
  return null;
}
function isSafeApkDownloadUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1e3) return false;
  if (/^\/downloads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
app.get("/api/v1/public/apk-info", async (_req, res) => {
  const localApk = findLocalApkFile();
  const company = await db.prepare("SELECT apk_download_url, updated_at FROM company_settings WHERE id = 1").get();
  const externalUrl = String(company?.apk_download_url || "").trim();
  const validExternal = Boolean(externalUrl && isSafeApkDownloadUrl(externalUrl));
  if (localApk) {
    res.json({
      available: true,
      source: "server_file",
      download_url: "/downloads/maya-special-rice.apk",
      external_url: validExternal ? externalUrl : "",
      file_name: ANDROID_APK_FILENAME,
      file_size_bytes: localApk.size,
      updated_at: localApk.updatedAt,
      package_id: ANDROID_PACKAGE_ID,
      github_actions_url: GITHUB_ACTIONS_APK_URL
    });
    return;
  }
  if (validExternal) {
    res.json({
      available: true,
      source: "external_url",
      download_url: externalUrl,
      external_url: externalUrl,
      file_name: ANDROID_APK_FILENAME,
      file_size_bytes: null,
      updated_at: company?.updated_at || null,
      package_id: ANDROID_PACKAGE_ID,
      github_actions_url: GITHUB_ACTIONS_APK_URL
    });
    return;
  }
  res.json({
    available: false,
    source: "none",
    download_url: null,
    external_url: "",
    file_name: ANDROID_APK_FILENAME,
    file_size_bytes: null,
    updated_at: null,
    package_id: ANDROID_PACKAGE_ID,
    github_actions_url: GITHUB_ACTIONS_APK_URL
  });
});
app.get(["/downloads/maya-special-rice.apk", "/api/v1/public/download-apk"], async (_req, res) => {
  const localApk = findLocalApkFile();
  if (localApk) {
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="${ANDROID_APK_FILENAME}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(localApk.path);
    return;
  }
  try {
    await ensureServerInitialized();
  } catch (err) {
    res.status(503).json({ error: err.message || "Database initializing" });
    return;
  }
  const company = await db.prepare("SELECT apk_download_url FROM company_settings WHERE id = 1").get();
  const externalUrl = String(company?.apk_download_url || "").trim();
  if (externalUrl && isSafeApkDownloadUrl(externalUrl)) {
    res.redirect(302, externalUrl);
    return;
  }
  res.status(404).json({
    error: "Android APK file is not uploaded yet. Ask an administrator to upload Maya-Special-Rice.apk or set an APK download URL in Company Settings."
  });
});
app.post(
  "/api/v1/admin/upload-apk",
  authenticate,
  express.raw({
    type: ["application/vnd.android.package-archive", "application/octet-stream", "application/zip"],
    limit: "80mb"
  }),
  async (req, res) => {
    const roleCode = req.user?.role_code;
    const canManage = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("employees.manage");
    if (!canManage) {
      res.status(403).json({ error: "Only Mill Owner or Manager can upload Android APK builds" });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length < 1024) {
      res.status(400).json({ error: "Invalid or empty APK file payload" });
      return;
    }
    const buf = req.body;
    const hasZipMagic = buf[0] === 80 && buf[1] === 75 && buf[2] === 3 && buf[3] === 4;
    if (!hasZipMagic) {
      res.status(400).json({ error: "Invalid .apk file signature. Please upload a compiled Android .apk package." });
      return;
    }
    const destPath = getWritableApkPath();
    const dataDir = path2.dirname(destPath);
    if (!fs2.existsSync(dataDir)) {
      fs2.mkdirSync(dataDir, { recursive: true });
    }
    const tmpPath = path2.resolve(dataDir, `maya-special-rice.apk.tmp-${Date.now()}`);
    if (!tmpPath.startsWith(dataDir + path2.sep)) {
      res.status(500).json({ error: "Invalid temporary file path" });
      return;
    }
    fs2.writeFileSync(tmpPath, buf);
    fs2.renameSync(tmpPath, destPath);
    const stat = fs2.statSync(destPath);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "ANDROID_APK_UPLOADED",
      entityType: "SYSTEM",
      entityId: "maya-special-rice.apk",
      afterObj: { file_size_bytes: stat.size },
      ipAddress: req.ip
    });
    res.json({
      uploaded: true,
      file_name: ANDROID_APK_FILENAME,
      file_size_bytes: stat.size,
      download_url: "/downloads/maya-special-rice.apk",
      updated_at: stat.mtime.toISOString()
    });
  }
);
app.delete("/api/v1/admin/upload-apk", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const canManage = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("employees.manage");
  if (!canManage) {
    res.status(403).json({ error: "Only Mill Owner or Manager can remove uploaded Android APK builds" });
    return;
  }
  const destPath = getWritableApkPath();
  let removed = false;
  if (fs2.existsSync(destPath)) {
    fs2.unlinkSync(destPath);
    removed = true;
  }
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "ANDROID_APK_REMOVED",
    entityType: "SYSTEM",
    entityId: "maya-special-rice.apk",
    afterObj: { removed },
    ipAddress: req.ip
  });
  res.json({ removed });
});
app.get("/api/v1/speed-probe", async (req, res) => {
  const reqBytes = Number(req.query.bytes ?? 131072);
  const byteLen = Number.isFinite(reqBytes) ? Math.max(0, Math.min(1048576, Math.round(reqBytes))) : 131072;
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Length", String(byteLen));
  if (byteLen === 0) {
    res.status(200).end();
    return;
  }
  res.status(200).send(SPEED_PROBE_BUFFER.subarray(0, byteLen));
});
async function isAdminSetupRequired() {
  if ((process.env.ADMIN_EMAIL || "").trim() || (process.env.ADMIN_PASSWORD || "").trim()) {
    return false;
  }
  if (isMongooseConnected()) {
    return isAdminSetupRequiredMongo();
  }
  const claimed = await db.prepare("SELECT meta_value FROM app_meta WHERE meta_key = 'admin_setup_claimed'").get();
  if (claimed?.meta_value === "1") return false;
  const empCount = Number((await db.prepare("SELECT COUNT(*) as c FROM employees").get()).c);
  if (empCount === 0) return true;
  const emp1 = await db.prepare("SELECT id, email, password_hash, last_login_at FROM employees WHERE id = 1").get();
  return Boolean(
    emp1 && emp1.email === "admin@gmail.com" && !emp1.last_login_at && bcrypt3.compareSync("admin", emp1.password_hash)
  );
}
async function markAdminSetupClaimed() {
  if (isMongooseConnected()) {
    await markAdminSetupClaimedMongo();
  }
  await db.prepare("INSERT OR REPLACE INTO app_meta (meta_key, meta_value) VALUES ('admin_setup_claimed', '1')").run();
}
app.get("/api/v1/auth/setup-status", async (_req, res) => {
  try {
    const setup_required = await isAdminSetupRequired();
    res.json({ setup_required });
  } catch (err) {
    console.error("setup-status error:", err);
    res.status(500).json({ error: err.message || "Failed to check setup status" });
  }
});
app.post("/api/v1/auth/setup-admin", async (req, res) => {
  const allowed = await isAdminSetupRequired();
  if (!allowed) {
    res.status(403).json({ error: "Admin account is already configured. Please sign in." });
    return;
  }
  const { full_name, email, password } = req.body;
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password.trim()) {
    res.status(400).json({ error: "Admin email and password are required" });
    return;
  }
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: "Please enter a valid email address" });
    return;
  }
  const cleanPassword = password.trim();
  if (cleanPassword.length < 6) {
    res.status(400).json({ error: "Password must be at least 6 characters" });
    return;
  }
  const cleanName = typeof full_name === "string" && full_name.trim() ? full_name.trim() : "Admin";
  const passwordHash = bcrypt3.hashSync(cleanPassword, 10);
  const nowStr = formatUtcDateTime();
  try {
    if (isMongooseConnected()) {
      const saved = await claimAdminSetupMongo({
        full_name: cleanName,
        email: cleanEmail,
        password_hash: passwordHash
      });
      await db.prepare(
        "INSERT OR REPLACE INTO employees (id, employee_code, full_name, email, phone, password_hash, role_id, is_active, last_login_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        saved.id,
        saved.employee_code,
        saved.full_name,
        saved.email,
        saved.phone,
        saved.password_hash,
        saved.role_id,
        saved.is_active,
        saved.last_login_at,
        saved.created_at
      );
      await db.prepare("INSERT OR REPLACE INTO app_meta (meta_key, meta_value) VALUES ('admin_setup_claimed', '1')").run();
    } else {
      const existing1 = await db.prepare("SELECT id FROM employees WHERE id = 1").get();
      if (existing1) {
        await db.prepare("UPDATE employees SET full_name = ?, email = ?, password_hash = ?, role_id = 1, is_active = 1, last_login_at = ? WHERE id = 1").run(cleanName, cleanEmail, passwordHash, nowStr);
      } else {
        await db.prepare(
          "INSERT INTO employees (id, employee_code, full_name, email, phone, password_hash, role_id, is_active, last_login_at) VALUES (1, ?, ?, ?, ?, ?, 1, 1, ?)"
        ).run("EMP-001", cleanName, cleanEmail, "+880 1711-000000", passwordHash, nowStr);
      }
      await markAdminSetupClaimed();
    }
    const user = await getEmployeeWithPermissions(1);
    const token = jwt.sign({ sub: user.id, role: user.role_code }, JWT_SECRET, { expiresIn: "24h" });
    await writeAuditLog({
      employeeId: user.id,
      employeeName: user.full_name,
      action: "ADMIN_SETUP_CLAIMED",
      entityType: "EMPLOYEE",
      entityId: user.employee_code,
      afterObj: { full_name: user.full_name, email: user.email },
      ipAddress: req.ip,
      deviceType: req.headers["x-client-type"] || "WEB_PWA"
    });
    res.status(201).json({ token, user });
  } catch (err) {
    const msg = err.message;
    if (msg.startsWith("ALREADY_CLAIMED:")) {
      res.status(403).json({ error: msg.replace("ALREADY_CLAIMED:", "") });
      return;
    }
    res.status(400).json({ error: msg });
  }
});
app.post("/api/v1/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
      res.status(400).json({ error: "Email and password are required" });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const useMongoose = isMongooseConnected();
    const emp = useMongoose ? await findEmployeeByEmailMongo(cleanEmail) : await db.prepare("SELECT id, password_hash, is_active FROM employees WHERE email = ?").get(cleanEmail);
    if (!emp || !emp.is_active || !bcrypt3.compareSync(password, emp.password_hash)) {
      res.status(401).json({ error: "Invalid employee credentials" });
      return;
    }
    const nowStr = formatUtcDateTime();
    if (useMongoose) {
      await updateEmployeeLastLoginMongo(emp.id, nowStr);
      await db.prepare("UPDATE employees SET last_login_at = ? WHERE id = ?").run(nowStr, emp.id);
    } else {
      await db.prepare("UPDATE employees SET last_login_at = datetime('now') WHERE id = ?").run(emp.id);
    }
    await markAdminSetupClaimed();
    const user = await getEmployeeWithPermissions(emp.id);
    if (!user) {
      res.status(401).json({ error: "Employee account is inactive or missing" });
      return;
    }
    const token = jwt.sign({ sub: user.id, role: user.role_code }, JWT_SECRET, { expiresIn: "24h" });
    await writeAuditLog({
      employeeId: user.id,
      employeeName: user.full_name,
      action: "LOGIN",
      entityType: "EMPLOYEE",
      entityId: user.employee_code,
      ipAddress: req.ip,
      deviceType: req.headers["x-client-type"] || "WEB_PWA"
    }).catch((auditErr) => {
      console.error("LOGIN audit log warning:", auditErr);
    });
    res.json({ token, user });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: err.message || "Login failed due to server error" });
  }
});
app.get("/api/v1/auth/me", authenticate, async (req, res) => {
  res.json({ user: req.user });
});
app.post("/api/v1/auth/change-password", authenticate, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (typeof current_password !== "string" || typeof new_password !== "string" || !current_password || !new_password) {
    res.status(400).json({ error: "Current password and new password are required" });
    return;
  }
  const cleanNew = new_password.trim();
  if (cleanNew.length < 6) {
    res.status(400).json({ error: "New password must be at least 6 characters" });
    return;
  }
  const useMongoose = isMongooseConnected();
  const emp = useMongoose ? await findEmployeeByIdMongo(req.user.id) : await db.prepare("SELECT id, employee_code, password_hash, is_active FROM employees WHERE id = ?").get(req.user.id);
  if (!emp || !emp.is_active) {
    res.status(404).json({ error: "Employee account not found or inactive" });
    return;
  }
  if (!bcrypt3.compareSync(current_password, emp.password_hash)) {
    res.status(401).json({ error: "Current password is incorrect" });
    return;
  }
  const nextHash = bcrypt3.hashSync(cleanNew, 10);
  if (useMongoose) {
    await updateEmployeePasswordMongo(emp.id, nextHash);
  }
  await db.prepare("UPDATE employees SET password_hash = ? WHERE id = ?").run(nextHash, emp.id);
  await markAdminSetupClaimed();
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "CHANGE_PASSWORD",
    entityType: "EMPLOYEE",
    entityId: emp.employee_code,
    ipAddress: req.ip,
    deviceType: req.headers["x-client-type"] || "WEB_PWA"
  });
  res.json({ status: "ok" });
});
app.get("/api/v1/dashboard", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const lots = await db.prepare(
    `SELECT l.*, i.category, i.name as item_name
       FROM inventory_lots l
       JOIN items i ON i.id = l.item_id
       WHERE l.remaining_qty_kg > 0 OR COALESCE(l.weight_pending, 0) = 1`
  ).all();
  let paddyKg = 0;
  let riceKg = 0;
  let bypKg = 0;
  let valuation = 0;
  const whStats = /* @__PURE__ */ new Map();
  for (const lot of lots) {
    const qty = Number(lot.remaining_qty_kg || 0);
    const val = physicalOnly ? 0 : Number(lot.weight_pending || 0) === 1 ? Number(lot.pending_cost_total || 0) : qty * Number(lot.unit_cost_per_kg || 0);
    valuation += val;
    if (lot.category === "PADDY") paddyKg += qty;
    else if (lot.category === "HEAD_RICE") riceKg += qty;
    else bypKg += qty;
    const cur = whStats.get(lot.warehouse_id) ?? { qty: 0, val: 0 };
    cur.qty += qty;
    cur.val += val;
    whStats.set(lot.warehouse_id, cur);
  }
  const warehouses = await db.prepare("SELECT * FROM warehouses WHERE is_active = 1").all();
  const warehouseUtilization = warehouses.map((w) => {
    const s = whStats.get(w.id) ?? { qty: 0, val: 0 };
    return {
      ...w,
      current_stock_kg: Number(s.qty.toFixed(2)),
      valuation: physicalOnly ? 0 : Number(s.val.toFixed(2))
    };
  });
  const purAgg = await db.prepare("SELECT COALESCE(SUM(total_payable), 0) as total, COALESCE(SUM(discrepancy_flagged), 0) as flagged FROM paddy_purchases").get();
  const riceSalesAgg = physicalOnly ? { rev: 0, cogs: 0 } : await db.prepare(
    "SELECT COALESCE(SUM(total_amount - COALESCE(returned_amount, 0)), 0) as rev, COALESCE(SUM(total_cogs), 0) as cogs FROM sales_invoices"
  ).get();
  const paddySalesAgg = physicalOnly ? { rev: 0, cogs: 0 } : await db.prepare(
    "SELECT COALESCE(SUM(total_amount - COALESCE(returned_amount, 0)), 0) as rev, COALESCE(SUM(cogs_amount), 0) as cogs FROM paddy_sales"
  ).get();
  const cashBankAgg = physicalOnly ? { bal: 0 } : await db.prepare("SELECT COALESCE(SUM(balance), 0) as bal FROM accounts WHERE account_code IN ('1001', '1002')").get();
  const batchAgg = physicalOnly ? { siddho_batches: 0, atap_batches: 0, avg_yield: 0, total_milled: 0 } : await db.prepare(
    `SELECT
            SUM(CASE WHEN process_type = 'PARBOILED_SIDDHO' THEN 1 ELSE 0 END) as siddho_batches,
            SUM(CASE WHEN process_type = 'RAW_ATAP' THEN 1 ELSE 0 END) as atap_batches,
            COALESCE(AVG(head_rice_yield_pct), 0) as avg_yield,
            COALESCE(SUM(input_paddy_qty_kg), 0) as total_milled
           FROM production_batches`
  ).get();
  const recentPurchasesRaw = await db.prepare(
    `SELECT p.*, pt.name as supplier_name, w.name as warehouse_name, i.name as item_name
       FROM paddy_purchases p
       JOIN parties pt ON pt.id = p.supplier_id
       JOIN warehouses w ON w.id = p.warehouse_id
       JOIN items i ON i.id = p.item_id
       ORDER BY p.id DESC LIMIT 5`
  ).all();
  const recentPurchases = physicalOnly ? recentPurchasesRaw.map((p) => sanitizePurchaseForPhysical(p)) : recentPurchasesRaw;
  const recentBatches = physicalOnly ? [] : await db.prepare(
    `SELECT b.*, i.name as paddy_item_name, w.name as source_warehouse_name,
                  cs.net_head_rice_cost, cs.cost_per_kg_head_rice
           FROM production_batches b
           JOIN items i ON i.id = b.paddy_item_id
           JOIN warehouses w ON w.id = b.source_warehouse_id
           LEFT JOIN production_cost_sheets cs ON cs.batch_id = b.id
           ORDER BY b.id DESC LIMIT 5`
  ).all();
  const recentSales = physicalOnly ? [] : await db.prepare(
    `SELECT s.*, pt.name as customer_name
           FROM sales_invoices s
           JOIN parties pt ON pt.id = s.customer_id
           ORDER BY s.id DESC LIMIT 5`
  ).all();
  const rawPurAgg = await db.prepare(
    `SELECT COALESCE(SUM(received_weight_kg), 0) as total_kg,
              COALESCE(SUM(bag_count), 0) as total_bags
       FROM paddy_purchases
       WHERE COALESCE(paddy_condition, 'RAW_WET') != 'DRIED'`
  ).get();
  const rawRemAgg = await db.prepare(
    `SELECT COALESCE(SUM(l.remaining_qty_kg), 0) as rem_kg,
              COALESCE(SUM(l.remaining_bags), 0) as rem_bags
       FROM inventory_lots l
       JOIN paddy_purchases p ON p.id = l.source_id AND l.source_type = 'PADDY_PURCHASE'
       WHERE COALESCE(p.paddy_condition, 'RAW_WET') != 'DRIED' AND l.remaining_qty_kg > 0.0001`
  ).get();
  const dryingRows = await db.prepare(
    `SELECT d.id, d.drying_no, d.drying_method, d.input_qty_kg, d.input_bags,
              d.output_qty_kg, d.output_bags, d.dispatched_bags, d.moisture_loss_kg,
              d.initial_moisture_pct, d.final_moisture_pct, d.weight_pending, d.status,
              d.created_at, i.name as item_name, wd.name as dest_warehouse_name,
              pp.purchase_no
       FROM paddy_drying_batches d
       JOIN items i ON i.id = d.item_id
       JOIN warehouses wd ON wd.id = d.dest_warehouse_id
       LEFT JOIN paddy_purchases pp ON pp.id = d.purchase_id
       ORDER BY d.created_at DESC, d.id DESC`
  ).all();
  let completedDryingCount = 0;
  let pendingDryingCount = 0;
  let totalDryRawInputKg = 0;
  let totalDryRawInputBags = 0;
  let weighedDryInputKg = 0;
  let totalDriedOutputKg = 0;
  let totalDriedOutputBags = 0;
  let pendingDryInputKg = 0;
  let pendingDryBags = 0;
  let totalDryVolumeLostKg = 0;
  let moistureDropSum = 0;
  let moistureDropCount = 0;
  const methodStatsMap = /* @__PURE__ */ new Map();
  for (const d of dryingRows) {
    const inKg = Number(d.input_qty_kg || 0);
    const inBags = Number(d.input_bags || 0);
    const outKg = Number(d.output_qty_kg || 0);
    const outBags = Number(d.output_bags || 0);
    const dispBags = Number(d.dispatched_bags || 0);
    const isPending = d.status === "PENDING_WEIGHT" || Number(d.weight_pending || 0) === 1;
    const method = String(d.drying_method || "MECHANICAL_DRYER");
    totalDryRawInputKg += inKg;
    totalDryRawInputBags += inBags;
    totalDriedOutputBags += outBags;
    const mStat = methodStatsMap.get(method) || {
      batch_count: 0,
      input_kg: 0,
      weighed_input_kg: 0,
      output_kg: 0,
      lost_kg: 0,
      pending_kg: 0
    };
    mStat.batch_count += 1;
    mStat.input_kg += inKg;
    if (outKg > 0) {
      const lossKg = Math.max(0, Number(d.moisture_loss_kg ?? inKg - outKg));
      weighedDryInputKg += inKg;
      totalDriedOutputKg += outKg;
      totalDryVolumeLostKg += lossKg;
      mStat.weighed_input_kg += inKg;
      mStat.output_kg += outKg;
      mStat.lost_kg += lossKg;
      const initMc = Number(d.initial_moisture_pct || 0);
      const finalMc = Number(d.final_moisture_pct || 0);
      if (initMc > 0 && finalMc >= 0 && initMc >= finalMc) {
        moistureDropSum += initMc - finalMc;
        moistureDropCount += 1;
      }
    }
    if (isPending) {
      pendingDryingCount += 1;
      if (outKg <= 0) {
        pendingDryInputKg += inKg;
        mStat.pending_kg += inKg;
      }
      pendingDryBags += Math.max(0, outBags - dispBags);
    } else {
      completedDryingCount += 1;
    }
    methodStatsMap.set(method, mStat);
  }
  const dryingEfficiencyPct = weighedDryInputKg > 0 ? totalDriedOutputKg / weighedDryInputKg * 100 : 0;
  const dryingLossPct = weighedDryInputKg > 0 ? totalDryVolumeLostKg / weighedDryInputKg * 100 : 0;
  const avgMoistureDropPct = moistureDropCount > 0 ? moistureDropSum / moistureDropCount : 0;
  const byMethod = Array.from(methodStatsMap.entries()).map(([method, s]) => ({
    method,
    batch_count: s.batch_count,
    input_kg: Number(s.input_kg.toFixed(2)),
    weighed_input_kg: Number(s.weighed_input_kg.toFixed(2)),
    output_kg: Number(s.output_kg.toFixed(2)),
    lost_kg: Number(s.lost_kg.toFixed(2)),
    pending_kg: Number(s.pending_kg.toFixed(2)),
    efficiency_pct: s.weighed_input_kg > 0 ? Number((s.output_kg / s.weighed_input_kg * 100).toFixed(1)) : 0
  }));
  const recentDrying = dryingRows.slice(0, 6).map((d) => {
    const inKg = Number(d.input_qty_kg || 0);
    const outKg = Number(d.output_qty_kg || 0);
    const lossKg = outKg > 0 ? Math.max(0, Number(d.moisture_loss_kg ?? inKg - outKg)) : 0;
    const effPct = inKg > 0 && outKg > 0 ? Number((outKg / inKg * 100).toFixed(1)) : 0;
    return {
      id: Number(d.id),
      drying_no: String(d.drying_no),
      drying_method: String(d.drying_method),
      item_name: String(d.item_name || ""),
      dest_warehouse_name: String(d.dest_warehouse_name || ""),
      purchase_no: d.purchase_no ? String(d.purchase_no) : null,
      input_qty_kg: Number(inKg.toFixed(2)),
      input_bags: Number(d.input_bags || 0),
      output_qty_kg: Number(outKg.toFixed(2)),
      output_bags: Number(d.output_bags || 0),
      moisture_loss_kg: Number(lossKg.toFixed(2)),
      initial_moisture_pct: Number(d.initial_moisture_pct || 0),
      final_moisture_pct: Number(d.final_moisture_pct || 0),
      efficiency_pct: effPct,
      status: String(d.status || "COMPLETED"),
      created_at: String(d.created_at || "")
    };
  });
  const totalRev = Number(riceSalesAgg.rev) + Number(paddySalesAgg.rev);
  const totalCogs = Number(riceSalesAgg.cogs) + Number(paddySalesAgg.cogs);
  res.json({
    kpis: {
      total_paddy_stock_kg: Number(paddyKg.toFixed(2)),
      total_rice_stock_kg: Number(riceKg.toFixed(2)),
      total_byproduct_stock_kg: Number(bypKg.toFixed(2)),
      inventory_valuation: physicalOnly ? 0 : Number(valuation.toFixed(2)),
      monthly_purchases: physicalOnly ? 0 : Number(purAgg.total.toFixed(2)),
      monthly_sales: physicalOnly ? 0 : Number(totalRev.toFixed(2)),
      monthly_gross_profit: physicalOnly ? 0 : Number((totalRev - totalCogs).toFixed(2)),
      flagged_weight_discrepancies: Number(purAgg.flagged),
      cash_and_bank_balance: physicalOnly ? 0 : Number(cashBankAgg.bal.toFixed(2))
    },
    warehouse_utilization: warehouseUtilization,
    production_summary: {
      siddho_batches: Number(batchAgg.siddho_batches || 0),
      atap_batches: Number(batchAgg.atap_batches || 0),
      avg_head_rice_yield_pct: Number((batchAgg.avg_yield || 0).toFixed(2)),
      total_paddy_milled_kg: Number((batchAgg.total_milled || 0).toFixed(2))
    },
    drying_summary: {
      total_raw_purchased_kg: Number(Number(rawPurAgg.total_kg || 0).toFixed(2)),
      total_raw_purchased_bags: Number(rawPurAgg.total_bags || 0),
      total_raw_remaining_kg: Number(Number(rawRemAgg.rem_kg || 0).toFixed(2)),
      total_raw_remaining_bags: Number(rawRemAgg.rem_bags || 0),
      total_drying_batches: dryingRows.length,
      completed_drying_batches: completedDryingCount,
      pending_drying_batches: pendingDryingCount,
      total_raw_input_kg: Number(totalDryRawInputKg.toFixed(2)),
      total_raw_input_bags: totalDryRawInputBags,
      weighed_input_kg: Number(weighedDryInputKg.toFixed(2)),
      total_dried_output_kg: Number(totalDriedOutputKg.toFixed(2)),
      total_dried_output_bags: totalDriedOutputBags,
      pending_weight_input_kg: Number(pendingDryInputKg.toFixed(2)),
      pending_weight_bags: pendingDryBags,
      total_volume_lost_kg: Number(totalDryVolumeLostKg.toFixed(2)),
      drying_efficiency_pct: Number(dryingEfficiencyPct.toFixed(1)),
      loss_pct: Number(dryingLossPct.toFixed(1)),
      avg_moisture_drop_pct: Number(avgMoistureDropPct.toFixed(1)),
      by_method: byMethod,
      recent_drying: recentDrying
    },
    recent_purchases: recentPurchases,
    recent_batches: recentBatches,
    recent_sales: recentSales
  });
});
var ENRICHED_PARTIES_SQL = `
  SELECT pt.*,
    COALESCE((SELECT SUM(pp.total_payable - COALESCE(pp.returned_amount, 0)) FROM paddy_purchases pp WHERE pp.supplier_id = pt.id), 0) as total_purchased,
    COALESCE((SELECT SUM(si.total_amount - COALESCE(si.returned_amount, 0)) FROM sales_invoices si WHERE si.customer_id = pt.id), 0)
      + COALESCE((SELECT SUM(ps.total_amount - COALESCE(ps.returned_amount, 0)) FROM paddy_sales ps WHERE ps.customer_id = pt.id), 0) as total_sold,
    COALESCE((SELECT SUM(pay.amount) FROM payments pay WHERE pay.party_id = pt.id AND pay.direction = 'PAYMENT'), 0)
      + COALESCE((SELECT SUM(pp.paid_amount) FROM paddy_purchases pp WHERE pp.supplier_id = pt.id), 0) as total_paid_out,
    COALESCE((SELECT SUM(pay.amount) FROM payments pay WHERE pay.party_id = pt.id AND pay.direction = 'RECEIPT'), 0)
      + COALESCE((SELECT SUM(si.paid_amount) FROM sales_invoices si WHERE si.customer_id = pt.id), 0)
      + COALESCE((SELECT SUM(ps.paid_amount) FROM paddy_sales ps WHERE ps.customer_id = pt.id), 0) as total_received_in,
    COALESCE((SELECT SUM(CASE WHEN (pp.total_payable - COALESCE(pp.returned_amount, 0)) - pp.paid_amount > 0 THEN (pp.total_payable - COALESCE(pp.returned_amount, 0)) - pp.paid_amount ELSE 0 END) FROM paddy_purchases pp WHERE pp.supplier_id = pt.id AND pp.payment_status != 'PAID'), 0) as open_purchase_due,
    COALESCE((SELECT SUM(CASE WHEN (si.total_amount - COALESCE(si.returned_amount, 0)) - si.paid_amount > 0 THEN (si.total_amount - COALESCE(si.returned_amount, 0)) - si.paid_amount ELSE 0 END) FROM sales_invoices si WHERE si.customer_id = pt.id AND si.payment_status != 'PAID'), 0)
      + COALESCE((SELECT SUM(CASE WHEN (ps.total_amount - COALESCE(ps.returned_amount, 0)) - ps.paid_amount > 0 THEN (ps.total_amount - COALESCE(ps.returned_amount, 0)) - ps.paid_amount ELSE 0 END) FROM paddy_sales ps WHERE ps.customer_id = pt.id AND ps.payment_status != 'PAID'), 0) as open_sales_due
  FROM parties pt
`;
app.get("/api/v1/master", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const warehouses = await db.prepare(
    `SELECT w.*, COALESCE((SELECT SUM(l.remaining_qty_kg) FROM inventory_lots l WHERE l.warehouse_id = w.id), 0) as current_stock_kg
       FROM warehouses w ORDER BY w.id ASC`
  ).all();
  const units = await db.prepare(
    `SELECT u.*, (SELECT COUNT(*) FROM items i WHERE i.unit = u.code) as product_count
       FROM product_units u ORDER BY u.id ASC`
  ).all();
  const categories = await db.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM items i WHERE i.category = c.code) as product_count
       FROM product_categories c ORDER BY c.id ASC`
  ).all();
  const itemsRaw = await db.prepare("SELECT * FROM items ORDER BY id ASC").all();
  const items = physicalOnly ? itemsRaw.map((i) => ({ ...i, default_rate: 0 })) : itemsRaw;
  const partiesRaw = await db.prepare(`${ENRICHED_PARTIES_SQL} ORDER BY pt.name ASC`).all();
  const parties = physicalOnly ? partiesRaw.filter((p) => p.party_type === "SUPPLIER" || p.party_type === "BOTH").map((p) => ({
    ...p,
    credit_limit: 0,
    opening_balance: 0,
    current_balance: 0,
    total_purchased: 0,
    total_sold: 0,
    total_paid_out: 0,
    total_received_in: 0,
    open_purchase_due: 0,
    open_sales_due: 0
  })) : partiesRaw;
  const accounts = physicalOnly ? [] : await db.prepare("SELECT * FROM accounts ORDER BY account_code ASC").all();
  const roles = await db.prepare("SELECT * FROM roles ORDER BY id ASC").all();
  const company_settings = await db.prepare("SELECT * FROM company_settings WHERE id = 1").get();
  res.json({ warehouses, units, categories, items, parties, accounts, roles, company_settings });
});
app.get("/api/v1/company-settings", async (_req, res) => {
  res.set("Cache-Control", "private, max-age=30, stale-while-revalidate=120");
  const company = await db.prepare("SELECT * FROM company_settings WHERE id = 1").get();
  res.json({ company });
});
app.put("/api/v1/company-settings", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const canManage = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("employees.manage");
  if (!canManage) {
    return res.status(403).json({ error: "Only Mill Owner or Manager can customize company profile settings" });
  }
  const body = req.body;
  const nameEn = String(body.company_name_en || "").trim();
  const nameBn = String(body.company_name_bn || "").trim() || nameEn;
  if (!nameEn && !nameBn) {
    return res.status(400).json({ error: "Company name is required" });
  }
  const logoDataUrl = typeof body.logo_data_url === "string" ? body.logo_data_url.trim() : "";
  if (logoDataUrl) {
    if (logoDataUrl.length > 8e5) {
      return res.status(400).json({ error: "Logo image is too large (max ~600 KB)" });
    }
    if (!/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);(base64,|charset=utf-8,)/i.test(logoDataUrl)) {
      return res.status(400).json({ error: "Invalid logo image format. Please upload PNG, JPG, WebP, GIF, or SVG." });
    }
  }
  const apkDownloadUrl = typeof body.apk_download_url === "string" ? body.apk_download_url.trim() : "";
  if (apkDownloadUrl && !isSafeApkDownloadUrl(apkDownloadUrl)) {
    return res.status(400).json({
      error: "Invalid APK download URL. Must start with https://, http://, or /downloads/"
    });
  }
  const existing = await db.prepare("SELECT * FROM company_settings WHERE id = 1").get();
  const shortCode = String(body.short_code || "").trim().toUpperCase().slice(0, 4) || nameEn.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "SG";
  if (existing) {
    await db.prepare(
      `UPDATE company_settings SET
           company_name_en = ?,
           company_name_bn = ?,
           short_code = ?,
           tagline_en = ?,
           tagline_bn = ?,
           address_en = ?,
           address_bn = ?,
           phone = ?,
           email = ?,
           tax_id = ?,
           logo_data_url = ?,
           apk_download_url = ?,
           updated_at = datetime('now')
         WHERE id = 1`
    ).run(
      nameEn || nameBn,
      nameBn || nameEn,
      shortCode,
      String(body.tagline_en || "").trim(),
      String(body.tagline_bn || "").trim(),
      String(body.address_en || "").trim(),
      String(body.address_bn || "").trim(),
      String(body.phone || "").trim(),
      String(body.email || "").trim(),
      String(body.tax_id || "").trim(),
      logoDataUrl,
      apkDownloadUrl
    );
  } else {
    await db.prepare(
      `INSERT INTO company_settings (id, company_name_en, company_name_bn, short_code, tagline_en, tagline_bn, address_en, address_bn, phone, email, tax_id, logo_data_url, apk_download_url, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).run(
      nameEn || nameBn,
      nameBn || nameEn,
      shortCode,
      String(body.tagline_en || "").trim(),
      String(body.tagline_bn || "").trim(),
      String(body.address_en || "").trim(),
      String(body.address_bn || "").trim(),
      String(body.phone || "").trim(),
      String(body.email || "").trim(),
      String(body.tax_id || "").trim(),
      logoDataUrl,
      apkDownloadUrl
    );
  }
  const updated = await db.prepare("SELECT * FROM company_settings WHERE id = 1").get();
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "COMPANY_SETTINGS_UPDATED",
    entityType: "COMPANY_SETTINGS",
    entityId: "1",
    beforeObj: existing,
    afterObj: updated
  });
  res.json({ company: updated });
});
app.get("/api/v1/sms/status", authenticate, async (_req, res) => {
  const cfg = await getSmsGatewayStoredConfig();
  res.json({
    configured: Boolean(cfg.enabled && cfg.provider !== "NONE"),
    auto_on_paddy_purchase: Boolean(cfg.auto_on_paddy_purchase),
    auto_on_paddy_price: Boolean(cfg.auto_on_paddy_price),
    provider: cfg.provider,
    lang_mode: cfg.lang_mode
  });
});
app.get("/api/v1/sms/settings", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const canManage = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("employees.manage");
  if (!canManage) {
    res.status(403).json({ error: "Only Mill Owner or Manager can access SMS gateway configuration" });
    return;
  }
  const cfg = await getSmsGatewayStoredConfig();
  const logs = await db.prepare("SELECT * FROM sms_logs ORDER BY id DESC LIMIT 50").all();
  res.json({ settings: maskSmsConfig(cfg), logs });
});
app.put("/api/v1/sms/settings", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const canManage = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("employees.manage");
  if (!canManage) {
    res.status(403).json({ error: "Only Mill Owner or Manager can update SMS gateway settings" });
    return;
  }
  try {
    const saved = await saveSmsGatewayConfig(req.body || {});
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "SMS_SETTINGS_UPDATED",
      entityType: "SMS_SETTINGS",
      entityId: "1",
      afterObj: saved
    });
    res.json({ settings: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/sms/test", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const canManage = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("employees.manage");
  if (!canManage) {
    res.status(403).json({ error: "Only Mill Owner or Manager can send test SMS" });
    return;
  }
  const { phone, message } = req.body;
  try {
    const result = await sendTestSmsMessage({
      phone: String(phone || ""),
      message: typeof message === "string" ? message : void 0,
      employeeId: req.user.id
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/sms/paddy-purchase/:id", authenticate, requirePermission("paddy.purchase.create"), async (req, res) => {
  const purchaseId = Number(req.params.id);
  const { phone, lang, channel, message_body } = req.body || {};
  const purchase = await db.prepare(
    `SELECT p.*, pt.name as supplier_name, pt.phone as supplier_phone, w.name as warehouse_name, i.name as item_name
       FROM paddy_purchases p
       JOIN parties pt ON pt.id = p.supplier_id
       JOIN warehouses w ON w.id = p.warehouse_id
       JOIN items i ON i.id = p.item_id
       WHERE p.id = ?`
  ).get(purchaseId);
  if (!purchase) {
    res.status(404).json({ error: "Paddy purchase not found" });
    return;
  }
  const safePurchase = isPhysicalOnlyUser(req.user) ? sanitizePurchaseForPhysical(purchase) : purchase;
  if (channel === "MANUAL_WHATSAPP" || channel === "MANUAL_SMS") {
    await recordSmsLog({
      entityType: "PADDY_PURCHASE",
      entityId: purchaseId,
      entityCode: String(safePurchase.purchase_no || ""),
      partyId: Number(safePurchase.supplier_id || 0) || null,
      partyName: String(safePurchase.supplier_name || ""),
      phone: String(phone || safePurchase.supplier_phone || ""),
      provider: channel,
      messageBody: String(message_body || "").slice(0, 1e3),
      status: channel,
      providerResponse: "Launched from client app",
      createdBy: req.user.id
    });
    res.json({ status: channel });
    return;
  }
  const result = await dispatchPaddyPurchaseSms({
    purchase: safePurchase,
    employeeId: req.user.id,
    forceManualSend: true,
    overridePhone: typeof phone === "string" ? phone : void 0,
    overrideLang: lang === "en" ? "en" : "bn",
    triggerType: "MANUAL"
  });
  res.json(result);
});
app.post("/api/v1/warehouses", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const { code, name, warehouse_type, location, capacity_kg, is_active } = req.body;
  if (!code || !name || !warehouse_type) {
    res.status(400).json({ error: "Warehouse code, name, and type are required" });
    return;
  }
  try {
    const activeVal = is_active === void 0 ? 1 : is_active ? 1 : 0;
    const info = await db.prepare("INSERT INTO warehouses (code, name, warehouse_type, location, capacity_kg, manager_employee_id, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)").run(code.trim().toUpperCase(), name.trim(), warehouse_type, location || "", Number(capacity_kg || 0), req.user.id, activeVal);
    const wh = await db.prepare("SELECT *, 0 as current_stock_kg FROM warehouses WHERE id = ?").get(info.lastInsertRowid);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "CREATE_WAREHOUSE",
      entityType: "WAREHOUSE",
      entityId: String(info.lastInsertRowid),
      afterObj: wh
    });
    res.status(201).json({ warehouse: wh });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/warehouses/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM warehouses WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Warehouse not found" });
    return;
  }
  const { code, name, warehouse_type, location, capacity_kg, is_active } = req.body;
  if (!code?.trim() || !name?.trim() || !warehouse_type) {
    res.status(400).json({ error: "Warehouse code, name, and type are required" });
    return;
  }
  try {
    const activeVal = is_active === void 0 ? existing.is_active : is_active ? 1 : 0;
    await db.prepare(
      "UPDATE warehouses SET code = ?, name = ?, warehouse_type = ?, location = ?, capacity_kg = ?, is_active = ? WHERE id = ?"
    ).run(code.trim().toUpperCase(), name.trim(), warehouse_type, location || "", Number(capacity_kg || 0), activeVal, id);
    const updated = await db.prepare(
      `SELECT w.*, COALESCE((SELECT SUM(l.remaining_qty_kg) FROM inventory_lots l WHERE l.warehouse_id = w.id), 0) as current_stock_kg
         FROM warehouses w WHERE w.id = ?`
    ).get(id);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "UPDATE_WAREHOUSE",
      entityType: "WAREHOUSE",
      entityId: String(id),
      beforeObj: existing,
      afterObj: updated
    });
    res.json({ warehouse: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.patch("/api/v1/warehouses/:id/status", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM warehouses WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Warehouse not found" });
    return;
  }
  const body = req.body;
  const nextActive = body.is_active !== void 0 ? body.is_active ? 1 : 0 : existing.is_active ? 0 : 1;
  await db.prepare("UPDATE warehouses SET is_active = ? WHERE id = ?").run(nextActive, id);
  const updated = await db.prepare("SELECT * FROM warehouses WHERE id = ?").get(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: nextActive ? "ACTIVATE_WAREHOUSE" : "DEACTIVATE_WAREHOUSE",
    entityType: "WAREHOUSE",
    entityId: existing.code,
    beforeObj: { is_active: existing.is_active },
    afterObj: { is_active: nextActive }
  });
  res.json({ warehouse: updated });
});
app.delete("/api/v1/warehouses/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM warehouses WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Warehouse not found" });
    return;
  }
  const lotCount = (await db.prepare("SELECT COUNT(*) as c FROM inventory_lots WHERE warehouse_id = ?").get(id)).c;
  const purCount = (await db.prepare("SELECT COUNT(*) as c FROM paddy_purchases WHERE warehouse_id = ?").get(id)).c;
  const trfCount = (await db.prepare("SELECT COUNT(*) as c FROM stock_transfers WHERE from_warehouse_id = ? OR to_warehouse_id = ?").get(id, id)).c;
  const prodCount = (await db.prepare("SELECT COUNT(*) as c FROM production_batches WHERE source_warehouse_id = ?").get(id)).c;
  const saleCount = (await db.prepare("SELECT COUNT(*) as c FROM sales_invoice_items WHERE warehouse_id = ?").get(id)).c;
  if (lotCount + purCount + trfCount + prodCount + saleCount > 0) {
    res.status(409).json({
      error: `Cannot delete godown "${existing.name}" because it has stock lots or historical transactions. Set it Inactive instead.`
    });
    return;
  }
  await db.prepare("DELETE FROM warehouses WHERE id = ?").run(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "DELETE_WAREHOUSE",
    entityType: "WAREHOUSE",
    entityId: existing.code,
    beforeObj: existing
  });
  res.json({ deleted: true, id });
});
app.post("/api/v1/items", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const { sku, name, category, process_grade, unit, bag_weight_kg, costing_method, default_rate, is_active } = req.body;
  if (!sku?.trim() || !name?.trim() || !category || !process_grade) {
    res.status(400).json({ error: "SKU, product name, category, and process grade are required" });
    return;
  }
  try {
    const activeVal = is_active === void 0 ? 1 : is_active ? 1 : 0;
    const catCode = category.trim().toUpperCase();
    const unitCode = (unit || "KG").trim().toUpperCase();
    const existingCat = await db.prepare("SELECT id FROM product_categories WHERE UPPER(code) = ?").get(catCode);
    if (!existingCat) {
      const groupType = process_grade === "RAW_PADDY" || catCode === "PADDY" || catCode === "RAW_PADDY" ? "RAW_MATERIAL" : process_grade === "BY_PRODUCT" || ["BROKEN_RICE", "BRAN", "HUSK"].includes(catCode) ? "BY_PRODUCT" : "FINISHED_GOOD";
      const defaultCatNames = {
        PADDY: "Raw Paddy",
        RAW_PADDY: "Raw Paddy",
        HEAD_RICE: "Head Rice",
        BROKEN_RICE: "Broken Rice (Khud)",
        BRAN: "Rice Bran (Kura)",
        HUSK: "Paddy Husk (Tush)"
      };
      await db.prepare(
        `INSERT INTO product_categories (code, name, group_type, default_costing_method, description, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      ).run(catCode, defaultCatNames[catCode] || catCode, groupType, costing_method || "FIFO", "Auto-created with product");
    }
    const existingUnit = await db.prepare("SELECT id FROM product_units WHERE UPPER(code) = ?").get(unitCode);
    if (!existingUnit) {
      const defaultUnits = {
        KG: { name: "Kilogram", symbol: "kg", baseKg: 1 },
        BAG50: { name: "50 kg Bag", symbol: "bag", baseKg: 50 },
        QTL: { name: "Quintal (100 kg)", symbol: "qtl", baseKg: 100 },
        MT: { name: "Metric Ton (1000 kg)", symbol: "MT", baseKg: 1e3 }
      };
      const uDef = defaultUnits[unitCode] || { name: unitCode, symbol: unitCode.toLowerCase(), baseKg: Number(bag_weight_kg || 1) };
      await db.prepare(
        `INSERT INTO product_units (code, name, symbol, base_weight_kg, description, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      ).run(unitCode, uDef.name, uDef.symbol, uDef.baseKg, "Auto-created with product");
    }
    const info = await db.prepare(
      `INSERT INTO items (sku, name, category, process_grade, unit, bag_weight_kg, costing_method, default_rate, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sku.trim().toUpperCase(),
      name.trim(),
      catCode,
      process_grade,
      unitCode,
      Number(bag_weight_kg || 50),
      costing_method || "FIFO",
      Number(default_rate || 0),
      activeVal
    );
    const item = await db.prepare("SELECT * FROM items WHERE id = ?").get(info.lastInsertRowid);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "CREATE_PRODUCT",
      entityType: "ITEM",
      entityId: sku.trim().toUpperCase(),
      afterObj: item
    });
    res.status(201).json({ item });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/items/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM items WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  const { sku, name, category, process_grade, unit, bag_weight_kg, costing_method, default_rate, is_active } = req.body;
  if (!sku?.trim() || !name?.trim() || !category || !process_grade) {
    res.status(400).json({ error: "SKU, product name, category, and process grade are required" });
    return;
  }
  try {
    const activeVal = is_active === void 0 ? existing.is_active : is_active ? 1 : 0;
    await db.prepare(
      `UPDATE items
       SET sku = ?, name = ?, category = ?, process_grade = ?, unit = ?, bag_weight_kg = ?, costing_method = ?, default_rate = ?, is_active = ?
       WHERE id = ?`
    ).run(
      sku.trim().toUpperCase(),
      name.trim(),
      category,
      process_grade,
      (unit || "KG").trim().toUpperCase(),
      Number(bag_weight_kg || 50),
      costing_method || "FIFO",
      Number(default_rate || 0),
      activeVal,
      id
    );
    const updated = await db.prepare("SELECT * FROM items WHERE id = ?").get(id);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "UPDATE_PRODUCT",
      entityType: "ITEM",
      entityId: sku.trim().toUpperCase(),
      beforeObj: existing,
      afterObj: updated
    });
    res.json({ item: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.patch("/api/v1/items/:id/status", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM items WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  const body = req.body;
  const nextActive = body.is_active !== void 0 ? body.is_active ? 1 : 0 : existing.is_active ? 0 : 1;
  await db.prepare("UPDATE items SET is_active = ? WHERE id = ?").run(nextActive, id);
  const updated = await db.prepare("SELECT * FROM items WHERE id = ?").get(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: nextActive ? "ACTIVATE_PRODUCT" : "DEACTIVATE_PRODUCT",
    entityType: "ITEM",
    entityId: existing.sku,
    beforeObj: { is_active: existing.is_active },
    afterObj: { is_active: nextActive }
  });
  res.json({ item: updated });
});
app.delete("/api/v1/items/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM items WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  const lotCount = (await db.prepare("SELECT COUNT(*) as c FROM inventory_lots WHERE item_id = ?").get(id)).c;
  const purCount = (await db.prepare("SELECT COUNT(*) as c FROM paddy_purchases WHERE item_id = ?").get(id)).c;
  const prodCount = (await db.prepare("SELECT COUNT(*) as c FROM production_batches WHERE paddy_item_id = ?").get(id)).c;
  const saleCount = (await db.prepare("SELECT COUNT(*) as c FROM sales_invoice_items WHERE item_id = ?").get(id)).c;
  const pSaleCount = (await db.prepare("SELECT COUNT(*) as c FROM paddy_sales WHERE item_id = ?").get(id)).c;
  if (lotCount + purCount + prodCount + saleCount + pSaleCount > 0) {
    res.status(409).json({
      error: `Cannot delete product "${existing.name}" because it has stock lots or historical transactions. Set it Inactive instead.`
    });
    return;
  }
  await db.prepare("DELETE FROM items WHERE id = ?").run(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "DELETE_PRODUCT",
    entityType: "ITEM",
    entityId: existing.sku,
    beforeObj: existing
  });
  res.json({ deleted: true, id });
});
app.get("/api/v1/product-units", authenticate, async (_req, res) => {
  res.set("Cache-Control", "private, max-age=30, stale-while-revalidate=120");
  const units = await db.prepare(
    `SELECT u.*, (SELECT COUNT(*) FROM items i WHERE i.unit = u.code) as product_count
       FROM product_units u ORDER BY u.id ASC`
  ).all();
  res.json({ units });
});
app.post("/api/v1/product-units", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const { code, name, symbol, base_weight_kg, description, is_active } = req.body;
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: "Unit code and name are required" });
    return;
  }
  const baseWeight = Number(base_weight_kg ?? 1);
  if (isNaN(baseWeight) || baseWeight <= 0) {
    res.status(400).json({ error: "Base weight equivalent (kg) must be greater than zero" });
    return;
  }
  try {
    const cleanCode = code.trim().toUpperCase();
    const activeVal = is_active === void 0 ? 1 : is_active ? 1 : 0;
    const info = await db.prepare(
      `INSERT INTO product_units (code, name, symbol, base_weight_kg, description, is_active)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(cleanCode, name.trim(), (symbol || cleanCode.toLowerCase()).trim(), baseWeight, description || "", activeVal);
    const unit = await db.prepare("SELECT *, 0 as product_count FROM product_units WHERE id = ?").get(info.lastInsertRowid);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "CREATE_PRODUCT_UNIT",
      entityType: "PRODUCT_UNIT",
      entityId: cleanCode,
      afterObj: unit
    });
    res.status(201).json({ unit });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/product-units/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM product_units WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product unit not found" });
    return;
  }
  const { code, name, symbol, base_weight_kg, description, is_active } = req.body;
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: "Unit code and name are required" });
    return;
  }
  const baseWeight = Number(base_weight_kg ?? 1);
  if (isNaN(baseWeight) || baseWeight <= 0) {
    res.status(400).json({ error: "Base weight equivalent (kg) must be greater than zero" });
    return;
  }
  try {
    const cleanCode = code.trim().toUpperCase();
    const activeVal = is_active === void 0 ? existing.is_active : is_active ? 1 : 0;
    const updated = await db.transaction(async () => {
      await db.prepare(
        `UPDATE product_units SET code = ?, name = ?, symbol = ?, base_weight_kg = ?, description = ?, is_active = ? WHERE id = ?`
      ).run(cleanCode, name.trim(), (symbol || cleanCode.toLowerCase()).trim(), baseWeight, description || "", activeVal, id);
      if (existing.code !== cleanCode) {
        await db.prepare("UPDATE items SET unit = ? WHERE unit = ?").run(cleanCode, existing.code);
      }
      return await db.prepare(
        `SELECT u.*, (SELECT COUNT(*) FROM items i WHERE i.unit = u.code) as product_count
           FROM product_units u WHERE u.id = ?`
      ).get(id);
    })();
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "UPDATE_PRODUCT_UNIT",
      entityType: "PRODUCT_UNIT",
      entityId: cleanCode,
      beforeObj: existing,
      afterObj: updated
    });
    res.json({ unit: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.patch("/api/v1/product-units/:id/status", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM product_units WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product unit not found" });
    return;
  }
  const body = req.body;
  const nextActive = body.is_active !== void 0 ? body.is_active ? 1 : 0 : existing.is_active ? 0 : 1;
  await db.prepare("UPDATE product_units SET is_active = ? WHERE id = ?").run(nextActive, id);
  const updated = await db.prepare("SELECT * FROM product_units WHERE id = ?").get(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: nextActive ? "ACTIVATE_PRODUCT_UNIT" : "DEACTIVATE_PRODUCT_UNIT",
    entityType: "PRODUCT_UNIT",
    entityId: existing.code,
    beforeObj: { is_active: existing.is_active },
    afterObj: { is_active: nextActive }
  });
  res.json({ unit: updated });
});
app.delete("/api/v1/product-units/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM product_units WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product unit not found" });
    return;
  }
  const refCount = (await db.prepare("SELECT COUNT(*) as c FROM items WHERE unit = ?").get(existing.code)).c;
  if (refCount > 0) {
    res.status(409).json({
      error: `Cannot delete unit "${existing.name}" because ${refCount} product(s) currently use it. Set it Inactive instead.`
    });
    return;
  }
  await db.prepare("DELETE FROM product_units WHERE id = ?").run(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "DELETE_PRODUCT_UNIT",
    entityType: "PRODUCT_UNIT",
    entityId: existing.code,
    beforeObj: existing
  });
  res.json({ deleted: true, id });
});
app.get("/api/v1/product-categories", authenticate, async (_req, res) => {
  res.set("Cache-Control", "private, max-age=30, stale-while-revalidate=120");
  const categories = await db.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM items i WHERE i.category = c.code) as product_count
       FROM product_categories c ORDER BY c.id ASC`
  ).all();
  res.json({ categories });
});
app.post("/api/v1/product-categories", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const { code, name, group_type, default_costing_method, description, is_active } = req.body;
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: "Category code and name are required" });
    return;
  }
  try {
    const cleanCode = code.trim().toUpperCase().replace(/\s+/g, "_");
    const activeVal = is_active === void 0 ? 1 : is_active ? 1 : 0;
    const info = await db.prepare(
      `INSERT INTO product_categories (code, name, group_type, default_costing_method, description, is_active)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      cleanCode,
      name.trim(),
      group_type || "FINISHED_GOOD",
      default_costing_method || "FIFO",
      description || "",
      activeVal
    );
    const category = await db.prepare("SELECT *, 0 as product_count FROM product_categories WHERE id = ?").get(info.lastInsertRowid);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "CREATE_PRODUCT_CATEGORY",
      entityType: "PRODUCT_CATEGORY",
      entityId: cleanCode,
      afterObj: category
    });
    res.status(201).json({ category });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/product-categories/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM product_categories WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product category not found" });
    return;
  }
  const { code, name, group_type, default_costing_method, description, is_active } = req.body;
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: "Category code and name are required" });
    return;
  }
  try {
    const cleanCode = code.trim().toUpperCase().replace(/\s+/g, "_");
    const activeVal = is_active === void 0 ? existing.is_active : is_active ? 1 : 0;
    const updated = await db.transaction(async () => {
      await db.prepare(
        `UPDATE product_categories
         SET code = ?, name = ?, group_type = ?, default_costing_method = ?, description = ?, is_active = ?
         WHERE id = ?`
      ).run(
        cleanCode,
        name.trim(),
        group_type || "FINISHED_GOOD",
        default_costing_method || "FIFO",
        description || "",
        activeVal,
        id
      );
      if (existing.code !== cleanCode) {
        await db.prepare("UPDATE items SET category = ? WHERE category = ?").run(cleanCode, existing.code);
      }
      return await db.prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM items i WHERE i.category = c.code) as product_count
           FROM product_categories c WHERE c.id = ?`
      ).get(id);
    })();
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "UPDATE_PRODUCT_CATEGORY",
      entityType: "PRODUCT_CATEGORY",
      entityId: cleanCode,
      beforeObj: existing,
      afterObj: updated
    });
    res.json({ category: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.patch("/api/v1/product-categories/:id/status", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM product_categories WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product category not found" });
    return;
  }
  const body = req.body;
  const nextActive = body.is_active !== void 0 ? body.is_active ? 1 : 0 : existing.is_active ? 0 : 1;
  await db.prepare("UPDATE product_categories SET is_active = ? WHERE id = ?").run(nextActive, id);
  const updated = await db.prepare("SELECT * FROM product_categories WHERE id = ?").get(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: nextActive ? "ACTIVATE_PRODUCT_CATEGORY" : "DEACTIVATE_PRODUCT_CATEGORY",
    entityType: "PRODUCT_CATEGORY",
    entityId: existing.code,
    beforeObj: { is_active: existing.is_active },
    afterObj: { is_active: nextActive }
  });
  res.json({ category: updated });
});
app.delete("/api/v1/product-categories/:id", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM product_categories WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Product category not found" });
    return;
  }
  const refCount = (await db.prepare("SELECT COUNT(*) as c FROM items WHERE category = ?").get(existing.code)).c;
  if (refCount > 0) {
    res.status(409).json({
      error: `Cannot delete category "${existing.name}" because ${refCount} product(s) belong to it. Set it Inactive instead.`
    });
    return;
  }
  await db.prepare("DELETE FROM product_categories WHERE id = ?").run(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "DELETE_PRODUCT_CATEGORY",
    entityType: "PRODUCT_CATEGORY",
    entityId: existing.code,
    beforeObj: existing
  });
  res.json({ deleted: true, id });
});
function resolveSignedOpeningBalance(amount, balanceMode, partyType) {
  const amt = Math.max(0, Number(amount || 0));
  if (amt === 0) return 0;
  if (balanceMode === "CUSTOMER_DUE" || balanceMode === "SUPPLIER_ADVANCE" || balanceMode === "RECEIVABLE") return amt;
  if (balanceMode === "SUPPLIER_DUE" || balanceMode === "CUSTOMER_ADVANCE" || balanceMode === "PAYABLE") return -amt;
  if (balanceMode === "DUE") return partyType === "SUPPLIER" ? -amt : amt;
  if (balanceMode === "ADVANCE") return partyType === "CUSTOMER" ? -amt : amt;
  return Number(amount || 0);
}
app.get("/api/v1/parties", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const partiesRaw = await db.prepare(`${ENRICHED_PARTIES_SQL} ORDER BY pt.name ASC`).all();
  const parties = physicalOnly ? partiesRaw.filter((p) => p.party_type === "SUPPLIER" || p.party_type === "BOTH").map((p) => ({
    ...p,
    credit_limit: 0,
    opening_balance: 0,
    current_balance: 0,
    total_purchased: 0,
    total_sold: 0,
    total_paid_out: 0,
    total_received_in: 0,
    open_purchase_due: 0,
    open_sales_due: 0
  })) : partiesRaw;
  res.json({ parties });
});
app.post("/api/v1/parties", authenticate, requirePermission("parties.manage"), async (req, res) => {
  const {
    party_type,
    name,
    contact_person,
    phone,
    email,
    tax_id,
    address,
    credit_limit,
    opening_balance,
    opening_balance_type,
    is_active
  } = req.body;
  if (!party_type || !name?.trim()) {
    res.status(400).json({ error: "Party type and name are required" });
    return;
  }
  const signedOpening = resolveSignedOpeningBalance(opening_balance, opening_balance_type, party_type);
  const activeVal = is_active === void 0 ? 1 : is_active ? 1 : 0;
  const prefix = party_type === "SUPPLIER" ? "SUP" : party_type === "CUSTOMER" ? "CUS" : "BTH";
  const seqRow = await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM parties").get();
  let seq = Number(seqRow?.next_id ?? seqRow?.nextId ?? 1);
  if (!Number.isFinite(seq) || seq < 1) seq = 1;
  let partyCode = `${prefix}-${String(seq).padStart(3, "0")}`;
  let info = null;
  for (let attempt = 0; attempt < 25; attempt++) {
    partyCode = `${prefix}-${String(seq + attempt).padStart(3, "0")}`;
    const exists = await db.prepare("SELECT id FROM parties WHERE party_code = ?").get(partyCode);
    if (exists) continue;
    try {
      info = await db.prepare(
        `INSERT INTO parties (party_code, party_type, name, contact_person, phone, email, tax_id, address, credit_limit, opening_balance, current_balance, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        partyCode,
        party_type,
        name.trim(),
        contact_person || "",
        phone || "",
        email || "",
        tax_id || "",
        address || "",
        Number(credit_limit || 0),
        signedOpening,
        signedOpening,
        activeVal
      );
      break;
    } catch (err) {
      const msg = err.message || "";
      if (msg.includes("parties_party_code_key") || msg.toLowerCase().includes("unique")) {
        continue;
      }
      res.status(500).json({ error: msg || "Failed to save party" });
      return;
    }
  }
  if (!info) {
    res.status(500).json({ error: "Could not generate a unique party code. Please retry." });
    return;
  }
  const party = await db.prepare(`${ENRICHED_PARTIES_SQL} WHERE pt.id = ?`).get(info.lastInsertRowid);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "CREATE_PARTY",
    entityType: "PARTY",
    entityId: partyCode,
    afterObj: party
  });
  res.status(201).json({ party });
});
app.post("/api/v1/parties/import", authenticate, requirePermission("parties.manage"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ error: "Invalid request payload" });
    return;
  }
  const rawDefaultType = typeof body.default_party_type === "string" ? body.default_party_type.trim().toUpperCase() : "CUSTOMER";
  const defaultPartyType = rawDefaultType === "SUPPLIER" || rawDefaultType === "BOTH" ? rawDefaultType : "CUSTOMER";
  const skipDuplicates = body.skip_duplicates !== false;
  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    res.status(400).json({ error: "At least one CSV row is required" });
    return;
  }
  if (body.rows.length > 500) {
    res.status(400).json({ error: "Maximum 500 rows can be imported at once. Please split larger files." });
    return;
  }
  const asSafeStr = (val, maxLen = 160) => {
    if (typeof val === "string") return val.trim().slice(0, maxLen);
    if (typeof val === "number" && Number.isFinite(val)) return String(val).slice(0, maxLen);
    return "";
  };
  const normalizePhone = (phone) => phone.replace(/[^\d+]/g, "");
  const normalizePartyType = (val) => {
    const raw = asSafeStr(val, 40);
    const upper = raw.toUpperCase();
    if (upper === "CUSTOMER" || upper === "CUST" || raw.includes("\u0995\u09BE\u09B8\u09CD\u099F\u09AE\u09BE\u09B0") || raw.includes("\u0997\u09CD\u09B0\u09BE\u09B9\u0995")) {
      return "CUSTOMER";
    }
    if (upper === "SUPPLIER" || upper === "SUPP" || upper === "VENDOR" || raw.includes("\u09B8\u09BE\u09AA\u09CD\u09B2\u09BE\u09AF\u09BC\u09BE\u09B0") || raw.includes("\u09B8\u09B0\u09AC\u09B0\u09BE\u09B9\u0995\u09BE\u09B0\u09C0")) {
      return "SUPPLIER";
    }
    if (upper === "BOTH" || raw.includes("\u0989\u09AD\u09AF\u09BC")) {
      return "BOTH";
    }
    return defaultPartyType;
  };
  const normalizeOpeningMode = (val, rawAmt) => {
    if (rawAmt === 0) return "NONE";
    const raw = asSafeStr(val, 40);
    const upper = raw.toUpperCase();
    if (upper === "NONE" || upper === "ZERO" || raw.includes("\u09A8\u09C7\u0987") || raw.includes("\u09B6\u09C2\u09A8\u09CD\u09AF")) return "NONE";
    if (upper === "CUSTOMER_DUE" || upper === "SUPPLIER_DUE" || upper === "DUE" || raw.includes("\u09AC\u0995\u09C7\u09AF\u09BC\u09BE")) return "DUE";
    if (upper === "CUSTOMER_ADVANCE" || upper === "SUPPLIER_ADVANCE" || upper === "ADVANCE" || raw.includes("\u0985\u0997\u09CD\u09B0\u09BF\u09AE")) return "ADVANCE";
    return "DUE";
  };
  const existingParties = await db.prepare("SELECT id, party_type, name, phone FROM parties").all();
  const seenExactKeys = /* @__PURE__ */ new Set();
  const seenNameOnlyKeys = /* @__PURE__ */ new Set();
  for (const ep of existingParties) {
    const epName = (ep.name || "").trim().toLowerCase();
    const epPhone = normalizePhone(ep.phone || "");
    const epType = (ep.party_type || "").toUpperCase();
    if (epName) {
      seenNameOnlyKeys.add(`${epType}|${epName}`);
      seenExactKeys.add(`${epType}|${epName}|${epPhone}`);
    }
  }
  const createdIds = [];
  const skippedRows = [];
  const errorRows = [];
  const rawRows = body.rows;
  await db.transaction(async () => {
    const seqRow = await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM parties").get();
    let nextId = Number(seqRow?.next_id ?? seqRow?.nextId ?? 1);
    if (!Number.isFinite(nextId) || nextId < 1) nextId = 1;
    for (let i = 0; i < rawRows.length; i++) {
      const rawRow = rawRows[i];
      if (!rawRow || typeof rawRow !== "object" || Array.isArray(rawRow)) {
        errorRows.push({ rowNumber: i + 2, name: "", reason: "Invalid row structure" });
        continue;
      }
      const r = rawRow;
      const rowNumber = typeof r.rowNumber === "number" && Number.isFinite(r.rowNumber) ? r.rowNumber : i + 2;
      const name = asSafeStr(r.name, 160);
      if (!name) {
        errorRows.push({ rowNumber, name: "", reason: "Name is required" });
        continue;
      }
      const partyType = normalizePartyType(r.party_type);
      const contactPerson = asSafeStr(r.contact_person, 120);
      const phone = asSafeStr(r.phone, 40);
      const email = asSafeStr(r.email, 160);
      const taxId = asSafeStr(r.tax_id, 64);
      const address = asSafeStr(r.address, 280);
      const creditLimitNum = typeof r.credit_limit === "number" || typeof r.credit_limit === "string" ? Number(r.credit_limit) : 0;
      const creditLimit = Number.isFinite(creditLimitNum) ? Math.max(0, creditLimitNum) : 0;
      const rawOpeningNum = typeof r.opening_balance === "number" || typeof r.opening_balance === "string" ? Number(r.opening_balance) : 0;
      if (!Number.isFinite(rawOpeningNum)) {
        errorRows.push({ rowNumber, name, reason: "Invalid opening balance number" });
        continue;
      }
      const openingMode = normalizeOpeningMode(r.opening_balance_type, rawOpeningNum);
      const signedOpening = openingMode === "NONE" ? 0 : resolveSignedOpeningBalance(Math.abs(rawOpeningNum), openingMode, partyType);
      const activeVal = r.is_active === false || r.is_active === 0 || String(r.is_active).toUpperCase() === "INACTIVE" ? 0 : 1;
      const cleanPhone = normalizePhone(phone);
      const exactKey = `${partyType}|${name.toLowerCase()}|${cleanPhone}`;
      const nameOnlyKey = `${partyType}|${name.toLowerCase()}`;
      if (skipDuplicates && (seenExactKeys.has(exactKey) || !cleanPhone && seenNameOnlyKeys.has(nameOnlyKey))) {
        skippedRows.push({ rowNumber, name, reason: "Duplicate party already exists" });
        continue;
      }
      const prefix = partyType === "SUPPLIER" ? "SUP" : partyType === "CUSTOMER" ? "CUS" : "BTH";
      const partyCode = `${prefix}-${String(nextId).padStart(3, "0")}`;
      nextId += 1;
      const info = await db.prepare(
        `INSERT INTO parties (party_code, party_type, name, contact_person, phone, email, tax_id, address, credit_limit, opening_balance, current_balance, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        partyCode,
        partyType,
        name,
        contactPerson,
        phone,
        email,
        taxId,
        address,
        creditLimit,
        signedOpening,
        signedOpening,
        activeVal
      );
      createdIds.push(info.lastInsertRowid);
      seenNameOnlyKeys.add(nameOnlyKey);
      seenExactKeys.add(exactKey);
    }
  });
  if (createdIds.length > 0) {
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "BULK_IMPORT_PARTIES",
      entityType: "PARTY",
      entityId: `${defaultPartyType}_BATCH`,
      afterObj: {
        created_count: createdIds.length,
        skipped_count: skippedRows.length,
        error_count: errorRows.length
      }
    });
  }
  res.status(201).json({
    created_count: createdIds.length,
    skipped_count: skippedRows.length,
    error_count: errorRows.length,
    skipped_rows: skippedRows.slice(0, 50),
    errors: errorRows.slice(0, 50)
  });
});
app.put("/api/v1/parties/:id", authenticate, requirePermission("parties.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM parties WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Party not found" });
    return;
  }
  const {
    party_type,
    name,
    contact_person,
    phone,
    email,
    tax_id,
    address,
    credit_limit,
    opening_balance,
    opening_balance_type,
    is_active
  } = req.body;
  if (!name?.trim() || !party_type) {
    res.status(400).json({ error: "Party type and name are required" });
    return;
  }
  const nextOpening = opening_balance !== void 0 ? resolveSignedOpeningBalance(opening_balance, opening_balance_type, party_type) : Number(existing.opening_balance);
  const openingDelta = Number((nextOpening - Number(existing.opening_balance)).toFixed(2));
  const nextCurrent = Number((Number(existing.current_balance) + openingDelta).toFixed(2));
  const activeVal = is_active === void 0 ? existing.is_active : is_active ? 1 : 0;
  await db.prepare(
    `UPDATE parties
     SET party_type = ?, name = ?, contact_person = ?, phone = ?, email = ?, tax_id = ?, address = ?, credit_limit = ?, opening_balance = ?, current_balance = ?, is_active = ?
     WHERE id = ?`
  ).run(
    party_type,
    name.trim(),
    contact_person || "",
    phone || "",
    email || "",
    tax_id || "",
    address || "",
    Number(credit_limit || 0),
    nextOpening,
    nextCurrent,
    activeVal,
    id
  );
  const updated = await db.prepare(`${ENRICHED_PARTIES_SQL} WHERE pt.id = ?`).get(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "UPDATE_PARTY",
    entityType: "PARTY",
    entityId: existing.party_code,
    beforeObj: existing,
    afterObj: updated
  });
  res.json({ party: updated });
});
app.patch("/api/v1/parties/:id/status", authenticate, requirePermission("parties.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM parties WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Party not found" });
    return;
  }
  const body = req.body;
  const nextActive = body.is_active !== void 0 ? body.is_active ? 1 : 0 : existing.is_active ? 0 : 1;
  await db.prepare("UPDATE parties SET is_active = ? WHERE id = ?").run(nextActive, id);
  const updated = await db.prepare(`${ENRICHED_PARTIES_SQL} WHERE pt.id = ?`).get(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: nextActive ? "ACTIVATE_PARTY" : "DEACTIVATE_PARTY",
    entityType: "PARTY",
    entityId: existing.party_code,
    beforeObj: { is_active: existing.is_active },
    afterObj: { is_active: nextActive }
  });
  res.json({ party: updated });
});
app.delete("/api/v1/parties/:id", authenticate, requirePermission("parties.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM parties WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Party not found" });
    return;
  }
  const purCount = (await db.prepare("SELECT COUNT(*) as c FROM paddy_purchases WHERE supplier_id = ?").get(id)).c;
  const invCount = (await db.prepare("SELECT COUNT(*) as c FROM sales_invoices WHERE customer_id = ?").get(id)).c;
  const pSaleCount = (await db.prepare("SELECT COUNT(*) as c FROM paddy_sales WHERE customer_id = ?").get(id)).c;
  const payCount = (await db.prepare("SELECT COUNT(*) as c FROM payments WHERE party_id = ?").get(id)).c;
  if (purCount + invCount + pSaleCount + payCount > 0) {
    res.status(409).json({
      error: `Cannot delete "${existing.name}" because it has historical purchases, sales, or payments. Set it Inactive instead.`
    });
    return;
  }
  await db.prepare("DELETE FROM parties WHERE id = ?").run(id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "DELETE_PARTY",
    entityType: "PARTY",
    entityId: existing.party_code,
    beforeObj: existing
  });
  res.json({ deleted: true, id });
});
app.get("/api/v1/parties/:id/ledger", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const id = Number(req.params.id);
  const party = await db.prepare(`${ENRICHED_PARTIES_SQL} WHERE pt.id = ?`).get(id);
  if (!party) {
    res.status(404).json({ error: "Party not found" });
    return;
  }
  const purchases = await db.prepare(
    `SELECT pp.id, pp.purchase_no, pp.total_payable, COALESCE(pp.returned_amount, 0) as returned_amount, pp.paid_amount, pp.payment_status, pp.payment_weight_kg, pp.created_at, i.name as item_name
       FROM paddy_purchases pp JOIN items i ON i.id = pp.item_id WHERE pp.supplier_id = ? ORDER BY pp.created_at ASC, pp.id ASC`
  ).all(id);
  const invoices = await db.prepare(
    `SELECT id, invoice_no, total_amount, COALESCE(returned_amount, 0) as returned_amount, paid_amount, payment_status, vehicle_no, created_at
       FROM sales_invoices WHERE customer_id = ? ORDER BY created_at ASC, id ASC`
  ).all(id);
  const paddySales = await db.prepare(
    `SELECT ps.id, ps.sale_no, ps.total_amount, COALESCE(ps.returned_amount, 0) as returned_amount, ps.paid_amount, ps.payment_status, ps.qty_kg, ps.created_at, i.name as item_name
       FROM paddy_sales ps JOIN items i ON i.id = ps.item_id WHERE ps.customer_id = ? ORDER BY ps.created_at ASC, ps.id ASC`
  ).all(id);
  const purchaseReturns = await db.prepare(
    `SELECT r.return_no, r.return_qty_kg, r.return_amount, r.refund_mode, r.reason, r.created_at, pp.purchase_no
       FROM paddy_purchase_returns r
       JOIN paddy_purchases pp ON pp.id = r.purchase_id
       WHERE r.supplier_id = ? ORDER BY r.created_at ASC, r.id ASC`
  ).all(id);
  const salesReturns = await db.prepare(
    `SELECT r.return_no, r.return_type, r.total_qty_kg as return_qty_kg, r.return_amount, r.refund_mode, r.reason, r.created_at, si.invoice_no
       FROM sales_returns r
       JOIN sales_invoices si ON si.id = r.invoice_id
       WHERE r.customer_id = ? ORDER BY r.created_at ASC, r.id ASC`
  ).all(id);
  const paddySaleReturns = await db.prepare(
    `SELECT r.return_no, r.return_type, r.return_qty_kg, r.return_amount, r.refund_mode, r.reason, r.created_at, ps.sale_no
       FROM paddy_sale_returns r
       JOIN paddy_sales ps ON ps.id = r.sale_id
       WHERE r.customer_id = ? ORDER BY r.created_at ASC, r.id ASC`
  ).all(id);
  const payments = await db.prepare(
    `SELECT pay.*, a.name as account_name
       FROM payments pay JOIN accounts a ON a.id = pay.account_id
       WHERE pay.party_id = ? ORDER BY pay.created_at ASC, pay.id ASC`
  ).all(id);
  const rawEvents = [];
  for (const pp of purchases) {
    rawEvents.push({
      date: pp.created_at,
      sortOrder: 1,
      entry_type: "PADDY_PURCHASE",
      ref_no: pp.purchase_no,
      description: `Paddy Purchase: ${pp.item_name} (${pp.payment_weight_kg.toLocaleString()} kg)${pp.paid_amount > 0 ? ` \xB7 Initial Paid \u09F3${pp.paid_amount.toLocaleString()}` : ""}`,
      debit_receivable: Number(pp.paid_amount || 0),
      credit_payable: Number(pp.total_payable || 0)
    });
  }
  for (const pr of purchaseReturns) {
    if (pr.refund_mode === "ADJUST_PAYABLE") {
      rawEvents.push({
        date: pr.created_at,
        sortOrder: 1.5,
        entry_type: "PADDY_PURCHASE_RETURN",
        ref_no: pr.return_no,
        description: `Paddy Purchase Return (${pr.purchase_no})${pr.return_qty_kg > 0 ? ` \xB7 ${pr.return_qty_kg} kg` : ""}${pr.reason ? ` \xB7 ${pr.reason}` : ""}`,
        debit_receivable: Number(pr.return_amount || 0),
        credit_payable: 0
      });
    }
  }
  for (const si of invoices) {
    rawEvents.push({
      date: si.created_at,
      sortOrder: 2,
      entry_type: "SALES_INVOICE",
      ref_no: si.invoice_no,
      description: `Rice & By-Product Sales Invoice${si.vehicle_no ? ` (${si.vehicle_no})` : ""}${si.paid_amount > 0 ? ` \xB7 Initial Recd \u09F3${si.paid_amount.toLocaleString()}` : ""}`,
      debit_receivable: Number(si.total_amount || 0),
      credit_payable: Number(si.paid_amount || 0)
    });
  }
  for (const ps of paddySales) {
    rawEvents.push({
      date: ps.created_at,
      sortOrder: 3,
      entry_type: "PADDY_SALE",
      ref_no: ps.sale_no,
      description: `Direct Paddy Sale: ${ps.item_name} (${ps.qty_kg.toLocaleString()} kg)`,
      debit_receivable: Number(ps.total_amount || 0),
      credit_payable: Number(ps.paid_amount || 0)
    });
  }
  for (const sr of salesReturns) {
    if (sr.refund_mode === "ADJUST_RECEIVABLE") {
      rawEvents.push({
        date: sr.created_at,
        sortOrder: 3.4,
        entry_type: "SALES_RETURN",
        ref_no: sr.return_no,
        description: `Sales Return (${sr.invoice_no})${sr.return_qty_kg > 0 ? ` \xB7 ${sr.return_qty_kg} kg` : " \xB7 Bill Adjustment"}${sr.reason ? ` \xB7 ${sr.reason}` : ""}`,
        debit_receivable: 0,
        credit_payable: Number(sr.return_amount || 0)
      });
    }
  }
  for (const psr of paddySaleReturns) {
    if (psr.refund_mode === "ADJUST_RECEIVABLE") {
      rawEvents.push({
        date: psr.created_at,
        sortOrder: 3.5,
        entry_type: "PADDY_SALE_RETURN",
        ref_no: psr.return_no,
        description: `Direct Paddy Sale Return (${psr.sale_no})${psr.return_qty_kg > 0 ? ` \xB7 ${psr.return_qty_kg} kg` : " \xB7 Bill Adjustment"}${psr.reason ? ` \xB7 ${psr.reason}` : ""}`,
        debit_receivable: 0,
        credit_payable: Number(psr.return_amount || 0)
      });
    }
  }
  for (const pay of payments) {
    const isReceipt = pay.direction === "RECEIPT";
    rawEvents.push({
      date: pay.created_at,
      sortOrder: 4,
      entry_type: "PAYMENT",
      ref_no: pay.payment_no,
      description: `${pay.voucher_type || pay.direction} via ${pay.account_name} (${pay.payment_mode})${pay.settled_ref_no ? ` \xB7 Ref: ${pay.settled_ref_no}` : ""}${pay.notes ? ` \xB7 ${pay.notes}` : ""}`,
      debit_receivable: isReceipt ? 0 : Number(pay.amount),
      credit_payable: isReceipt ? Number(pay.amount) : 0,
      voucher_type: pay.voucher_type,
      payment_mode: pay.payment_mode
    });
  }
  rawEvents.sort((a, b) => a.date.localeCompare(b.date) || a.sortOrder - b.sortOrder);
  let running = Number(party.opening_balance || 0);
  const entries = [];
  if (running !== 0) {
    entries.push({
      date: "Opening",
      entry_type: "OPENING",
      ref_no: "OPEN-BAL",
      description: running > 0 ? "Opening Receivable / Supplier Advance" : "Opening Payable / Customer Advance",
      debit_receivable: running > 0 ? running : 0,
      credit_payable: running < 0 ? Math.abs(running) : 0,
      running_balance: running
    });
  }
  for (const ev of rawEvents) {
    running = Number((running + ev.debit_receivable - ev.credit_payable).toFixed(2));
    entries.push({
      date: ev.date,
      entry_type: ev.entry_type,
      ref_no: ev.ref_no,
      description: ev.description,
      debit_receivable: ev.debit_receivable,
      credit_payable: ev.credit_payable,
      running_balance: running,
      voucher_type: ev.voucher_type,
      payment_mode: ev.payment_mode
    });
  }
  const openBills = [
    ...purchases.filter((p) => p.payment_status !== "PAID" && p.total_payable - Number(p.returned_amount || 0) - p.paid_amount > 0.01).map((p) => {
      const netTotal = Number((p.total_payable - Number(p.returned_amount || 0)).toFixed(2));
      return {
        bill_type: "PADDY_PURCHASE",
        bill_id: p.id,
        bill_no: p.purchase_no,
        date: p.created_at,
        total_amount: netTotal,
        paid_amount: p.paid_amount,
        due_amount: Number((netTotal - p.paid_amount).toFixed(2)),
        payment_status: p.payment_status
      };
    }),
    ...invoices.filter((i) => i.payment_status !== "PAID" && i.total_amount - Number(i.returned_amount || 0) - i.paid_amount > 0.01).map((i) => {
      const netTotal = Number((i.total_amount - Number(i.returned_amount || 0)).toFixed(2));
      return {
        bill_type: "SALES_INVOICE",
        bill_id: i.id,
        bill_no: i.invoice_no,
        date: i.created_at,
        total_amount: netTotal,
        paid_amount: i.paid_amount,
        due_amount: Number((netTotal - i.paid_amount).toFixed(2)),
        payment_status: i.payment_status
      };
    }),
    ...paddySales.filter((s) => s.payment_status !== "PAID" && s.total_amount - Number(s.returned_amount || 0) - s.paid_amount > 0.01).map((s) => {
      const netTotal = Number((s.total_amount - Number(s.returned_amount || 0)).toFixed(2));
      return {
        bill_type: "PADDY_SALE",
        bill_id: s.id,
        bill_no: s.sale_no,
        date: s.created_at,
        total_amount: netTotal,
        paid_amount: s.paid_amount,
        due_amount: Number((netTotal - s.paid_amount).toFixed(2)),
        payment_status: s.payment_status
      };
    })
  ];
  const curBal = Number(party.current_balance || 0);
  const pType = party.party_type;
  const customerDue = (pType === "CUSTOMER" || pType === "BOTH") && curBal > 0 ? curBal : 0;
  const customerAdvance = pType === "CUSTOMER" && curBal < 0 ? Math.abs(curBal) : 0;
  const supplierDue = (pType === "SUPPLIER" || pType === "BOTH") && curBal < 0 ? Math.abs(curBal) : 0;
  const supplierAdvance = pType === "SUPPLIER" && curBal > 0 ? curBal : 0;
  res.json({
    party,
    summary: {
      opening_balance: Number(party.opening_balance || 0),
      total_purchased: Number(party.total_purchased || 0),
      total_sold: Number(party.total_sold || 0),
      total_paid_out: Number(party.total_paid_out || 0),
      total_received_in: Number(party.total_received_in || 0),
      current_balance: curBal,
      customer_due: Number(customerDue.toFixed(2)),
      customer_advance: Number(customerAdvance.toFixed(2)),
      supplier_due: Number(supplierDue.toFixed(2)),
      supplier_advance: Number(supplierAdvance.toFixed(2))
    },
    open_bills: openBills,
    entries
  });
});
app.get("/api/v1/inventory/lots", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const lotsRaw = await db.prepare(
    `SELECT l.*,
              COALESCE(l.origin_batch_id, CASE WHEN l.source_type = 'PRODUCTION_OUTPUT' THEN l.source_id ELSE NULL END) as origin_batch_id,
              pb.batch_no as origin_batch_no,
              pb.dryer_no as origin_dryer_no,
              i.name as item_name,
              i.sku,
              i.category,
              i.process_grade,
              i.bag_weight_kg,
              i.costing_method,
              w.name as warehouse_name,
              w.code as warehouse_code,
              w.warehouse_type,
              pp.bag_count as purchase_bag_count,
              CASE
                WHEN COALESCE(l.weight_pending, 0) = 1 THEN l.remaining_bags
                WHEN l.remaining_qty_kg <= 0.0001 THEN 0
                WHEN l.remaining_bags > 0 THEN l.remaining_bags
                WHEN l.source_type = 'PADDY_PURCHASE' AND pp.bag_count > 0 AND l.initial_qty_kg > 0
                  THEN ROUND(l.remaining_qty_kg * pp.bag_count / l.initial_qty_kg)
                ELSE ROUND(l.remaining_qty_kg / COALESCE(NULLIF(i.bag_weight_kg, 0), 50))
              END as remaining_bags
       FROM inventory_lots l
       JOIN items i ON i.id = l.item_id
       JOIN warehouses w ON w.id = l.warehouse_id
       LEFT JOIN paddy_purchases pp ON l.source_type = 'PADDY_PURCHASE' AND pp.id = l.source_id
       LEFT JOIN production_batches pb ON pb.id = COALESCE(l.origin_batch_id, CASE WHEN l.source_type = 'PRODUCTION_OUTPUT' THEN l.source_id ELSE NULL END)
       ORDER BY COALESCE(l.weight_pending, 0) DESC, l.remaining_qty_kg DESC, l.received_at ASC`
  ).all();
  const lots = physicalOnly ? lotsRaw.map((l) => ({ ...l, unit_cost_per_kg: 0, pending_cost_total: 0 })) : lotsRaw;
  res.json({ lots });
});
app.get("/api/v1/inventory/ledger", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const ledgerRaw = await db.prepare(
    `SELECT sl.*, l.lot_code, i.name as item_name, w.name as warehouse_name, e.full_name as employee_name
       FROM stock_ledger sl
       JOIN inventory_lots l ON l.id = sl.lot_id
       JOIN items i ON i.id = sl.item_id
       JOIN warehouses w ON w.id = sl.warehouse_id
       JOIN employees e ON e.id = sl.employee_id
       ORDER BY sl.id DESC LIMIT 150`
  ).all();
  const ledger = physicalOnly ? ledgerRaw.map((row) => ({ ...row, unit_cost_per_kg: 0, total_cost: 0 })) : ledgerRaw;
  res.json({ ledger });
});
var VALID_PURCHASE_DOC_TYPES = /* @__PURE__ */ new Set(["SCALE_SLIP", "CHALLAN", "MOISTURE_REPORT", "TRUCK_PHOTO", "OTHER"]);
var VALID_PURCHASE_DOC_MIMES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf"
]);
function normalizeIncomingPurchaseDocuments(raw) {
  if (raw === void 0 || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Documents must be an array");
  }
  if (raw.length > 10) {
    throw new Error("Maximum 10 documents can be uploaded in a single batch");
  }
  const normalized = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") {
      throw new Error(`Invalid document entry at index ${i + 1}`);
    }
    const obj = item;
    const rawDocType = String(obj.doc_type || "SCALE_SLIP").trim().toUpperCase();
    const docType = VALID_PURCHASE_DOC_TYPES.has(rawDocType) ? rawDocType : "OTHER";
    const rawMime = String(obj.mime_type || "").trim().toLowerCase();
    if (!VALID_PURCHASE_DOC_MIMES.has(rawMime)) {
      throw new Error("Only JPG, PNG, WebP, GIF images and PDF documents are allowed");
    }
    const dataUrl = String(obj.data_url || "").trim();
    const prefixMatch = dataUrl.match(/^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!prefixMatch) {
      throw new Error("Invalid document file encoding");
    }
    const embeddedMime = prefixMatch[1].toLowerCase();
    if (!VALID_PURCHASE_DOC_MIMES.has(embeddedMime)) {
      throw new Error("Unsupported document MIME type");
    }
    if (dataUrl.length > 48e5) {
      throw new Error("Each document file must be 3.5 MB or smaller");
    }
    const fileName = String(obj.file_name || `document_${i + 1}`).trim().slice(0, 160) || `document_${i + 1}`;
    const title = String(obj.title || fileName).trim().slice(0, 140) || fileName;
    const approxBytes = Math.round(prefixMatch[2].length * 3 / 4);
    const fileSize = Number.isFinite(Number(obj.file_size)) && Number(obj.file_size) > 0 ? Math.round(Number(obj.file_size)) : approxBytes;
    normalized.push({
      doc_type: docType,
      title,
      file_name: fileName,
      mime_type: embeddedMime,
      file_size: fileSize,
      data_url: dataUrl
    });
  }
  return normalized;
}
app.get("/api/v1/paddy-purchases", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const purchasesRaw = await db.prepare(
    `SELECT p.*, pt.name as supplier_name, pt.phone as supplier_phone, w.name as warehouse_name, i.name as item_name, e.full_name as created_by_name,
              COALESCE((SELECT SUM(l.remaining_qty_kg) FROM inventory_lots l WHERE l.source_type = 'PADDY_PURCHASE' AND l.source_id = p.id), 0) as unconsumed_lot_qty_kg,
              COALESCE((SELECT SUM(l.remaining_bags) FROM inventory_lots l WHERE l.source_type = 'PADDY_PURCHASE' AND l.source_id = p.id), 0) as unconsumed_lot_bags,
              COALESCE((SELECT SUM(l2.remaining_qty_kg) FROM inventory_lots l2 WHERE l2.item_id = p.item_id AND l2.remaining_qty_kg > 0.0001), 0) as available_variety_stock_kg
       FROM paddy_purchases p
       JOIN parties pt ON pt.id = p.supplier_id
       JOIN warehouses w ON w.id = p.warehouse_id
       JOIN items i ON i.id = p.item_id
       JOIN employees e ON e.id = p.created_by
       ORDER BY p.id DESC`
  ).all();
  const returnsRaw = await db.prepare(
    `SELECT r.*, p.purchase_no, pt.name as supplier_name, i.name as item_name,
              a.name as account_name, emp.full_name as created_by_name
       FROM paddy_purchase_returns r
       JOIN paddy_purchases p ON p.id = r.purchase_id
       JOIN parties pt ON pt.id = r.supplier_id
       JOIN items i ON i.id = r.item_id
       LEFT JOIN accounts a ON a.id = r.account_id
       LEFT JOIN employees emp ON emp.id = r.created_by
       ORDER BY r.id DESC`
  ).all();
  const returnsByPurchase = /* @__PURE__ */ new Map();
  for (const ret of returnsRaw) {
    const pid = Number(ret.purchase_id);
    const list = returnsByPurchase.get(pid) || [];
    list.push(ret);
    returnsByPurchase.set(pid, list);
  }
  const dryingRows = await db.prepare(
    `SELECT d.id, d.purchase_id, d.drying_no, d.drying_method, d.input_qty_kg, d.input_bags,
              d.output_qty_kg, d.output_bags, d.dispatched_bags, d.moisture_loss_kg, d.weight_pending,
              d.status, d.created_at, wd.name as dest_warehouse_name,
              COALESCE(l.remaining_bags, 0) as lot_remaining_bags
       FROM paddy_drying_batches d
       JOIN warehouses wd ON wd.id = d.dest_warehouse_id
       LEFT JOIN inventory_lots l ON l.source_type = 'DRYING_OUTPUT' AND l.source_id = d.id
       WHERE d.purchase_id IS NOT NULL
       ORDER BY d.id DESC`
  ).all();
  const dryingByPurchase = /* @__PURE__ */ new Map();
  for (const dr of dryingRows) {
    const pid = Number(dr.purchase_id);
    if (!pid) continue;
    const list = dryingByPurchase.get(pid) || [];
    list.push(dr);
    dryingByPurchase.set(pid, list);
  }
  const chatalInputRows = await db.prepare(
    `SELECT ci.purchase_id, ci.chatal_batch_id, ci.bag_count, ci.qty_kg
       FROM chatal_batch_inputs ci
       WHERE ci.purchase_id IS NOT NULL`
  ).all();
  const chatalByPurchase = /* @__PURE__ */ new Map();
  for (const ci of chatalInputRows) {
    const pid = Number(ci.purchase_id);
    if (!pid) continue;
    const cur = chatalByPurchase.get(pid) || { bags: 0, kg: 0, batchIds: /* @__PURE__ */ new Set() };
    cur.bags += Number(ci.bag_count || 0);
    cur.kg += Number(ci.qty_kg || 0);
    if (ci.chatal_batch_id) cur.batchIds.add(Number(ci.chatal_batch_id));
    chatalByPurchase.set(pid, cur);
  }
  const docMetaRows = await db.prepare(
    `SELECT d.id, d.purchase_id, d.doc_type, d.title, d.file_name, d.mime_type, d.file_size, d.created_by, d.created_at,
              e.full_name as created_by_name
       FROM paddy_purchase_documents d
       LEFT JOIN employees e ON e.id = d.created_by
       ORDER BY d.id ASC`
  ).all();
  const docsByPurchase = /* @__PURE__ */ new Map();
  for (const dm of docMetaRows) {
    const pid = Number(dm.purchase_id);
    if (!pid) continue;
    const list = docsByPurchase.get(pid) || [];
    list.push(dm);
    docsByPurchase.set(pid, list);
  }
  const purchases = purchasesRaw.map((p) => {
    const pid = Number(p.id);
    let splits = [];
    if (typeof p.split_summary_json === "string" && p.split_summary_json.trim()) {
      try {
        splits = JSON.parse(p.split_summary_json);
      } catch {
        splits = [];
      }
    }
    const dryLogs = dryingByPurchase.get(pid) || [];
    const chatalAgg = chatalByPurchase.get(pid);
    let driedInputKg = 0;
    let driedInputBags = 0;
    let weighedInputKg = 0;
    let driedOutputKg = 0;
    let driedOutputBags = 0;
    let dryingLossKg = 0;
    let pendingInputKg = 0;
    let pendingOutputBags = 0;
    for (const dr of dryLogs) {
      const inKg = Number(dr.input_qty_kg || 0);
      const inBags = Number(dr.input_bags || 0);
      const outKg = Number(dr.output_qty_kg || 0);
      const outBags = Number(dr.output_bags || 0);
      const isPending = dr.status === "PENDING_WEIGHT" || Number(dr.weight_pending || 0) === 1;
      driedInputKg += inKg;
      driedInputBags += inBags;
      driedOutputBags += outBags;
      if (outKg > 0) {
        weighedInputKg += inKg;
        driedOutputKg += outKg;
        dryingLossKg += Math.max(0, Number(dr.moisture_loss_kg ?? inKg - outKg));
      } else if (isPending) {
        pendingInputKg += inKg;
        pendingOutputBags += Number(dr.lot_remaining_bags || outBags);
      }
    }
    const purchaseDocs = docsByPurchase.get(pid) || [];
    const row = {
      ...p,
      splits,
      return_logs: returnsByPurchase.get(pid) || [],
      documents: purchaseDocs,
      document_count: purchaseDocs.length,
      drying_logs: dryLogs,
      drying_summary: {
        drying_batch_count: dryLogs.length,
        dried_input_kg: Number(driedInputKg.toFixed(2)),
        dried_input_bags: driedInputBags,
        weighed_input_kg: Number(weighedInputKg.toFixed(2)),
        dried_output_kg: Number(driedOutputKg.toFixed(2)),
        dried_output_bags: driedOutputBags,
        drying_loss_kg: Number(dryingLossKg.toFixed(2)),
        pending_input_kg: Number(pendingInputKg.toFixed(2)),
        pending_output_bags: pendingOutputBags,
        chatal_batch_count: chatalAgg ? chatalAgg.batchIds.size : 0,
        chatal_input_kg: Number((chatalAgg?.kg || 0).toFixed(2)),
        chatal_input_bags: chatalAgg?.bags || 0
      }
    };
    return physicalOnly ? sanitizePurchaseForPhysical(row) : row;
  });
  res.json({ purchases });
});
app.post("/api/v1/paddy-purchases", authenticate, requirePermission("paddy.purchase.create"), async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const body = req.body;
  let incomingDocuments = [];
  try {
    incomingDocuments = normalizeIncomingPurchaseDocuments(body.documents);
  } catch (docErr) {
    res.status(400).json({ error: docErr.message });
    return;
  }
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    const cached = idem.cachedResponse;
    if (physicalOnly && cached?.purchase) {
      res.status(200).json({ ...cached, purchase: sanitizePurchaseForPhysical(cached.purchase) });
      return;
    }
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const weightLoss = Math.max(0, Number(body.weight_loss_kg || 0));
  const settlementUnit = Number(body.settlement_unit_kg || 75.5);
  const settlementRate = physicalOnly ? 0 : Number(body.settlement_rate || 0);
  const fallbackRatePerKg = physicalOnly ? 0 : Number(body.rate_per_kg || 0);
  const netBillableWeight = Number((Number(body.payment_weight_kg) - weightLoss).toFixed(3));
  const hasSettlementFormula = !physicalOnly && settlementRate > 0 && settlementUnit > 0;
  const isGodownIntake = physicalOnly || Boolean(body.pending_rate) && !hasSettlementFormula && fallbackRatePerKg <= 0;
  const hasSplits = Array.isArray(body.splits) && body.splits.length > 0;
  const resolvedPrimaryWhId = Number(body.warehouse_id || (hasSplits ? body.splits[0]?.warehouse_id : 0));
  if (!body.supplier_id || !resolvedPrimaryWhId || !body.item_id || body.supplier_claimed_weight_kg <= 0 || body.scale_weight_kg <= 0 || body.received_weight_kg <= 0 || body.payment_weight_kg <= 0 || settlementUnit <= 0 || netBillableWeight <= 0 || !isGodownIntake && !hasSettlementFormula && fallbackRatePerKg <= 0) {
    res.status(400).json({ error: "All four weight fields, positive net settlement weight, divisor, supplier, warehouse, and item are required" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM paddy_purchases").get()).nextId;
      const purchaseNo = `PUR-2026-${String(seq).padStart(4, "0")}`;
      const qrUid = crypto4.randomUUID();
      const weightDiscrepancy = Number((body.scale_weight_kg - body.supplier_claimed_weight_kg).toFixed(3));
      const discrepancyFlagged = Math.abs(weightDiscrepancy) > 20 || Math.abs(body.scale_weight_kg - body.received_weight_kg) > 25 ? 1 : 0;
      const effectiveSettlementRate = isGodownIntake ? 0 : hasSettlementFormula ? settlementRate : Number((fallbackRatePerKg * settlementUnit).toFixed(4));
      const totalPayable = isGodownIntake ? 0 : hasSettlementFormula ? Number((netBillableWeight / settlementUnit * settlementRate).toFixed(2)) : Number((netBillableWeight * fallbackRatePerKg).toFixed(2));
      const effectiveRatePerKg = isGodownIntake ? 0 : Number((totalPayable / body.payment_weight_kg).toFixed(4));
      const paidAmt = isGodownIntake ? 0 : Math.min(totalPayable, Math.max(0, Number(body.paid_amount || 0)));
      const payStatus = isGodownIntake || paidAmt <= 0 ? "UNPAID" : paidAmt >= totalPayable ? "PAID" : "PARTIAL";
      const pricingStatus = isGodownIntake ? "PENDING_RATE" : "PRICED";
      const reqJute = Math.max(0, Math.round(Number(body.jute_bag_count || 0)));
      const reqPlastic = Math.max(0, Math.round(Number(body.plastic_bag_count || 0)));
      const reqTotal = Math.max(0, Math.round(Number(body.bag_count || 0)));
      const juteBags = reqJute === 0 && reqPlastic === 0 && reqTotal > 0 ? reqTotal : reqJute;
      const plasticBags = reqPlastic;
      const totalBags = juteBags + plasticBags;
      const computedSplits = [];
      if (hasSplits) {
        let sumWeight = 0;
        let sumBags = 0;
        for (const s of body.splits) {
          const wh = await db.prepare("SELECT id, name FROM warehouses WHERE id = ?").get(Number(s.warehouse_id));
          if (!wh) throw new Error("Invalid warehouse selected inside multi-godown split");
          const sWt = Number(s.received_weight_kg || 0);
          const sBags = Math.max(0, Math.round(Number(s.bag_count || 0)));
          if (sWt <= 0) throw new Error("Each split godown weight must be positive");
          if (sBags > 0 && sWt <= sBags) throw new Error("Each split godown weight (kg) must exceed its bag count");
          sumWeight += sWt;
          sumBags += sBags;
          const sNetUnits = sWt > sBags ? Number(((sWt - sBags) / settlementUnit).toFixed(4)) : 0;
          computedSplits.push({
            warehouse_id: wh.id,
            warehouse_name: wh.name,
            bag_count: sBags,
            jute_bag_count: Math.max(0, Math.round(Number(s.jute_bag_count || 0))),
            plastic_bag_count: Math.max(0, Math.round(Number(s.plastic_bag_count || 0))),
            received_weight_kg: Number(sWt.toFixed(3)),
            net_units: sNetUnits,
            allocated_amount: isGodownIntake ? 0 : Number((sWt / body.received_weight_kg * totalPayable).toFixed(2))
          });
        }
        if (Math.abs(sumWeight - body.received_weight_kg) > 0.5) {
          throw new Error(
            `Split godown weight sum (${sumWeight.toFixed(2)} kg) must equal total received weight (${Number(body.received_weight_kg).toFixed(2)} kg)`
          );
        }
        if (totalBags > 0 && sumBags !== totalBags) {
          throw new Error(`Split godown bags sum (${sumBags}) must equal total bags (${totalBags})`);
        }
      }
      const paddyCondition = body.paddy_condition === "DRIED" ? "DRIED" : "RAW_WET";
      const info = await db.prepare(
        `INSERT INTO paddy_purchases (
            client_uuid, purchase_no, supplier_id, warehouse_id, item_id, vehicle_no, challan_no,
            bag_count, jute_bag_count, plastic_bag_count, moisture_pct, supplier_claimed_weight_kg, scale_weight_kg, received_weight_kg,
            payment_weight_kg, weight_loss_kg, settlement_unit_kg, settlement_rate,
            weight_discrepancy_kg, discrepancy_flagged, discrepancy_notes,
            rate_per_kg, total_payable, paid_amount, payment_status, pricing_status, paddy_condition, qr_code_uid, weighbridge_mode, split_summary_json, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        purchaseNo,
        body.supplier_id,
        resolvedPrimaryWhId,
        body.item_id,
        body.vehicle_no || "",
        body.challan_no || "",
        totalBags,
        juteBags,
        plasticBags,
        Number(body.moisture_pct || (paddyCondition === "RAW_WET" ? 18 : 13.5)),
        body.supplier_claimed_weight_kg,
        body.scale_weight_kg,
        body.received_weight_kg,
        body.payment_weight_kg,
        weightLoss,
        settlementUnit,
        effectiveSettlementRate,
        weightDiscrepancy,
        discrepancyFlagged,
        body.discrepancy_notes || "",
        effectiveRatePerKg,
        totalPayable,
        paidAmt,
        payStatus,
        pricingStatus,
        paddyCondition,
        qrUid,
        body.weighbridge_mode || "MANUAL",
        computedSplits.length > 0 ? JSON.stringify(computedSplits) : null,
        req.user.id
      );
      const purchaseId = Number(info.lastInsertRowid);
      const effectiveUnitCost = isGodownIntake ? 0 : Number((totalPayable / body.received_weight_kg).toFixed(4));
      const itemRow = await db.prepare("SELECT name FROM items WHERE id = ?").get(body.item_id);
      let primaryLot = null;
      const splitLots = [];
      if (computedSplits.length > 0) {
        for (let idx = 0; idx < computedSplits.length; idx++) {
          const sp = computedSplits[idx];
          const lotUid = idx === 0 ? qrUid : crypto4.randomUUID();
          const lot = await createInventoryLot({
            prefix: "LOT-PAD",
            itemId: body.item_id,
            warehouseId: sp.warehouse_id,
            sourceType: "PADDY_PURCHASE",
            sourceId: purchaseId,
            qtyKg: sp.received_weight_kg,
            bagCount: sp.bag_count,
            unitCostPerKg: effectiveUnitCost,
            moisturePct: body.moisture_pct,
            movementType: "PURCHASE_IN",
            employeeId: req.user.id,
            qrUid: lotUid
          });
          if (idx === 0) primaryLot = lot;
          splitLots.push({ ...lot, warehouse_id: sp.warehouse_id, qty_kg: sp.received_weight_kg, bag_count: sp.bag_count });
          await registerQrTag({
            qrCodeUid: lotUid,
            entityType: "PADDY_LOT",
            entityId: lot.lotId,
            entityCode: lot.lotCode,
            payload: {
              purchase_no: purchaseNo,
              lot_code: lot.lotCode,
              item: itemRow.name,
              warehouse: sp.warehouse_name,
              split_qty_kg: sp.received_weight_kg,
              split_bags: sp.bag_count,
              split_net_units: sp.net_units
            }
          });
        }
      } else {
        const lot = await createInventoryLot({
          prefix: "LOT-PAD",
          itemId: body.item_id,
          warehouseId: resolvedPrimaryWhId,
          sourceType: "PADDY_PURCHASE",
          sourceId: purchaseId,
          qtyKg: body.received_weight_kg,
          bagCount: totalBags,
          unitCostPerKg: effectiveUnitCost,
          moisturePct: body.moisture_pct,
          movementType: "PURCHASE_IN",
          employeeId: req.user.id,
          qrUid
        });
        primaryLot = lot;
        const whRow = await db.prepare("SELECT name FROM warehouses WHERE id = ?").get(resolvedPrimaryWhId);
        await registerQrTag({
          qrCodeUid: qrUid,
          entityType: "PADDY_LOT",
          entityId: lot.lotId,
          entityCode: lot.lotCode,
          payload: {
            purchase_no: purchaseNo,
            lot_code: lot.lotCode,
            item: itemRow.name,
            warehouse: whRow.name,
            claimed_kg: body.supplier_claimed_weight_kg,
            scale_kg: body.scale_weight_kg,
            received_kg: body.received_weight_kg,
            payment_kg: body.payment_weight_kg
          }
        });
      }
      if (totalBags > 0) {
        const bagSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM supplier_bag_ledger").get()).nextId;
        const entryNo = `BAG-2026-${String(bagSeq).padStart(4, "0")}`;
        await db.prepare(
          `INSERT INTO supplier_bag_ledger (
            client_uuid, entry_no, supplier_id, entry_type, direction,
            jute_qty, plastic_qty, total_qty, reference_type, reference_id, reference_no, entry_date, notes, created_by
          ) VALUES (?, ?, ?, 'PADDY_DEPOSIT', 'IN_FROM_SUPPLIER', ?, ?, ?, 'PADDY_PURCHASE', ?, ?, date('now'), ?, ?)`
        ).run(
          crypto4.randomUUID(),
          entryNo,
          body.supplier_id,
          juteBags,
          plasticBags,
          totalBags,
          purchaseId,
          purchaseNo,
          `Bags deposited with paddy purchase ${purchaseNo}`,
          req.user.id
        );
      }
      if (!isGodownIntake && totalPayable > 0) {
        const unpaidDelta = totalPayable - paidAmt;
        await db.prepare("UPDATE parties SET current_balance = current_balance - ? WHERE id = ?").run(unpaidDelta, body.supplier_id);
        const journalLines = [
          { accountCode: "1200", debit: totalPayable, credit: 0 },
          { accountCode: "2001", debit: 0, credit: unpaidDelta, partyId: body.supplier_id }
        ];
        if (paidAmt > 0) {
          journalLines.push({ accountCode: "1001", debit: 0, credit: paidAmt });
        }
        await postJournalEntry({
          description: `Paddy Purchase ${purchaseNo} (${body.received_weight_kg} kg received / ${body.payment_weight_kg} kg billed)`,
          referenceType: "PADDY_PURCHASE",
          referenceId: purchaseId,
          employeeId: req.user.id,
          lines: journalLines
        });
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: isGodownIntake ? "PADDY_GODOWN_INTAKE_CREATED" : discrepancyFlagged ? "PADDY_PURCHASE_WITH_DISCREPANCY" : "PADDY_PURCHASE_CREATED",
        entityType: "PADDY_PURCHASE",
        entityId: purchaseNo,
        afterObj: {
          claimed: body.supplier_claimed_weight_kg,
          scale: body.scale_weight_kg,
          received: body.received_weight_kg,
          payment: body.payment_weight_kg,
          discrepancy: weightDiscrepancy,
          pricing_status: pricingStatus,
          total_payable: totalPayable,
          splits: computedSplits.length > 0 ? computedSplits : void 0
        },
        deviceType: body.client_type || "WEB_PWA"
      });
      const insertedDocs = [];
      if (incomingDocuments.length > 0) {
        const insDoc = db.prepare(
          `INSERT INTO paddy_purchase_documents (
            purchase_id, doc_type, title, file_name, mime_type, file_size, data_url, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const doc of incomingDocuments) {
          const docRes = await insDoc.run(
            purchaseId,
            doc.doc_type,
            doc.title,
            doc.file_name,
            doc.mime_type,
            doc.file_size,
            doc.data_url,
            req.user.id
          );
          insertedDocs.push({
            id: Number(docRes.lastInsertRowid),
            purchase_id: purchaseId,
            doc_type: doc.doc_type,
            title: doc.title,
            file_name: doc.file_name,
            mime_type: doc.mime_type,
            file_size: doc.file_size,
            created_by: req.user.id,
            created_by_name: req.user.full_name,
            created_at: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      }
      const created = await db.prepare(
        `SELECT p.*, pt.name as supplier_name, pt.phone as supplier_phone, w.name as warehouse_name, i.name as item_name
           FROM paddy_purchases p
           JOIN parties pt ON pt.id = p.supplier_id
           JOIN warehouses w ON w.id = p.warehouse_id
           JOIN items i ON i.id = p.item_id
           WHERE p.id = ?`
      ).get(purchaseId);
      const responseObj = {
        status: "SYNCED",
        purchase: { ...created, splits: computedSplits, return_logs: [], documents: insertedDocs, document_count: insertedDocs.length },
        lot: primaryLot,
        split_lots: splitLots
      };
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/paddy-purchases",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return physicalOnly ? { ...responseObj, purchase: sanitizePurchaseForPhysical(responseObj.purchase) } : responseObj;
    })();
    let smsNotification = null;
    if (body.auto_send_sms !== false && result?.purchase) {
      try {
        smsNotification = await dispatchPaddyPurchaseSms({
          purchase: result.purchase,
          employeeId: req.user.id,
          triggerType: "CREATE"
        });
      } catch {
      }
    }
    res.status(201).json({
      ...result,
      sms_notification: smsNotification
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/paddy-purchases/:id/price", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const canPrice = req.user?.role_code === "OWNER" || req.user?.role_code === "MANAGER" || req.user?.role_code === "ACCOUNTANT" || (req.user?.permissions || []).includes("accounting.post");
  if (!canPrice) {
    res.status(403).json({ error: "Only Admin, Manager, or Accountant can set paddy purchase rates" });
    return;
  }
  const purchaseId = Number(req.params.id);
  const body = req.body;
  try {
    const updatedPurchase = await db.transaction(async () => {
      const purchase = await db.prepare("SELECT * FROM paddy_purchases WHERE id = ?").get(purchaseId);
      if (!purchase) throw new Error("Paddy purchase record not found");
      if (purchase.pricing_status === "PRICED" && Number(purchase.total_payable || 0) > 0) {
        throw new Error("This paddy purchase is already priced");
      }
      const weightLoss = Math.max(0, Number(body.weight_loss_kg ?? purchase.weight_loss_kg ?? 0));
      const settlementUnit = Number(body.settlement_unit_kg || purchase.settlement_unit_kg || 75.5);
      const settlementRate = Number(body.settlement_rate || 0);
      const fallbackRatePerKg = Number(body.rate_per_kg || 0);
      const netBillableWeight = Number((Number(purchase.payment_weight_kg) - weightLoss).toFixed(3));
      const hasSettlementFormula = settlementRate > 0 && settlementUnit > 0;
      if (settlementUnit <= 0 || netBillableWeight <= 0 || !hasSettlementFormula && fallbackRatePerKg <= 0) {
        throw new Error("Valid positive settlement unit weight and paddy rate are required");
      }
      const effectiveSettlementRate = hasSettlementFormula ? settlementRate : Number((fallbackRatePerKg * settlementUnit).toFixed(4));
      const totalPayable = hasSettlementFormula ? Number((netBillableWeight / settlementUnit * settlementRate).toFixed(2)) : Number((netBillableWeight * fallbackRatePerKg).toFixed(2));
      const effectiveRatePerKg = Number((totalPayable / Number(purchase.payment_weight_kg)).toFixed(4));
      const paidAmt = Math.min(totalPayable, Math.max(0, Number(body.paid_amount || 0)));
      const payStatus = paidAmt <= 0 ? "UNPAID" : paidAmt >= totalPayable ? "PAID" : "PARTIAL";
      let updatedSplitsJson = purchase.split_summary_json ?? null;
      if (typeof purchase.split_summary_json === "string" && purchase.split_summary_json.trim()) {
        try {
          const parsed = JSON.parse(purchase.split_summary_json);
          const nextSplits = parsed.map((sp) => ({
            ...sp,
            allocated_amount: Number((Number(sp.received_weight_kg || 0) / Number(purchase.received_weight_kg) * totalPayable).toFixed(2))
          }));
          updatedSplitsJson = JSON.stringify(nextSplits);
        } catch {
        }
      }
      await db.prepare(
        `UPDATE paddy_purchases
         SET weight_loss_kg = ?, settlement_unit_kg = ?, settlement_rate = ?,
             rate_per_kg = ?, total_payable = ?, paid_amount = ?,
             payment_status = ?, pricing_status = 'PRICED', split_summary_json = ?
         WHERE id = ?`
      ).run(
        weightLoss,
        settlementUnit,
        effectiveSettlementRate,
        effectiveRatePerKg,
        totalPayable,
        paidAmt,
        payStatus,
        updatedSplitsJson,
        purchaseId
      );
      const effectiveUnitCost = Number((totalPayable / Number(purchase.received_weight_kg)).toFixed(4));
      const lots = await db.prepare("SELECT id FROM inventory_lots WHERE source_type = 'PADDY_PURCHASE' AND source_id = ?").all(purchaseId);
      const updLot = db.prepare("UPDATE inventory_lots SET unit_cost_per_kg = ? WHERE id = ?");
      const updLedger = db.prepare(
        "UPDATE stock_ledger SET unit_cost_per_kg = ?, total_cost = ROUND(ABS(qty_change_kg) * ?, 2) WHERE lot_id = ? AND movement_type = 'PURCHASE_IN'"
      );
      for (const l of lots) {
        await updLot.run(effectiveUnitCost, l.id);
        await updLedger.run(effectiveUnitCost, effectiveUnitCost, l.id);
      }
      const unpaidDelta = totalPayable - paidAmt;
      await db.prepare("UPDATE parties SET current_balance = current_balance - ? WHERE id = ?").run(unpaidDelta, purchase.supplier_id);
      let payAccCode = "1001";
      if (paidAmt > 0 && body.account_id) {
        const acc = await db.prepare("SELECT account_code FROM accounts WHERE id = ?").get(Number(body.account_id));
        if (acc?.account_code) payAccCode = acc.account_code;
      }
      const journalLines = [
        { accountCode: "1200", debit: totalPayable, credit: 0 },
        { accountCode: "2001", debit: 0, credit: unpaidDelta, partyId: purchase.supplier_id }
      ];
      if (paidAmt > 0) {
        journalLines.push({ accountCode: payAccCode, debit: 0, credit: paidAmt });
      }
      await postJournalEntry({
        description: `Paddy Purchase Priced ${purchase.purchase_no} (Rate settled by Admin/Accounts)`,
        referenceType: "PADDY_PURCHASE",
        referenceId: purchaseId,
        employeeId: req.user.id,
        lines: journalLines
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "PADDY_PURCHASE_PRICED",
        entityType: "PADDY_PURCHASE",
        entityId: purchase.purchase_no,
        afterObj: {
          settlement_unit_kg: settlementUnit,
          settlement_rate: effectiveSettlementRate,
          total_payable: totalPayable,
          paid_amount: paidAmt
        }
      });
      const created = await db.prepare(
        `SELECT p.*, pt.name as supplier_name, pt.phone as supplier_phone, w.name as warehouse_name, i.name as item_name, e.full_name as created_by_name
           FROM paddy_purchases p
           JOIN parties pt ON pt.id = p.supplier_id
           JOIN warehouses w ON w.id = p.warehouse_id
           JOIN items i ON i.id = p.item_id
           JOIN employees e ON e.id = p.created_by
           WHERE p.id = ?`
      ).get(purchaseId);
      return { ...created, splits: updatedSplitsJson ? JSON.parse(updatedSplitsJson) : [], return_logs: [] };
    })();
    let smsNotification = null;
    try {
      smsNotification = await dispatchPaddyPurchaseSms({
        purchase: updatedPurchase,
        employeeId: req.user.id,
        triggerType: "PRICE"
      });
    } catch {
    }
    res.json({ status: "PRICED", purchase: updatedPurchase, sms_notification: smsNotification });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/paddy-purchases/:id/documents", authenticate, async (req, res) => {
  const purchaseId = Number(req.params.id);
  const purchase = await db.prepare("SELECT id, purchase_no FROM paddy_purchases WHERE id = ?").get(purchaseId);
  if (!purchase) {
    res.status(404).json({ error: "Paddy purchase record not found" });
    return;
  }
  const documents = await db.prepare(
    `SELECT d.*, e.full_name as created_by_name
       FROM paddy_purchase_documents d
       LEFT JOIN employees e ON e.id = d.created_by
       WHERE d.purchase_id = ?
       ORDER BY d.id ASC`
  ).all(purchaseId);
  res.json({ purchase_id: purchaseId, purchase_no: purchase.purchase_no, documents });
});
app.post("/api/v1/paddy-purchases/:id/documents", authenticate, requirePermission("paddy.purchase.create"), async (req, res) => {
  const purchaseId = Number(req.params.id);
  const purchase = await db.prepare("SELECT id, purchase_no FROM paddy_purchases WHERE id = ?").get(purchaseId);
  if (!purchase) {
    res.status(404).json({ error: "Paddy purchase record not found" });
    return;
  }
  let incoming = [];
  try {
    const body = req.body;
    incoming = normalizeIncomingPurchaseDocuments(body?.documents);
  } catch (docErr) {
    res.status(400).json({ error: docErr.message });
    return;
  }
  if (incoming.length === 0) {
    res.status(400).json({ error: "Please select at least one document to upload" });
    return;
  }
  const existingCountRow = await db.prepare("SELECT COUNT(*) as c FROM paddy_purchase_documents WHERE purchase_id = ?").get(purchaseId);
  if (Number(existingCountRow?.c || 0) + incoming.length > 20) {
    res.status(400).json({ error: "Maximum 20 documents allowed per paddy purchase" });
    return;
  }
  const documents = await db.transaction(async () => {
    const insDoc = db.prepare(
      `INSERT INTO paddy_purchase_documents (
        purchase_id, doc_type, title, file_name, mime_type, file_size, data_url, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const doc of incoming) {
      await insDoc.run(
        purchaseId,
        doc.doc_type,
        doc.title,
        doc.file_name,
        doc.mime_type,
        doc.file_size,
        doc.data_url,
        req.user.id
      );
    }
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "PADDY_PURCHASE_DOCUMENTS_ADDED",
      entityType: "PADDY_PURCHASE",
      entityId: purchase.purchase_no,
      afterObj: { added_count: incoming.length, titles: incoming.map((d) => d.title) }
    });
    return db.prepare(
      `SELECT d.*, e.full_name as created_by_name
         FROM paddy_purchase_documents d
         LEFT JOIN employees e ON e.id = d.created_by
         WHERE d.purchase_id = ?
         ORDER BY d.id ASC`
    ).all(purchaseId);
  });
  res.status(201).json({ purchase_id: purchaseId, documents });
});
app.delete("/api/v1/paddy-purchases/:id/documents/:docId", authenticate, requirePermission("paddy.purchase.create"), async (req, res) => {
  const purchaseId = Number(req.params.id);
  const docId = Number(req.params.docId);
  const existing = await db.prepare(
    `SELECT d.id, d.title, p.purchase_no
       FROM paddy_purchase_documents d
       JOIN paddy_purchases p ON p.id = d.purchase_id
       WHERE d.id = ? AND d.purchase_id = ?`
  ).get(docId, purchaseId);
  if (!existing) {
    res.status(404).json({ error: "Document not found for this paddy purchase" });
    return;
  }
  await db.prepare("DELETE FROM paddy_purchase_documents WHERE id = ? AND purchase_id = ?").run(docId, purchaseId);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "PADDY_PURCHASE_DOCUMENT_DELETED",
    entityType: "PADDY_PURCHASE",
    entityId: existing.purchase_no,
    afterObj: { deleted_doc_id: docId, title: existing.title }
  });
  res.json({ deleted: true, id: docId });
});
app.post("/api/v1/paddy-purchases/:id/return", authenticate, requirePermission("paddy.purchase.create"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const purchaseId = Number(req.params.id);
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const returnType = body.return_type === "FINANCIAL_ADJUSTMENT" ? "FINANCIAL_ADJUSTMENT" : "PHYSICAL_RETURN";
  const returnQtyKg = Math.max(0, Number(body.return_qty_kg || 0));
  if (returnType === "PHYSICAL_RETURN" && (!Number.isFinite(returnQtyKg) || returnQtyKg <= 0)) {
    res.status(400).json({ error: "Return quantity (kg) must be greater than zero" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const purchase = await db.prepare(
        `SELECT p.*, i.costing_method, pt.name as supplier_name, i.name as item_name
           FROM paddy_purchases p
           JOIN items i ON i.id = p.item_id
           JOIN parties pt ON pt.id = p.supplier_id
           WHERE p.id = ?`
      ).get(purchaseId);
      if (!purchase) throw new Error("Paddy purchase record not found");
      let lotsToDeduct = [];
      if (returnType === "PHYSICAL_RETURN") {
        const ownLots = await db.prepare(
          `SELECT id, warehouse_id, remaining_qty_kg, remaining_bags
             FROM inventory_lots
             WHERE source_type = 'PADDY_PURCHASE' AND source_id = ? AND remaining_qty_kg > 0.0001
             ORDER BY id ASC`
        ).all(purchaseId);
        const ownQty = ownLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0), 0);
        if (ownQty + 0.01 >= returnQtyKg) {
          lotsToDeduct = ownLots;
        } else {
          const otherVarietyLots = await db.prepare(
            `SELECT id, warehouse_id, remaining_qty_kg, remaining_bags
               FROM inventory_lots
               WHERE item_id = ? AND remaining_qty_kg > 0.0001
                 AND NOT (source_type = 'PADDY_PURCHASE' AND source_id = ?)
               ORDER BY CASE WHEN warehouse_id = ? THEN 0 WHEN source_type = 'TRANSFER_IN' THEN 1 ELSE 2 END ASC, id ASC`
          ).all(purchase.item_id, purchaseId, purchase.warehouse_id);
          const totalAvailable = ownQty + otherVarietyLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0), 0);
          if (totalAvailable + 0.01 < returnQtyKg) {
            throw new Error(
              totalAvailable <= 0.01 ? `${purchase.purchase_no}-\u098F\u09B0 \u09A7\u09BE\u09A8 \u0987\u09A4\u09BF\u09AE\u09A7\u09CD\u09AF\u09C7\u0987 \u09A1\u09BE\u09AF\u09BC\u09BE\u09B0/\u09AE\u09BF\u09B2\u09BF\u0982\u09AF\u09BC\u09C7 \u09AC\u09CD\u09AF\u09AC\u09B9\u09C3\u09A4 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7 (\u0985\u09AC\u09CD\u09AF\u09AC\u09B9\u09C3\u09A4 \u09B8\u09CD\u099F\u0995 \u09E6.\u09E6\u09E6 \u0995\u09C7\u099C\u09BF)\u0964 \u09B8\u09CD\u099F\u0995 \u099B\u09BE\u09A1\u09BC\u09BE \u09B6\u09C1\u09A7\u09C1 \u099F\u09BE\u0995\u09BE \u09AC\u09BE \u09AC\u09BF\u09B2 \u09B8\u0982\u09B6\u09CB\u09A7\u09A8 \u0995\u09B0\u09A4\u09C7 '\u09B6\u09C1\u09A7\u09C1 \u099F\u09BE\u0995\u09BE/\u09AC\u09BF\u09B2 \u09B8\u0982\u09B6\u09CB\u09A7\u09A8' \u09AE\u09CB\u09A1 \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u0995\u09B0\u09C1\u09A8\u0964` : `${purchase.purchase_no} \u0993 \u0997\u09C1\u09A6\u09BE\u09AE\u09C7 ${purchase.item_name}-\u098F\u09B0 \u0985\u09AC\u09CD\u09AF\u09AC\u09B9\u09C3\u09A4 \u09AE\u099C\u09C1\u09A6 \u0986\u099B\u09C7 ${totalAvailable.toFixed(2)} \u0995\u09C7\u099C\u09BF (${returnQtyKg.toFixed(2)} \u0995\u09C7\u099C\u09BF \u09AB\u09C7\u09B0\u09A4 \u09A6\u09C7\u0993\u09DF\u09BE \u09B8\u09AE\u09CD\u09AD\u09AC \u09A8\u09DF)\u0964`
            );
          }
          lotsToDeduct = [...ownLots, ...otherVarietyLots];
        }
      }
      const maxReturnableAmt = Math.max(0, Number((Number(purchase.total_payable) - Number(purchase.returned_amount || 0)).toFixed(2)));
      const proportionalAmt = returnQtyKg > 0 && Number(purchase.received_weight_kg) > 0 ? Number((returnQtyKg / Number(purchase.received_weight_kg) * Number(purchase.total_payable)).toFixed(2)) : 0;
      const returnAmount = body.return_amount && Number(body.return_amount) > 0 ? Math.min(maxReturnableAmt, Number(Number(body.return_amount).toFixed(2))) : Math.min(maxReturnableAmt, proportionalAmt);
      if (returnAmount <= 0) throw new Error("Return / adjustment amount must be greater than zero");
      const juteRet = Math.max(0, Math.round(Number(body.return_jute_bags || 0)));
      const plasticRet = Math.max(0, Math.round(Number(body.return_plastic_bags || 0)));
      const explicitTotalRet = Math.max(0, Math.round(Number(body.return_bags || 0)));
      const returnBags = juteRet + plasticRet > 0 ? juteRet + plasticRet : explicitTotalRet;
      const finalJuteRet = juteRet + plasticRet > 0 ? juteRet : returnBags;
      const finalPlasticRet = juteRet + plasticRet > 0 ? plasticRet : 0;
      const refundMode = body.refund_mode === "CASH_REFUND" ? "CASH_REFUND" : "ADJUST_PAYABLE";
      let accRow;
      if (refundMode === "CASH_REFUND") {
        accRow = body.account_id ? await db.prepare("SELECT id, account_code, name FROM accounts WHERE id = ?").get(Number(body.account_id)) : await db.prepare("SELECT id, account_code, name FROM accounts WHERE account_code = '1001' LIMIT 1").get();
        if (!accRow) throw new Error("Refund account not found");
      }
      const retSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM paddy_purchase_returns").get()).nextId;
      const returnNo = `RET-2026-${String(retSeq).padStart(4, "0")}`;
      const retIns = await db.prepare(
        `INSERT INTO paddy_purchase_returns (
            client_uuid, return_no, purchase_id, supplier_id, item_id,
            return_qty_kg, return_bags, return_jute_bags, return_plastic_bags,
            return_amount, refund_mode, account_id, reason, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        returnNo,
        purchaseId,
        purchase.supplier_id,
        purchase.item_id,
        returnQtyKg,
        returnBags,
        finalJuteRet,
        finalPlasticRet,
        returnAmount,
        refundMode,
        accRow?.id ?? null,
        String(body.reason || "").trim(),
        req.user.id
      );
      const returnId = Number(retIns.lastInsertRowid);
      if (returnType === "PHYSICAL_RETURN" && returnQtyKg > 0) {
        let remToDeduct = returnQtyKg;
        let remBagsToDeduct = returnBags;
        for (const lot of lotsToDeduct) {
          if (remToDeduct <= 1e-4) break;
          const takeKg = Math.min(remToDeduct, Number(lot.remaining_qty_kg));
          const takeBags = remBagsToDeduct > 0 && Number(lot.remaining_bags || 0) > 0 ? Math.min(remBagsToDeduct, Number(lot.remaining_bags)) : void 0;
          await consumeWarehouseStock({
            itemId: purchase.item_id,
            warehouseId: lot.warehouse_id,
            qtyKg: takeKg,
            bagCount: takeBags,
            preferredLotId: lot.id,
            costingMethod: "FIFO",
            movementType: "PURCHASE_RETURN",
            referenceType: "PADDY_PURCHASE_RETURN",
            referenceId: returnId,
            employeeId: req.user.id
          });
          remToDeduct = Number((remToDeduct - takeKg).toFixed(4));
          if (takeBags) remBagsToDeduct = Math.max(0, remBagsToDeduct - takeBags);
        }
      }
      const nextReturnedQty = Number((Number(purchase.returned_qty_kg || 0) + returnQtyKg).toFixed(3));
      const nextReturnedAmt = Number((Number(purchase.returned_amount || 0) + returnAmount).toFixed(2));
      const netPayableAfter = Math.max(0, Number((Number(purchase.total_payable) - nextReturnedAmt).toFixed(2)));
      const nextStatus = Number(purchase.paid_amount || 0) >= netPayableAfter - 0.01 ? "PAID" : Number(purchase.paid_amount || 0) > 0 ? "PARTIAL" : "UNPAID";
      await db.prepare(
        "UPDATE paddy_purchases SET returned_qty_kg = ?, returned_amount = ?, payment_status = ? WHERE id = ?"
      ).run(nextReturnedQty, nextReturnedAmt, nextStatus, purchaseId);
      if (refundMode === "ADJUST_PAYABLE") {
        await db.prepare("UPDATE parties SET current_balance = current_balance + ? WHERE id = ?").run(returnAmount, purchase.supplier_id);
      }
      await postJournalEntry({
        description: returnType === "FINANCIAL_ADJUSTMENT" ? `Paddy Purchase Financial Adjustment ${returnNo} against ${purchase.purchase_no} (\u09F3${returnAmount})` : `Paddy Purchase Return ${returnNo} against ${purchase.purchase_no} (${returnQtyKg} kg)`,
        referenceType: "PADDY_PURCHASE_RETURN",
        referenceId: returnId,
        employeeId: req.user.id,
        lines: [
          {
            accountCode: refundMode === "CASH_REFUND" && accRow ? accRow.account_code : "2001",
            debit: returnAmount,
            credit: 0,
            partyId: refundMode === "ADJUST_PAYABLE" ? purchase.supplier_id : null
          },
          { accountCode: returnType === "FINANCIAL_ADJUSTMENT" ? "5200" : "1200", debit: 0, credit: returnAmount }
        ]
      });
      if (returnBags > 0) {
        const bagSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM supplier_bag_ledger").get()).nextId;
        const entryNo = `BAG-2026-${String(bagSeq).padStart(4, "0")}`;
        await db.prepare(
          `INSERT INTO supplier_bag_ledger (
            client_uuid, entry_no, supplier_id, entry_type, direction,
            jute_qty, plastic_qty, total_qty, reference_type, reference_id, reference_no, entry_date, notes, created_by
          ) VALUES (?, ?, ?, 'EMPTY_PICKUP', 'OUT_TO_SUPPLIER', ?, ?, ?, 'PADDY_PURCHASE_RETURN', ?, ?, date('now'), ?, ?)`
        ).run(
          crypto4.randomUUID(),
          entryNo,
          purchase.supplier_id,
          finalJuteRet,
          finalPlasticRet,
          returnBags,
          returnId,
          returnNo,
          `Bags returned on purchase return ${returnNo} (${purchase.purchase_no})`,
          req.user.id
        );
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "PADDY_PURCHASE_RETURNED",
        entityType: "PADDY_PURCHASE_RETURN",
        entityId: returnNo,
        afterObj: { purchase_no: purchase.purchase_no, return_qty_kg: returnQtyKg, return_amount: returnAmount, refund_mode: refundMode }
      });
      const returnRecord = await db.prepare(
        `SELECT r.*, p.purchase_no, pt.name as supplier_name, i.name as item_name,
                  a.name as account_name, emp.full_name as created_by_name
           FROM paddy_purchase_returns r
           JOIN paddy_purchases p ON p.id = r.purchase_id
           JOIN parties pt ON pt.id = r.supplier_id
           JOIN items i ON i.id = r.item_id
           LEFT JOIN accounts a ON a.id = r.account_id
           LEFT JOIN employees emp ON emp.id = r.created_by
           WHERE r.id = ?`
      ).get(returnId);
      const responseObj = { status: "SYNCED", return_record: returnRecord };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: `/api/v1/paddy-purchases/${purchaseId}/return`,
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/stock-transfers", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const transfersRaw = await db.prepare(
    `SELECT st.*, wf.name as from_warehouse_name, wt.name as to_warehouse_name, i.name as item_name
       FROM stock_transfers st
       JOIN warehouses wf ON wf.id = st.from_warehouse_id
       JOIN warehouses wt ON wt.id = st.to_warehouse_id
       JOIN items i ON i.id = st.item_id
       ORDER BY st.id DESC`
  ).all();
  const transfers = physicalOnly ? transfersRaw.map((t) => ({ ...t, bag_unit_rate: 0, total_cost: 0 })) : transfersRaw;
  res.json({ transfers });
});
app.post("/api/v1/stock-transfers", authenticate, requirePermission("stock.transfer"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  if (body.from_warehouse_id === body.to_warehouse_id) {
    res.status(400).json({ error: "Source and destination warehouses must be different" });
    return;
  }
  if (Number(body.qty_kg) <= 0) {
    res.status(400).json({ error: "Transfer weight (kg) must be positive" });
    return;
  }
  if (body.bag_count !== void 0 && Number(body.bag_count) > 0 && Number(body.qty_kg) <= Number(body.bag_count)) {
    res.status(400).json({ error: "Transfer weight (kg) must exceed bag count" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM stock_transfers").get()).nextId;
      const transferNo = `TRF-2026-${String(seq).padStart(4, "0")}`;
      const qrUid = crypto4.randomUUID();
      const costingMethod = body.costing_method || "FIFO";
      const activeLots = await db.prepare(
        `SELECT l.remaining_qty_kg, l.remaining_bags, l.unit_cost_per_kg, l.initial_qty_kg, l.source_type,
                  pp.bag_count as purchase_bag_count, i.bag_weight_kg
           FROM inventory_lots l
           JOIN items i ON i.id = l.item_id
           LEFT JOIN paddy_purchases pp ON l.source_type = 'PADDY_PURCHASE' AND pp.id = l.source_id
           WHERE l.item_id = ? AND l.warehouse_id = ? AND l.remaining_qty_kg > 0.0001`
      ).all(body.item_id, body.from_warehouse_id);
      const itemMeta = await db.prepare("SELECT bag_weight_kg FROM items WHERE id = ?").get(body.item_id);
      const defaultBagWt = Number(itemMeta?.bag_weight_kg || 60) > 0 ? Number(itemMeta?.bag_weight_kg || 60) : 60;
      const stockWeightKg = activeLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0), 0);
      const stockBags = activeLots.reduce((s, l) => {
        if (l.remaining_bags > 0) return s + Number(l.remaining_bags);
        if (l.source_type === "PADDY_PURCHASE" && (l.purchase_bag_count || 0) > 0 && l.initial_qty_kg > 0) {
          return s + Math.round(Number(l.remaining_qty_kg) * Number(l.purchase_bag_count) / Number(l.initial_qty_kg));
        }
        return s + Math.round(Number(l.remaining_qty_kg) / (Number(l.bag_weight_kg || defaultBagWt) || defaultBagWt));
      }, 0);
      const stockValue = activeLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0) * Number(l.unit_cost_per_kg || 0), 0);
      const divisor = Number(body.unit_divisor || 75.5) > 0 ? Number(body.unit_divisor || 75.5) : 75.5;
      const transferBags = body.bag_count !== void 0 && Number(body.bag_count) >= 0 ? Math.round(Number(body.bag_count)) : Math.max(0, Math.round(Number(body.qty_kg) / defaultBagWt));
      const stockNetUnits = stockWeightKg > stockBags ? (stockWeightKg - stockBags) / divisor : 0;
      const bagUnitRate = stockNetUnits > 0 ? Number((stockValue / stockNetUnits).toFixed(4)) : 0;
      const goingNetUnits = transferBags > 0 && body.qty_kg > transferBags ? Number(((body.qty_kg - transferBags) / divisor).toFixed(4)) : 0;
      const formulaCost = bagUnitRate > 0 && goingNetUnits > 0 ? Number((bagUnitRate * goingNetUnits).toFixed(2)) : 0;
      const info = await db.prepare(
        `INSERT INTO stock_transfers (
            client_uuid, transfer_no, from_warehouse_id, to_warehouse_id, item_id, qty_kg,
            bag_count, unit_divisor, net_units, bag_unit_rate,
            costing_method, total_cost, vehicle_or_driver, notes, qr_code_uid, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        transferNo,
        body.from_warehouse_id,
        body.to_warehouse_id,
        body.item_id,
        body.qty_kg,
        transferBags,
        divisor,
        goingNetUnits,
        bagUnitRate,
        costingMethod,
        0,
        body.vehicle_or_driver || "",
        body.notes || "",
        qrUid,
        req.user.id
      );
      const transferId = Number(info.lastInsertRowid);
      const consumed = await consumeWarehouseStock({
        itemId: body.item_id,
        warehouseId: body.from_warehouse_id,
        qtyKg: body.qty_kg,
        bagCount: transferBags > 0 ? transferBags : void 0,
        costingMethod,
        movementType: "TRANSFER_OUT",
        referenceType: "STOCK_TRANSFER",
        referenceId: transferId,
        employeeId: req.user.id
      });
      const effectiveTotalCost = formulaCost > 0 ? formulaCost : consumed.totalCost;
      const effectiveAvgCost = Number((effectiveTotalCost / body.qty_kg).toFixed(4));
      const effectiveBagRate = bagUnitRate > 0 ? Number(bagUnitRate.toFixed(2)) : goingNetUnits > 0 ? Number((effectiveTotalCost / goingNetUnits).toFixed(2)) : 0;
      await db.prepare("UPDATE stock_transfers SET total_cost = ?, bag_unit_rate = ? WHERE id = ?").run(
        effectiveTotalCost,
        effectiveBagRate,
        transferId
      );
      const originBatchIds = Array.from(
        new Set(consumed.consumedLots.map((c) => c.origin_batch_id).filter((id) => id != null))
      );
      const lot = await createInventoryLot({
        prefix: "LOT-TRF",
        itemId: body.item_id,
        warehouseId: body.to_warehouse_id,
        sourceType: "TRANSFER_IN",
        sourceId: transferId,
        originBatchId: originBatchIds.length > 0 ? originBatchIds[0] : null,
        qtyKg: body.qty_kg,
        bagCount: transferBags > 0 ? transferBags : void 0,
        unitCostPerKg: effectiveAvgCost,
        movementType: "TRANSFER_IN",
        employeeId: req.user.id,
        qrUid
      });
      await registerQrTag({
        qrCodeUid: qrUid,
        entityType: "STOCK_TRANSFER",
        entityId: transferId,
        entityCode: transferNo,
        payload: {
          transfer_no: transferNo,
          qty_kg: body.qty_kg,
          bag_count: transferBags,
          net_units: goingNetUnits,
          bag_unit_rate: effectiveBagRate,
          avg_cost: effectiveAvgCost,
          total_cost: effectiveTotalCost,
          lot_code: lot.lotCode
        }
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "STOCK_TRANSFER_COMPLETED",
        entityType: "STOCK_TRANSFER",
        entityId: transferNo,
        afterObj: {
          from: body.from_warehouse_id,
          to: body.to_warehouse_id,
          qty_kg: body.qty_kg,
          bag_count: transferBags,
          net_units: goingNetUnits,
          bag_unit_rate: effectiveBagRate,
          total_cost: effectiveTotalCost
        },
        deviceType: body.client_type || "WEB_PWA"
      });
      const created = await db.prepare(
        `SELECT st.*, wf.name as from_warehouse_name, wt.name as to_warehouse_name, i.name as item_name
           FROM stock_transfers st
           JOIN warehouses wf ON wf.id = st.from_warehouse_id
           JOIN warehouses wt ON wt.id = st.to_warehouse_id
           JOIN items i ON i.id = st.item_id
           WHERE st.id = ?`
      ).get(transferId);
      const physicalOnly = isPhysicalOnlyUser(req.user);
      const responseObj = {
        status: "SYNCED",
        transfer: physicalOnly ? { ...created, bag_unit_rate: 0, total_cost: 0 } : created
      };
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/stock-transfers",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/stock-transfers",
        status: "CONFLICT",
        conflictReason: err.message,
        employeeId: req.user.id
      });
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/paddy-sales", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const sales = await db.prepare(
    `SELECT ps.*, pt.name as customer_name, w.name as warehouse_name, i.name as item_name
       FROM paddy_sales ps
       JOIN parties pt ON pt.id = ps.customer_id
       JOIN warehouses w ON w.id = ps.warehouse_id
       JOIN items i ON i.id = ps.item_id
       ORDER BY ps.id DESC`
  ).all();
  const returnsRaw = await db.prepare(
    `SELECT r.*, ps.sale_no, pt.name as customer_name, i.name as item_name, w.name as warehouse_name,
              a.name as account_name, emp.full_name as created_by_name
       FROM paddy_sale_returns r
       JOIN paddy_sales ps ON ps.id = r.sale_id
       JOIN parties pt ON pt.id = r.customer_id
       JOIN items i ON i.id = r.item_id
       LEFT JOIN warehouses w ON w.id = r.warehouse_id
       LEFT JOIN accounts a ON a.id = r.account_id
       LEFT JOIN employees emp ON emp.id = r.created_by
       ORDER BY r.id DESC`
  ).all();
  const returnsBySale = /* @__PURE__ */ new Map();
  for (const r of returnsRaw) {
    const sid = Number(r.sale_id);
    if (!returnsBySale.has(sid)) returnsBySale.set(sid, []);
    returnsBySale.get(sid).push(r);
  }
  res.json({
    sales: sales.map((s) => ({
      ...s,
      returned_qty_kg: Number(s.returned_qty_kg || 0),
      returned_amount: Number(s.returned_amount || 0),
      return_logs: returnsBySale.get(Number(s.id)) || []
    }))
  });
});
app.post("/api/v1/paddy-sales", authenticate, requirePermission("paddy.sale.create"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM paddy_sales").get()).nextId;
      const saleNo = `PDS-2026-${String(seq).padStart(4, "0")}`;
      const qrUid = crypto4.randomUUID();
      const costingMethod = body.costing_method || "FIFO";
      const qtyKg = Number(body.qty_kg || 0);
      if (qtyKg <= 0) {
        throw new Error("Delivered paddy weight (kg) must be greater than zero");
      }
      const juteBags = Math.max(0, Math.round(Number(body.jute_bag_count || 0)));
      const plasticBags = Math.max(0, Math.round(Number(body.plastic_bag_count || 0)));
      const resolvedBagCount = body.bag_count && Number(body.bag_count) > 0 ? Math.round(Number(body.bag_count)) : juteBags + plasticBags;
      const scaleWeightKg = Number(body.scale_weight_kg ?? qtyKg);
      const paymentWeightKg = Number(body.payment_weight_kg ?? qtyKg);
      const weightLossKg = Math.max(0, Number(body.weight_loss_kg || 0));
      const settlementUnitKg = Number(body.settlement_unit_kg || 75.5);
      const settlementRate = Number(body.settlement_rate || 0);
      const moisturePct = Number(body.moisture_pct ?? 14);
      const netSettlementWeight = Number((paymentWeightKg - weightLossKg).toFixed(3));
      const hasFormula = settlementRate > 0 && settlementUnitKg > 0;
      if (hasFormula && netSettlementWeight <= 0) {
        throw new Error("Net settlement weight (Payment Weight - Weight Loss) must be greater than zero");
      }
      if (!hasFormula && Number(body.rate_per_kg || 0) <= 0) {
        throw new Error("Valid paddy settlement rate or rate per kg is required");
      }
      const totalAmount = hasFormula ? Number((netSettlementWeight / settlementUnitKg * settlementRate).toFixed(2)) : Number((qtyKg * Number(body.rate_per_kg || 0)).toFixed(2));
      const effectiveRatePerKg = hasFormula ? Number((totalAmount / (paymentWeightKg > 0 ? paymentWeightKg : qtyKg)).toFixed(4)) : Number(body.rate_per_kg || 0);
      const effectiveSettlementRate = hasFormula ? settlementRate : Number((effectiveRatePerKg * settlementUnitKg).toFixed(2));
      const paidAmt = Math.min(totalAmount, Math.max(0, Number(body.paid_amount || 0)));
      const payStatus = paidAmt <= 0 ? "UNPAID" : paidAmt >= totalAmount ? "PAID" : "PARTIAL";
      const preferredLotId = body.preferred_lot_id && Number(body.preferred_lot_id) > 0 ? Number(body.preferred_lot_id) : void 0;
      const info = await db.prepare(
        `INSERT INTO paddy_sales (
            client_uuid, sale_no, customer_id, warehouse_id, item_id, source_lot_id,
            challan_no, bag_count, jute_bag_count, plastic_bag_count, extra_torn_bags, moisture_pct,
            scale_weight_kg, qty_kg, payment_weight_kg, weight_loss_kg,
            settlement_unit_kg, settlement_rate, rate_per_kg,
            total_amount, costing_method, cogs_amount, paid_amount, payment_status,
            vehicle_no, notes, qr_code_uid, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        saleNo,
        body.customer_id,
        body.warehouse_id,
        body.item_id,
        preferredLotId ?? null,
        body.challan_no || "",
        resolvedBagCount,
        juteBags,
        plasticBags,
        moisturePct,
        scaleWeightKg,
        qtyKg,
        paymentWeightKg,
        weightLossKg,
        settlementUnitKg,
        effectiveSettlementRate,
        effectiveRatePerKg,
        totalAmount,
        costingMethod,
        0,
        paidAmt,
        payStatus,
        body.vehicle_no || "",
        body.notes || "",
        qrUid,
        req.user.id
      );
      const saleId = Number(info.lastInsertRowid);
      let pendingLotRow;
      if (preferredLotId) {
        pendingLotRow = await db.prepare("SELECT id, weight_pending, remaining_bags, source_type, source_id, chatal_batch_id FROM inventory_lots WHERE id = ?").get(preferredLotId);
      }
      let consumedTotalCost = 0;
      let extraTornThisSale = 0;
      let resolvedSourceLotId = preferredLotId ?? null;
      let resolvedChatalBatchId = body.chatal_batch_id && Number(body.chatal_batch_id) > 0 ? Number(body.chatal_batch_id) : pendingLotRow?.chatal_batch_id ?? (pendingLotRow?.source_type === "CHATAL_YARD" ? pendingLotRow.source_id : null) ?? null;
      if (pendingLotRow && Number(pendingLotRow.weight_pending || 0) === 1) {
        const closeLot = body.close_pending_lot !== void 0 ? Boolean(body.close_pending_lot) : resolvedBagCount >= Number(pendingLotRow.remaining_bags || 0);
        const pendingRes = await consumePendingWeightLot({
          lotId: pendingLotRow.id,
          qtyKg,
          bagCount: resolvedBagCount,
          closeLot,
          movementType: "DIRECT_SALE_OUT",
          referenceType: "PADDY_SALE",
          referenceId: saleId,
          employeeId: req.user.id
        });
        consumedTotalCost = pendingRes.totalCost;
        extraTornThisSale = pendingRes.extraTornThisExit;
        if (!resolvedChatalBatchId) {
          resolvedChatalBatchId = pendingRes.consumedLot.chatal_batch_id ?? null;
        }
        if (pendingLotRow.source_type === "DRYING_OUTPUT" && pendingLotRow.source_id) {
          await db.prepare(
            `UPDATE paddy_drying_batches
               SET exit_settlement_unit_kg = ?, exit_settlement_rate = ?, exit_total_value = COALESCE(exit_total_value, 0) + ?
               WHERE id = ?`
          ).run(settlementUnitKg, effectiveSettlementRate, totalAmount, pendingLotRow.source_id);
        }
      } else {
        const consumed = await consumeWarehouseStock({
          itemId: body.item_id,
          warehouseId: body.warehouse_id,
          qtyKg,
          bagCount: resolvedBagCount > 0 ? resolvedBagCount : void 0,
          preferredLotId,
          costingMethod,
          movementType: "DIRECT_SALE_OUT",
          referenceType: "PADDY_SALE",
          referenceId: saleId,
          employeeId: req.user.id
        });
        consumedTotalCost = consumed.totalCost;
        if (!resolvedSourceLotId && consumed.consumedLots.length > 0) {
          resolvedSourceLotId = consumed.consumedLots[0].lot_id;
        }
        if (!resolvedChatalBatchId && consumed.consumedLots.length > 0) {
          const hit = consumed.consumedLots.find((c) => Number(c.chatal_batch_id || 0) > 0);
          if (hit?.chatal_batch_id) resolvedChatalBatchId = hit.chatal_batch_id;
        }
      }
      await db.prepare("UPDATE paddy_sales SET cogs_amount = ?, source_lot_id = ?, extra_torn_bags = ?, chatal_batch_id = ? WHERE id = ?").run(consumedTotalCost, resolvedSourceLotId, extraTornThisSale, resolvedChatalBatchId, saleId);
      const dueAmt = totalAmount - paidAmt;
      await db.prepare("UPDATE parties SET current_balance = current_balance + ? WHERE id = ?").run(dueAmt, body.customer_id);
      const jeLines = [
        { accountCode: "1100", debit: dueAmt, credit: 0, partyId: body.customer_id },
        { accountCode: "4002", debit: 0, credit: totalAmount },
        { accountCode: "5001", debit: consumedTotalCost, credit: 0 },
        { accountCode: "1200", debit: 0, credit: consumedTotalCost }
      ];
      if (paidAmt > 0) jeLines.push({ accountCode: "1001", debit: paidAmt, credit: 0, partyId: body.customer_id });
      await postJournalEntry({
        description: `Direct Paddy Sale ${saleNo} (${qtyKg} kg, ${resolvedBagCount} bags)`,
        referenceType: "PADDY_SALE",
        referenceId: saleId,
        employeeId: req.user.id,
        lines: jeLines
      });
      const cust = await db.prepare("SELECT name FROM parties WHERE id = ?").get(body.customer_id);
      const itemInfo = await db.prepare("SELECT name FROM items WHERE id = ?").get(body.item_id);
      const whInfo = await db.prepare("SELECT name FROM warehouses WHERE id = ?").get(body.warehouse_id);
      await registerQrTag({
        qrCodeUid: qrUid,
        entityType: "PADDY_SALE",
        entityId: saleId,
        entityCode: saleNo,
        payload: {
          sale_no: saleNo,
          customer: cust?.name || String(body.customer_id),
          variety: itemInfo?.name || String(body.item_id),
          godown: whInfo?.name || String(body.warehouse_id),
          bag_count: resolvedBagCount,
          qty_kg: qtyKg,
          settlement_unit_kg: settlementUnitKg,
          settlement_rate: effectiveSettlementRate,
          total_amount: totalAmount,
          vehicle_no: body.vehicle_no || ""
        }
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "DIRECT_PADDY_SALE",
        entityType: "PADDY_SALE",
        entityId: saleNo,
        afterObj: { qty_kg: qtyKg, bag_count: resolvedBagCount, extra_torn_bags: extraTornThisSale, total_amount: totalAmount, cogs: consumedTotalCost },
        deviceType: body.client_type || "WEB_PWA"
      });
      const created = await db.prepare(
        `SELECT ps.*, pt.name as customer_name, w.name as warehouse_name, i.name as item_name
           FROM paddy_sales ps
           JOIN parties pt ON pt.id = ps.customer_id
           JOIN warehouses w ON w.id = ps.warehouse_id
           JOIN items i ON i.id = ps.item_id
           WHERE ps.id = ?`
      ).get(saleId);
      const responseObj = { status: "SYNCED", sale: created };
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/paddy-sales",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/paddy-sales/:id/return", authenticate, requirePermission("paddy.sale.create"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const saleId = Number(req.params.id);
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const returnType = body.return_type === "FINANCIAL_ADJUSTMENT" ? "FINANCIAL_ADJUSTMENT" : "PHYSICAL_RETURN";
  const returnQtyKg = returnType === "FINANCIAL_ADJUSTMENT" ? 0 : Math.max(0, Number(body.return_qty_kg || 0));
  if (returnType === "PHYSICAL_RETURN" && (!Number.isFinite(returnQtyKg) || returnQtyKg <= 0)) {
    res.status(400).json({ error: "Return quantity (kg) must be greater than zero" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const sale = await db.prepare(
        `SELECT ps.*, pt.name as customer_name, w.name as warehouse_name, i.name as item_name
           FROM paddy_sales ps
           JOIN parties pt ON pt.id = ps.customer_id
           JOIN warehouses w ON w.id = ps.warehouse_id
           JOIN items i ON i.id = ps.item_id
           WHERE ps.id = ?`
      ).get(saleId);
      if (!sale) throw new Error("Direct paddy sale record not found");
      const maxReturnableQty = Math.max(0, Number((Number(sale.qty_kg) - Number(sale.returned_qty_kg || 0)).toFixed(3)));
      if (returnType === "PHYSICAL_RETURN" && returnQtyKg > maxReturnableQty + 0.01) {
        throw new Error(
          `Cannot return ${returnQtyKg.toFixed(2)} kg \u2014 only ${maxReturnableQty.toFixed(2)} kg remains returnable on ${sale.sale_no}`
        );
      }
      const maxReturnableAmt = Math.max(0, Number((Number(sale.total_amount) - Number(sale.returned_amount || 0)).toFixed(2)));
      const proportionalAmt = returnQtyKg > 0 && Number(sale.qty_kg) > 0 ? Number((returnQtyKg / Number(sale.qty_kg) * Number(sale.total_amount)).toFixed(2)) : 0;
      const returnAmount = body.return_amount && Number(body.return_amount) > 0 ? Math.min(maxReturnableAmt, Number(Number(body.return_amount).toFixed(2))) : Math.min(maxReturnableAmt, proportionalAmt);
      if (returnAmount <= 0) {
        throw new Error("Return / adjustment amount must be greater than zero (or exceeds remaining sale value)");
      }
      const juteRet = Math.max(0, Math.round(Number(body.return_jute_bags || 0)));
      const plasticRet = Math.max(0, Math.round(Number(body.return_plastic_bags || 0)));
      const explicitTotalRet = Math.max(0, Math.round(Number(body.return_bags || 0)));
      const returnBags = returnType === "FINANCIAL_ADJUSTMENT" ? 0 : juteRet + plasticRet > 0 ? juteRet + plasticRet : explicitTotalRet;
      const finalJuteRet = juteRet + plasticRet > 0 ? juteRet : returnBags;
      const finalPlasticRet = juteRet + plasticRet > 0 ? plasticRet : 0;
      const refundMode = body.refund_mode === "CASH_REFUND" ? "CASH_REFUND" : "ADJUST_RECEIVABLE";
      let accRow;
      if (refundMode === "CASH_REFUND") {
        accRow = body.account_id ? await db.prepare("SELECT id, account_code, name FROM accounts WHERE id = ?").get(Number(body.account_id)) : await db.prepare("SELECT id, account_code, name FROM accounts WHERE account_code = '1001' LIMIT 1").get();
        if (!accRow) throw new Error("Refund account not found");
      }
      const cogsReversal = returnType === "PHYSICAL_RETURN" && Number(sale.qty_kg) > 0 && Number(sale.cogs_amount || 0) > 0 ? Number((returnQtyKg / Number(sale.qty_kg) * Number(sale.cogs_amount)).toFixed(2)) : 0;
      const retSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM paddy_sale_returns").get()).nextId;
      const returnNo = `PSR-2026-${String(retSeq).padStart(4, "0")}`;
      const retIns = await db.prepare(
        `INSERT INTO paddy_sale_returns (
            client_uuid, return_no, sale_id, customer_id, item_id, warehouse_id,
            return_type, return_qty_kg, return_bags, return_jute_bags, return_plastic_bags,
            return_amount, cogs_reversed, refund_mode, account_id, reason, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        returnNo,
        saleId,
        sale.customer_id,
        sale.item_id,
        sale.warehouse_id,
        returnType,
        returnQtyKg,
        returnBags,
        finalJuteRet,
        finalPlasticRet,
        returnAmount,
        cogsReversal,
        refundMode,
        accRow?.id ?? null,
        String(body.reason || "").trim(),
        req.user.id
      );
      const returnId = Number(retIns.lastInsertRowid);
      if (returnType === "PHYSICAL_RETURN" && returnQtyKg > 0) {
        let restoredToOriginal = false;
        if (sale.source_lot_id) {
          const origLot = await db.prepare("SELECT id, warehouse_id, weight_pending, unit_cost_per_kg FROM inventory_lots WHERE id = ?").get(sale.source_lot_id);
          if (origLot && Number(origLot.weight_pending || 0) === 0) {
            await db.prepare(
              `UPDATE inventory_lots
                 SET remaining_qty_kg = remaining_qty_kg + ?,
                     remaining_bags = remaining_bags + ?,
                     version = version + 1
                 WHERE id = ?`
            ).run(returnQtyKg, returnBags, origLot.id);
            await db.prepare(
              `INSERT INTO stock_ledger (
                  item_id, warehouse_id, lot_id, movement_type, qty_change_kg, bag_change,
                  unit_cost, total_cost, reference_type, reference_id, created_by
                ) VALUES (?, ?, ?, 'PADDY_SALE_RETURN', ?, ?, ?, ?, 'PADDY_SALE_RETURN', ?, ?)`
            ).run(
              sale.item_id,
              origLot.warehouse_id,
              origLot.id,
              returnQtyKg,
              returnBags,
              Number(origLot.unit_cost_per_kg || 0),
              cogsReversal,
              returnId,
              req.user.id
            );
            restoredToOriginal = true;
          }
        }
        if (!restoredToOriginal) {
          await createInventoryLot({
            prefix: "LOT-PRET",
            itemId: sale.item_id,
            warehouseId: sale.warehouse_id,
            qtyKg: returnQtyKg,
            bagCount: returnBags,
            unitCostPerKg: returnQtyKg > 0 ? Number((cogsReversal / returnQtyKg).toFixed(4)) : 0,
            sourceType: "PADDY_SALE_RETURN",
            sourceId: returnId,
            employeeId: req.user.id,
            movementType: "PADDY_SALE_RETURN",
            moisturePct: Number(sale.moisture_pct || 14)
          });
        }
      }
      const nextReturnedQty = Number((Number(sale.returned_qty_kg || 0) + returnQtyKg).toFixed(3));
      const nextReturnedAmt = Number((Number(sale.returned_amount || 0) + returnAmount).toFixed(2));
      const netTotalAfter = Math.max(0, Number((Number(sale.total_amount) - nextReturnedAmt).toFixed(2)));
      const nextStatus = Number(sale.paid_amount || 0) >= netTotalAfter - 0.01 ? "PAID" : Number(sale.paid_amount || 0) > 0 ? "PARTIAL" : "UNPAID";
      await db.prepare("UPDATE paddy_sales SET returned_qty_kg = ?, returned_amount = ?, payment_status = ? WHERE id = ?").run(nextReturnedQty, nextReturnedAmt, nextStatus, saleId);
      if (refundMode === "ADJUST_RECEIVABLE") {
        await db.prepare("UPDATE parties SET current_balance = current_balance - ? WHERE id = ?").run(returnAmount, sale.customer_id);
      }
      const jeLines = [
        { accountCode: "4002", debit: returnAmount, credit: 0 },
        {
          accountCode: refundMode === "CASH_REFUND" && accRow ? accRow.account_code : "1100",
          debit: 0,
          credit: returnAmount,
          partyId: refundMode === "ADJUST_RECEIVABLE" ? sale.customer_id : null
        }
      ];
      if (returnType === "PHYSICAL_RETURN" && cogsReversal > 0) {
        jeLines.push({ accountCode: "1200", debit: cogsReversal, credit: 0 });
        jeLines.push({ accountCode: "5001", debit: 0, credit: cogsReversal });
      }
      await postJournalEntry({
        description: returnType === "FINANCIAL_ADJUSTMENT" ? `Paddy Sale Adjustment ${returnNo} against ${sale.sale_no} (\u09F3${returnAmount})` : `Paddy Sale Return ${returnNo} against ${sale.sale_no} (${returnQtyKg} kg)`,
        referenceType: "PADDY_SALE_RETURN",
        referenceId: returnId,
        employeeId: req.user.id,
        lines: jeLines
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "PADDY_SALE_RETURNED",
        entityType: "PADDY_SALE_RETURN",
        entityId: returnNo,
        afterObj: {
          sale_no: sale.sale_no,
          return_type: returnType,
          return_qty_kg: returnQtyKg,
          return_amount: returnAmount,
          refund_mode: refundMode
        }
      });
      const returnRecord = await db.prepare(
        `SELECT r.*, ps.sale_no, pt.name as customer_name, i.name as item_name, w.name as warehouse_name,
                  a.name as account_name, emp.full_name as created_by_name
           FROM paddy_sale_returns r
           JOIN paddy_sales ps ON ps.id = r.sale_id
           JOIN parties pt ON pt.id = r.customer_id
           JOIN items i ON i.id = r.item_id
           LEFT JOIN warehouses w ON w.id = r.warehouse_id
           LEFT JOIN accounts a ON a.id = r.account_id
           LEFT JOIN employees emp ON emp.id = r.created_by
           WHERE r.id = ?`
      ).get(returnId);
      const responseObj = { status: "SYNCED", return_record: returnRecord };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: `/api/v1/paddy-sales/${saleId}/return`,
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/drying-batches", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const batches = await db.prepare(
    `SELECT d.*, ws.name as source_warehouse_name, wd.name as dest_warehouse_name, i.name as item_name,
              pp.purchase_no, sp.name as supplier_name,
              l.id as lot_id, l.lot_code, COALESCE(l.remaining_bags, 0) as remaining_bags,
              COALESCE(l.pending_cost_total, 0) as pending_cost_total
       FROM paddy_drying_batches d
       JOIN warehouses ws ON ws.id = d.source_warehouse_id
       JOIN warehouses wd ON wd.id = d.dest_warehouse_id
       JOIN items i ON i.id = d.item_id
       LEFT JOIN paddy_purchases pp ON pp.id = d.purchase_id
       LEFT JOIN parties sp ON sp.id = pp.supplier_id
       LEFT JOIN inventory_lots l ON l.source_type = 'DRYING_OUTPUT' AND l.source_id = d.id
       ORDER BY d.id DESC`
  ).all();
  res.json({ drying_batches: batches });
});
app.post("/api/v1/drying-batches", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const isWeightPending = Boolean(body.weight_pending);
  const inputQtyKg = Number(body.input_qty_kg || 0);
  const inputBags = Math.max(0, Math.round(Number(body.input_bags || 0)));
  const outputBags = Math.max(0, Math.round(Number(body.output_bags || 0)));
  const outputQtyKg = isWeightPending ? 0 : Number(body.output_qty_kg || 0);
  if (inputQtyKg <= 0) {
    res.status(400).json({ error: "Wet input paddy weight (kg) must be positive" });
    return;
  }
  if (isWeightPending) {
    if (outputBags <= 0) {
      res.status(400).json({ error: "Stored bag count is required when saving unweighed dried paddy to godown" });
      return;
    }
  } else if (outputQtyKg > inputQtyKg || outputQtyKg <= 0) {
    res.status(400).json({ error: "Dried output weight must be positive and cannot exceed wet input weight" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM paddy_drying_batches").get()).nextId;
      const dryingNo = `DRY-2026-${String(seq).padStart(4, "0")}`;
      const qrUid = crypto4.randomUUID();
      const moistureLossKg = isWeightPending ? 0 : Number((inputQtyKg - outputQtyKg).toFixed(3));
      const fuelCost = Number(body.fuel_power_cost || 0);
      const laborCost = Number(body.labor_cost || 0);
      const initialStatus = isWeightPending ? "PENDING_WEIGHT" : "COMPLETED";
      const info = await db.prepare(
        `INSERT INTO paddy_drying_batches (
            client_uuid, drying_no, source_warehouse_id, dest_warehouse_id, item_id, drying_method,
            input_qty_kg, input_bags, output_bags, dispatched_bags, extra_torn_bags, weight_pending,
            initial_moisture_pct, final_moisture_pct, output_qty_kg, moisture_loss_kg,
            fuel_power_cost, labor_cost, input_paddy_cost, output_unit_cost_per_kg,
            exit_settlement_unit_kg, exit_settlement_rate, exit_total_value, notes, status, qr_code_uid, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, 0, 0, 75.5, 0, 0, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        dryingNo,
        body.source_warehouse_id,
        body.dest_warehouse_id,
        body.item_id,
        body.drying_method,
        inputQtyKg,
        inputBags,
        outputBags,
        isWeightPending ? 1 : 0,
        Number(body.initial_moisture_pct || 0),
        Number(body.final_moisture_pct || 0),
        outputQtyKg,
        moistureLossKg,
        fuelCost,
        laborCost,
        body.notes || "",
        initialStatus,
        qrUid,
        req.user.id
      );
      let resolvedPreferredLotId = body.preferred_lot_id ? Number(body.preferred_lot_id) : void 0;
      if (!resolvedPreferredLotId && body.purchase_id) {
        const purLot = await db.prepare(
          `SELECT id FROM inventory_lots
             WHERE source_type = 'PADDY_PURCHASE' AND source_id = ? AND warehouse_id = ? AND item_id = ? AND remaining_qty_kg > 0.0001
             ORDER BY id ASC LIMIT 1`
        ).get(Number(body.purchase_id), body.source_warehouse_id, body.item_id);
        if (purLot) resolvedPreferredLotId = purLot.id;
      }
      const dryingId = Number(info.lastInsertRowid);
      const consumed = await consumeWarehouseStock({
        itemId: body.item_id,
        warehouseId: body.source_warehouse_id,
        qtyKg: inputQtyKg,
        bagCount: inputBags > 0 ? inputBags : void 0,
        preferredLotId: resolvedPreferredLotId,
        costingMethod: "FIFO",
        movementType: "DRYING_OUT",
        referenceType: "DRYING_BATCH",
        referenceId: dryingId,
        employeeId: req.user.id
      });
      const totalCapitalizedCost = Number((consumed.totalCost + fuelCost + laborCost).toFixed(2));
      const outputUnitCost = !isWeightPending && outputQtyKg > 0 ? Number((totalCapitalizedCost / outputQtyKg).toFixed(4)) : 0;
      const autoPurchaseLot = consumed.consumedLots.find((c) => c.source_type === "PADDY_PURCHASE" && Number(c.source_id || 0) > 0);
      const resolvedPurchaseId = body.purchase_id ? Number(body.purchase_id) : autoPurchaseLot?.source_id ? Number(autoPurchaseLot.source_id) : null;
      await db.prepare("UPDATE paddy_drying_batches SET input_paddy_cost = ?, output_unit_cost_per_kg = ?, purchase_id = ? WHERE id = ?").run(consumed.totalCost, outputUnitCost, resolvedPurchaseId, dryingId);
      await createInventoryLot({
        prefix: "LOT-DRY",
        itemId: body.item_id,
        warehouseId: body.dest_warehouse_id,
        sourceType: "DRYING_OUTPUT",
        sourceId: dryingId,
        qtyKg: outputQtyKg,
        bagCount: outputBags > 0 ? outputBags : void 0,
        unitCostPerKg: outputUnitCost,
        moisturePct: Number(body.final_moisture_pct || 0),
        weightPending: isWeightPending,
        pendingCostTotal: isWeightPending ? totalCapitalizedCost : 0,
        movementType: "DRYING_IN",
        employeeId: req.user.id,
        qrUid
      });
      if (fuelCost + laborCost > 0) {
        await postJournalEntry({
          description: `Paddy Drying Overhead ${dryingNo} (${body.drying_method})`,
          referenceType: "DRYING_BATCH",
          referenceId: dryingId,
          employeeId: req.user.id,
          lines: [
            { accountCode: "1200", debit: fuelCost + laborCost, credit: 0 },
            { accountCode: "1001", debit: 0, credit: fuelCost + laborCost }
          ]
        });
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: isWeightPending ? "DRYING_STORED_UNWEIGHED" : "DRYING_BATCH_COMPLETED",
        entityType: "DRYING_BATCH",
        entityId: dryingNo,
        afterObj: {
          input_kg: inputQtyKg,
          output_kg: outputQtyKg,
          output_bags: outputBags,
          weight_pending: isWeightPending,
          loss_kg: moistureLossKg,
          output_unit_cost: outputUnitCost
        },
        deviceType: body.client_type || "WEB_PWA"
      });
      const created = await db.prepare(
        `SELECT d.*, ws.name as source_warehouse_name, wd.name as dest_warehouse_name, i.name as item_name,
                  pp.purchase_no, sp.name as supplier_name,
                  l.id as lot_id, l.lot_code, COALESCE(l.remaining_bags, 0) as remaining_bags,
                  COALESCE(l.pending_cost_total, 0) as pending_cost_total
           FROM paddy_drying_batches d
           JOIN warehouses ws ON ws.id = d.source_warehouse_id
           JOIN warehouses wd ON wd.id = d.dest_warehouse_id
           JOIN items i ON i.id = d.item_id
           LEFT JOIN paddy_purchases pp ON pp.id = d.purchase_id
           LEFT JOIN parties sp ON sp.id = pp.supplier_id
           LEFT JOIN inventory_lots l ON l.source_type = 'DRYING_OUTPUT' AND l.source_id = d.id
           WHERE d.id = ?`
      ).get(dryingId);
      const responseObj = { status: "SYNCED", drying_batch: created };
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/drying-batches",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/drying-batches/:id/weigh-out", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const dryingId = Number(req.params.id);
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const qtyKg = Number(body.qty_kg || 0);
  const exitBags = Math.max(0, Math.round(Number(body.exit_bags ?? body.bag_count ?? 0)));
  if (qtyKg <= 0) {
    res.status(400).json({ error: "Exit weight (kg) must be greater than zero" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const lot = await db.prepare("SELECT * FROM inventory_lots WHERE source_type = 'DRYING_OUTPUT' AND source_id = ? LIMIT 1").get(dryingId);
      if (!lot) {
        throw new Error("Linked drying inventory lot not found");
      }
      if (Number(lot.weight_pending || 0) !== 1) {
        throw new Error(`Drying lot ${lot.lot_code} is already weighed/closed`);
      }
      const closeLot = body.close_lot !== void 0 ? Boolean(body.close_lot) : exitBags >= Number(lot.remaining_bags || 0);
      const consumed = await consumePendingWeightLot({
        lotId: lot.id,
        qtyKg,
        bagCount: exitBags,
        closeLot,
        movementType: "DRYING_WEIGH_OUT",
        referenceType: "DRYING_BATCH",
        referenceId: dryingId,
        employeeId: req.user.id
      });
      const targetWhId = body.dest_warehouse_id && Number(body.dest_warehouse_id) > 0 ? Number(body.dest_warehouse_id) : lot.warehouse_id;
      const weighedLot = await createInventoryLot({
        prefix: "LOT-WGH",
        itemId: lot.item_id,
        warehouseId: targetWhId,
        sourceType: "DRYING_WEIGHED_IN",
        sourceId: dryingId,
        qtyKg,
        bagCount: exitBags,
        packSizeKg: exitBags > 0 ? Number((qtyKg / exitBags).toFixed(2)) : 60,
        unitCostPerKg: consumed.avgUnitCost,
        moisturePct: lot.moisture_pct,
        movementType: "DRYING_WEIGH_IN",
        employeeId: req.user.id
      });
      const weightLossKg = Math.max(0, Number(body.weight_loss_kg || 0));
      const settlementUnitKg = Number(body.settlement_unit_kg || 75.5) > 0 ? Number(body.settlement_unit_kg || 75.5) : 75.5;
      const settlementRate = Math.max(0, Number(body.settlement_rate || 0));
      const netSettleWt = Math.max(0, qtyKg - weightLossKg);
      const exitTotalVal = settlementRate > 0 && netSettleWt > 0 ? Number((netSettleWt / settlementUnitKg * settlementRate).toFixed(2)) : 0;
      await db.prepare(
        `UPDATE paddy_drying_batches
           SET exit_settlement_unit_kg = ?, exit_settlement_rate = ?,
               exit_total_value = COALESCE(exit_total_value, 0) + ?,
               notes = CASE WHEN ? != '' THEN ? ELSE notes END
           WHERE id = ?`
      ).run(settlementUnitKg, settlementRate, exitTotalVal, body.notes || "", body.notes || "", dryingId);
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "DRYING_WEIGH_OUT_STOCKED",
        entityType: "DRYING_BATCH",
        entityId: String(dryingId),
        afterObj: {
          weighed_lot_code: weighedLot.lotCode,
          qty_kg: qtyKg,
          exit_bags: exitBags,
          extra_torn_this_exit: consumed.extraTornThisExit,
          exit_settlement_rate: settlementRate,
          exit_total_value: exitTotalVal,
          closed: consumed.closed
        }
      });
      const updated = await db.prepare(
        `SELECT d.*, ws.name as source_warehouse_name, wd.name as dest_warehouse_name, i.name as item_name,
                  pp.purchase_no, sp.name as supplier_name,
                  l.id as lot_id, l.lot_code, COALESCE(l.remaining_bags, 0) as remaining_bags,
                  COALESCE(l.pending_cost_total, 0) as pending_cost_total
           FROM paddy_drying_batches d
           JOIN warehouses ws ON ws.id = d.source_warehouse_id
           JOIN warehouses wd ON wd.id = d.dest_warehouse_id
           JOIN items i ON i.id = d.item_id
           LEFT JOIN paddy_purchases pp ON pp.id = d.purchase_id
           LEFT JOIN parties sp ON sp.id = pp.supplier_id
           LEFT JOIN inventory_lots l ON l.source_type = 'DRYING_OUTPUT' AND l.source_id = d.id
           WHERE d.id = ?`
      ).get(dryingId);
      return { status: "SYNCED", drying_batch: updated, weighed_lot: weighedLot, consumed };
    })();
    res.status(200).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/drying-batches/:id/close-pending", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const dryingId = Number(req.params.id);
  try {
    const result = await db.transaction(async () => {
      const lot = await db.prepare("SELECT * FROM inventory_lots WHERE source_type = 'DRYING_OUTPUT' AND source_id = ? LIMIT 1").get(dryingId);
      if (!lot || Number(lot.weight_pending || 0) !== 1) {
        throw new Error("No open pending-weight drying lot found");
      }
      const remCost = Number(lot.pending_cost_total || 0);
      if (remCost > 0.01) {
        await postJournalEntry({
          description: `Drying Loss / Unweighed Lot Closure ${lot.lot_code}`,
          referenceType: "DRYING_BATCH",
          referenceId: dryingId,
          employeeId: req.user.id,
          lines: [
            { accountCode: "5200", debit: remCost, credit: 0 },
            { accountCode: "1200", debit: 0, credit: remCost }
          ]
        });
      }
      await db.prepare("UPDATE inventory_lots SET weight_pending = 0, remaining_bags = 0, pending_cost_total = 0, version = version + 1 WHERE id = ?").run(lot.id);
      await db.prepare("UPDATE paddy_drying_batches SET weight_pending = 0, status = 'COMPLETED' WHERE id = ?").run(dryingId);
      return { status: "CLOSED", drying_id: dryingId };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
async function getEnrichedChatalBatch(chatalId) {
  const b = await db.prepare(
    `SELECT c.*, w.name as chatal_warehouse_name, i.name as paddy_item_name, emp.full_name as created_by_name
       FROM chatal_batches c
       JOIN warehouses w ON w.id = c.chatal_warehouse_id
       JOIN items i ON i.id = c.paddy_item_id
       LEFT JOIN employees emp ON emp.id = c.created_by
       WHERE c.id = ?`
  ).get(chatalId);
  if (!b) return null;
  const inputs = await db.prepare(
    `SELECT ci.*, w.name as source_warehouse_name, i.name as item_name, emp.full_name as created_by_name
       FROM chatal_batch_inputs ci
       JOIN warehouses w ON w.id = ci.source_warehouse_id
       JOIN items i ON i.id = ci.paddy_item_id
       LEFT JOIN employees emp ON emp.id = ci.created_by
       WHERE ci.chatal_batch_id = ?
       ORDER BY ci.id ASC`
  ).all(chatalId);
  const expensesRaw = await db.prepare(
    `SELECT ce.*, emp.full_name as created_by_name
       FROM chatal_batch_expenses ce
       LEFT JOIN employees emp ON emp.id = ce.created_by
       WHERE ce.chatal_batch_id = ?
       ORDER BY ce.id DESC`
  ).all(chatalId);
  const expIds = expensesRaw.map((exp) => Number(exp.id));
  const expPaysByExp = /* @__PURE__ */ new Map();
  if (expIds.length > 0) {
    const placeholders = expIds.map(() => "?").join(",");
    const allExpPays = await db.prepare(
      `SELECT cep.*, a.name as account_name, emp.full_name as paid_by_name
         FROM chatal_expense_payments cep
         JOIN accounts a ON a.id = cep.account_id
         LEFT JOIN employees emp ON emp.id = cep.paid_by
         WHERE cep.expense_id IN (${placeholders})
         ORDER BY cep.id DESC`
    ).all(...expIds);
    for (const p of allExpPays) {
      const eid = Number(p.expense_id);
      if (!expPaysByExp.has(eid)) expPaysByExp.set(eid, []);
      expPaysByExp.get(eid).push(p);
    }
  }
  const expenses = expensesRaw.map((exp) => ({
    ...exp,
    payment_logs: expPaysByExp.get(Number(exp.id)) || []
  }));
  const dispatches = await db.prepare(
    `SELECT cd.*, wf.name as from_warehouse_name, wt.name as dest_warehouse_name, i.name as item_name,
              l.lot_code, l.remaining_bags as lot_remaining_bags, l.remaining_qty_kg as lot_remaining_qty_kg,
              l.weight_pending as lot_weight_pending, l.pending_cost_total as lot_pending_cost_total,
              l.unit_cost_per_kg as lot_unit_cost_per_kg, emp.full_name as created_by_name
       FROM chatal_batch_dispatches cd
       JOIN warehouses wf ON wf.id = cd.from_warehouse_id
       JOIN warehouses wt ON wt.id = cd.dest_warehouse_id
       JOIN items i ON i.id = cd.paddy_item_id
       LEFT JOIN inventory_lots l ON l.id = cd.dest_lot_id
       LEFT JOIN employees emp ON emp.id = cd.created_by
       WHERE cd.chatal_batch_id = ?
       ORDER BY cd.round_no ASC, cd.id ASC`
  ).all(chatalId);
  const linkedLots = await db.prepare(
    `SELECT l.*, w.name as warehouse_name, w.warehouse_type, i.name as item_name
       FROM inventory_lots l
       JOIN warehouses w ON w.id = l.warehouse_id
       JOIN items i ON i.id = l.item_id
       WHERE l.chatal_batch_id = ?
          OR (l.source_type = 'CHATAL_YARD' AND l.source_id = ?)
       ORDER BY CASE WHEN l.source_type = 'CHATAL_YARD' THEN 0 ELSE 1 END, l.id ASC`
  ).all(chatalId, chatalId);
  const linkedSales = await db.prepare(
    `SELECT ps.*, pt.name as customer_name, w.name as warehouse_name, i.name as item_name
       FROM paddy_sales ps
       JOIN parties pt ON pt.id = ps.customer_id
       JOIN warehouses w ON w.id = ps.warehouse_id
       JOIN items i ON i.id = ps.item_id
       WHERE ps.chatal_batch_id = ?
       ORDER BY ps.id DESC`
  ).all(chatalId);
  const linkedCrushingRaw = await db.prepare(
    `SELECT pb.*, w.name as source_warehouse_name, i.name as paddy_item_name,
              pcs.raw_paddy_cost, pcs.gross_batch_cost, pcs.labor_cost as mill_labor_cost,
              pcs.electricity_cost as mill_elec_cost, pcs.fuel_boiler_cost as mill_fuel_cost,
              pcs.machinery_overhead_cost as mill_mach_cost, pcs.packaging_cost as mill_pack_cost
       FROM production_batches pb
       JOIN warehouses w ON w.id = pb.source_warehouse_id
       JOIN items i ON i.id = pb.paddy_item_id
       LEFT JOIN production_cost_sheets pcs ON pcs.batch_id = pb.id
       WHERE pb.chatal_batch_id = ?
       ORDER BY pb.id DESC`
  ).all(chatalId);
  const crushingBatchIds = linkedCrushingRaw.map((cb) => Number(cb.id));
  const salesAggByBatch = /* @__PURE__ */ new Map();
  const stockAggByBatch = /* @__PURE__ */ new Map();
  if (crushingBatchIds.length > 0) {
    const placeholders = crushingBatchIds.map(() => "?").join(",");
    const batchIdSet = new Set(crushingBatchIds);
    const [salesAggRows, stockLotRows] = await Promise.all([
      db.prepare(
        `SELECT batch_id, COALESCE(SUM(sale_amount), 0) as rev, COALESCE(SUM(cost_amount), 0) as cogs
           FROM sales_invoice_lot_allocations
           WHERE batch_id IN (${placeholders})
           GROUP BY batch_id`
      ).all(...crushingBatchIds),
      db.prepare(
        `SELECT origin_batch_id, source_type, source_id, remaining_qty_kg, unit_cost_per_kg
           FROM inventory_lots
           WHERE (origin_batch_id IN (${placeholders}) OR (source_type = 'PRODUCTION_OUTPUT' AND source_id IN (${placeholders})))
             AND remaining_qty_kg > 0.0001`
      ).all(...crushingBatchIds, ...crushingBatchIds)
    ]);
    for (const row of salesAggRows) {
      salesAggByBatch.set(Number(row.batch_id), { rev: Number(row.rev || 0), cogs: Number(row.cogs || 0) });
    }
    for (const lot of stockLotRows) {
      const matched = /* @__PURE__ */ new Set();
      if (lot.origin_batch_id != null && batchIdSet.has(Number(lot.origin_batch_id))) {
        matched.add(Number(lot.origin_batch_id));
      }
      if (lot.source_type === "PRODUCTION_OUTPUT" && lot.source_id != null && batchIdSet.has(Number(lot.source_id))) {
        matched.add(Number(lot.source_id));
      }
      const kg = Number(lot.remaining_qty_kg || 0);
      const val = kg * Number(lot.unit_cost_per_kg || 0);
      for (const bid of matched) {
        const cur = stockAggByBatch.get(bid) || { unsold_val: 0, unsold_kg: 0 };
        cur.unsold_val += val;
        cur.unsold_kg += kg;
        stockAggByBatch.set(bid, cur);
      }
    }
  }
  const linkedCrushing = linkedCrushingRaw.map((cb) => {
    const bid = Number(cb.id);
    const salesAgg = salesAggByBatch.get(bid) || { rev: 0, cogs: 0 };
    const stockAgg = stockAggByBatch.get(bid) || { unsold_val: 0, unsold_kg: 0 };
    const extraOverhead = Number(cb.mill_labor_cost || 0) + Number(cb.mill_elec_cost || 0) + Number(cb.mill_fuel_cost || 0) + Number(cb.mill_mach_cost || 0) + Number(cb.mill_pack_cost || 0);
    return {
      ...cb,
      realized_milled_revenue: Number(Number(salesAgg.rev || 0).toFixed(2)),
      unsold_milled_value: Number(Number(stockAgg.unsold_val || 0).toFixed(2)),
      unsold_milled_kg: Number(Number(stockAgg.unsold_kg || 0).toFixed(2)),
      extra_milling_overhead: Number(extraOverhead.toFixed(2))
    };
  });
  const resolveLotVal = (l) => Number(l.weight_pending || 0) === 1 ? Number(l.pending_cost_total || 0) : Number(l.remaining_qty_kg || 0) * Number(l.unit_cost_per_kg || 0);
  let chatalRemBags = 0;
  let chatalRemKg = 0;
  let chatalRemVal = 0;
  let godownRemBags = 0;
  let godownRemKg = 0;
  let godownRemVal = 0;
  for (const l of linkedLots) {
    const val = resolveLotVal(l);
    const kg = Number(l.remaining_qty_kg || 0);
    const bags = Number(l.remaining_bags || 0);
    if (kg <= 1e-4 && Number(l.weight_pending || 0) !== 1) continue;
    if (l.source_type === "CHATAL_YARD") {
      chatalRemBags += bags;
      chatalRemKg += kg;
      chatalRemVal += val;
    } else {
      godownRemBags += bags;
      godownRemKg += kg;
      godownRemVal += val;
    }
  }
  const totalPaddyCost = Number(Number(b.total_paddy_cost || 0).toFixed(2));
  const dryingCost = Number(Number(b.drying_cost || 0).toFixed(2));
  const khamalCost = Number(Number(b.khamal_cost || 0).toFixed(2));
  const otherCost = Number(Number(b.other_cost || 0).toFixed(2));
  const totalExpenses = Number((dryingCost + khamalCost + otherCost).toFixed(2));
  const totalExpensePaid = expensesRaw.reduce((s, e) => s + Number(e.paid_amount ?? e.total_amount ?? 0), 0);
  const unpaidExpenseDue = expensesRaw.reduce(
    (s, e) => s + Math.max(0, Number(e.total_amount || 0) - Number(e.paid_amount ?? e.total_amount ?? 0)),
    0
  );
  const totalCost = Number((totalPaddyCost + totalExpenses).toFixed(2));
  const directSoldBags = linkedSales.reduce((s, row) => s + Number(row.bag_count || 0), 0);
  const directSoldKg = linkedSales.reduce((s, row) => s + Number(row.qty_kg || 0), 0);
  const directSaleRevenue = linkedSales.reduce((s, row) => s + Number(row.total_amount || 0), 0);
  const directSaleCogs = linkedSales.reduce((s, row) => s + Number(row.cogs_amount || 0), 0);
  const crushingInputBags = linkedCrushing.reduce((s, row) => s + Number(row.input_bag_count || 0), 0);
  const crushingInputKg = linkedCrushing.reduce((s, row) => s + Number(row.input_paddy_qty_kg || 0), 0);
  const crushingPaddyCost = linkedCrushing.reduce((s, row) => s + Number(row.raw_paddy_cost || row.paddy_formula_cost || 0), 0);
  const crushingExtraOverhead = linkedCrushing.reduce((s, row) => s + Number(row.extra_milling_overhead || 0), 0);
  const crushingMilledRevenue = linkedCrushing.reduce((s, row) => s + Number(row.realized_milled_revenue || 0), 0);
  const crushingUnsoldValue = linkedCrushing.reduce((s, row) => s + Number(row.unsold_milled_value || 0), 0);
  const crushingWipValue = linkedCrushing.reduce(
    (s, row) => row.status === "IN_PROGRESS" ? s + Number(row.raw_paddy_cost || row.paddy_formula_cost || 0) + Number(row.extra_milling_overhead || 0) : s,
    0
  );
  const crushingNetContribution = Number(
    (crushingMilledRevenue + crushingUnsoldValue + crushingWipValue - crushingExtraOverhead).toFixed(2)
  );
  const remainingPaddyValue = Number((chatalRemVal + godownRemVal).toFixed(2));
  const totalRealizedRevenue = Number((directSaleRevenue + crushingMilledRevenue).toFixed(2));
  const totalProjectedValue = Number((directSaleRevenue + crushingNetContribution + remainingPaddyValue).toFixed(2));
  const netProfitLoss = Number((totalProjectedValue - totalCost).toFixed(2));
  const realizedProfitLoss = Number((directSaleRevenue + crushingMilledRevenue - crushingExtraOverhead - totalCost).toFixed(2));
  return {
    ...b,
    inputs,
    expenses,
    dispatches,
    linked_lots: linkedLots,
    linked_sales: linkedSales,
    linked_crushing: linkedCrushing,
    pnl: {
      total_intake_bags: Number(b.total_intake_bags || 0),
      total_intake_kg: Number(Number(b.total_intake_kg || 0).toFixed(2)),
      total_paddy_cost: totalPaddyCost,
      drying_cost: dryingCost,
      khamal_cost: khamalCost,
      other_cost: otherCost,
      total_expenses: totalExpenses,
      total_expense_paid: Number(totalExpensePaid.toFixed(2)),
      unpaid_expense_due: Number(unpaidExpenseDue.toFixed(2)),
      total_cost: totalCost,
      chatal_remaining_bags: chatalRemBags,
      chatal_remaining_kg: Number(chatalRemKg.toFixed(2)),
      chatal_remaining_value: Number(chatalRemVal.toFixed(2)),
      godown_remaining_bags: godownRemBags,
      godown_remaining_kg: Number(godownRemKg.toFixed(2)),
      godown_remaining_value: Number(godownRemVal.toFixed(2)),
      remaining_paddy_value: remainingPaddyValue,
      direct_sales_count: linkedSales.length,
      direct_sold_bags: directSoldBags,
      direct_sold_kg: Number(directSoldKg.toFixed(2)),
      direct_sale_revenue: Number(directSaleRevenue.toFixed(2)),
      direct_sale_cogs: Number(directSaleCogs.toFixed(2)),
      crushing_batch_count: linkedCrushing.length,
      crushing_input_bags: crushingInputBags,
      crushing_input_kg: Number(crushingInputKg.toFixed(2)),
      crushing_paddy_cost: Number(crushingPaddyCost.toFixed(2)),
      crushing_extra_overhead: Number(crushingExtraOverhead.toFixed(2)),
      crushing_milled_revenue: Number(crushingMilledRevenue.toFixed(2)),
      crushing_unsold_value: Number(crushingUnsoldValue.toFixed(2)),
      crushing_net_contribution: crushingNetContribution,
      total_realized_revenue: totalRealizedRevenue,
      total_projected_value: totalProjectedValue,
      net_profit_loss: netProfitLoss,
      realized_profit_loss: realizedProfitLoss
    }
  };
}
async function capitalizeExpenseOntoChatalLots(chatalId, addAmount) {
  if (addAmount <= 0) return false;
  const activeLots = await db.prepare(
    `SELECT id, source_type, remaining_qty_kg, unit_cost_per_kg, weight_pending, pending_cost_total
       FROM inventory_lots
       WHERE (chatal_batch_id = ? OR (source_type = 'CHATAL_YARD' AND source_id = ?))
         AND (remaining_qty_kg > 0.0001 OR COALESCE(weight_pending, 0) = 1)
       ORDER BY CASE WHEN source_type = 'CHATAL_YARD' THEN 0 ELSE 1 END, id ASC`
  ).all(chatalId, chatalId);
  if (activeLots.length === 0) return false;
  const chatalHoldingLots = activeLots.filter((l) => l.source_type === "CHATAL_YARD");
  const targetLots = chatalHoldingLots.length > 0 ? chatalHoldingLots : activeLots;
  const totalBaseValue = targetLots.reduce((s, l) => {
    const val = Number(l.weight_pending || 0) === 1 ? Number(l.pending_cost_total || 0) : Number(l.remaining_qty_kg || 0) * Number(l.unit_cost_per_kg || 0);
    return s + val;
  }, 0);
  let remainingAdd = Number(addAmount.toFixed(2));
  for (let idx = 0; idx < targetLots.length; idx++) {
    const lot = targetLots[idx];
    const lotVal = Number(lot.weight_pending || 0) === 1 ? Number(lot.pending_cost_total || 0) : Number(lot.remaining_qty_kg || 0) * Number(lot.unit_cost_per_kg || 0);
    const shareAmt = idx === targetLots.length - 1 ? remainingAdd : totalBaseValue > 0 ? Number((addAmount * lotVal / totalBaseValue).toFixed(2)) : Number((addAmount / targetLots.length).toFixed(2));
    remainingAdd = Number((remainingAdd - shareAmt).toFixed(2));
    if (Number(lot.weight_pending || 0) === 1) {
      await db.prepare("UPDATE inventory_lots SET pending_cost_total = pending_cost_total + ?, version = version + 1 WHERE id = ?").run(shareAmt, lot.id);
    } else if (Number(lot.remaining_qty_kg || 0) > 1e-4) {
      const nextVal = Number((lotVal + shareAmt).toFixed(4));
      const nextUnit = Number((nextVal / Number(lot.remaining_qty_kg)).toFixed(6));
      await db.prepare("UPDATE inventory_lots SET unit_cost_per_kg = ?, version = version + 1 WHERE id = ?").run(nextUnit, lot.id);
    }
  }
  return true;
}
app.get("/api/v1/chatal-batches", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const ids = await db.prepare("SELECT id FROM chatal_batches ORDER BY id DESC").all();
  const batches = (await Promise.all(ids.map((r) => getEnrichedChatalBatch(r.id)))).filter(
    (x) => x !== null
  );
  res.json({ chatal_batches: batches });
});
app.post("/api/v1/chatal-batches", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const inputRows = Array.isArray(body.inputs) ? body.inputs.filter((r) => Number(r.qty_kg || 0) > 0) : [];
  if (!body.chatal_warehouse_id || inputRows.length === 0) {
    res.status(400).json({ error: "Chatal yard warehouse and at least one paddy intake line are required" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM chatal_batches").get()).nextId;
      const chatalNo = `CHT-2026-${String(seq).padStart(4, "0")}`;
      const qrUid = crypto4.randomUUID();
      const primaryItemId = Number(body.paddy_item_id || inputRows[0].paddy_item_id);
      const initDryCost = Math.max(0, Number(body.drying_cost || 0));
      const initKhamalCost = Math.max(0, Number(body.khamal_cost || 0));
      const info = await db.prepare(
        `INSERT INTO chatal_batches (
            client_uuid, chatal_no, title, chatal_warehouse_id, paddy_item_id, status,
            total_intake_bags, total_intake_kg, total_paddy_cost, drying_cost, khamal_cost, other_cost,
            moisture_loss_kg, notes, qr_code_uid, created_by
          ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 0, 0, 0, 0, 0, 0, 0, ?, ?, ?)`
      ).run(
        clientUuid,
        chatalNo,
        String(body.title || "").trim() || chatalNo,
        body.chatal_warehouse_id,
        primaryItemId,
        String(body.notes || "").trim(),
        qrUid,
        req.user.id
      );
      const chatalId = Number(info.lastInsertRowid);
      let totalBags = 0;
      let totalKg = 0;
      let totalPaddyCost = 0;
      for (const inp of inputRows) {
        const qtyKg = Number(inp.qty_kg || 0);
        const bags = Math.max(0, Math.round(Number(inp.bag_count || 0)));
        const divisor = Number(inp.unit_divisor || 75.5) > 0 ? Number(inp.unit_divisor || 75.5) : 75.5;
        const costingMethod = inp.costing_method || "FIFO";
        const consumed = await consumeWarehouseStock({
          itemId: Number(inp.paddy_item_id || primaryItemId),
          warehouseId: inp.source_warehouse_id,
          qtyKg,
          bagCount: bags > 0 ? bags : void 0,
          preferredLotId: inp.preferred_lot_id,
          costingMethod,
          movementType: "CHATAL_INTAKE_OUT",
          referenceType: "CHATAL_BATCH",
          referenceId: chatalId,
          employeeId: req.user.id
        });
        const netUnits = qtyKg > bags ? Number(((qtyKg - bags) / divisor).toFixed(4)) : 0;
        const bagRate = netUnits > 0 ? Number((consumed.totalCost / netUnits).toFixed(2)) : 0;
        const autoChatalPur = consumed.consumedLots.find((c) => c.source_type === "PADDY_PURCHASE" && Number(c.source_id || 0) > 0);
        const resolvedChatalPurchaseId = inp.purchase_id ?? (autoChatalPur?.source_id ? Number(autoChatalPur.source_id) : null);
        await db.prepare(
          `INSERT INTO chatal_batch_inputs (
              chatal_batch_id, source_warehouse_id, paddy_item_id, purchase_id, lot_id,
              bag_count, qty_kg, unit_divisor, net_units, bag_unit_rate, paddy_cost, notes, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          chatalId,
          inp.source_warehouse_id,
          Number(inp.paddy_item_id || primaryItemId),
          resolvedChatalPurchaseId,
          consumed.consumedLots[0]?.lot_id ?? null,
          bags,
          qtyKg,
          divisor,
          netUnits,
          bagRate,
          consumed.totalCost,
          String(inp.notes || "").trim(),
          req.user.id
        );
        totalBags += bags;
        totalKg += qtyKg;
        totalPaddyCost += consumed.totalCost;
      }
      const avgUnitCost = totalKg > 0 ? Number((totalPaddyCost / totalKg).toFixed(6)) : 0;
      await createInventoryLot({
        prefix: "LOT-CHT",
        itemId: primaryItemId,
        warehouseId: body.chatal_warehouse_id,
        sourceType: "CHATAL_YARD",
        sourceId: chatalId,
        chatalBatchId: chatalId,
        qtyKg: Number(totalKg.toFixed(3)),
        bagCount: totalBags,
        unitCostPerKg: avgUnitCost,
        movementType: "CHATAL_INTAKE_IN",
        employeeId: req.user.id
      });
      await db.prepare("UPDATE chatal_batches SET total_intake_bags = ?, total_intake_kg = ?, total_paddy_cost = ? WHERE id = ?").run(totalBags, Number(totalKg.toFixed(3)), Number(totalPaddyCost.toFixed(2)), chatalId);
      const initExpEntries = [];
      if (initDryCost > 0) initExpEntries.push({ type: "DRYING", amount: initDryCost });
      if (initKhamalCost > 0) initExpEntries.push({ type: "KHAMAL", amount: initKhamalCost });
      if (initExpEntries.length > 0) {
        await db.prepare(
          "INSERT OR IGNORE INTO accounts (account_code, name, account_type, balance, is_system) VALUES ('2002', 'Accrued Milling & Vendor Expenses Payable', 'LIABILITY', 0, 1)"
        ).run();
        const totalInitExp = initDryCost + initKhamalCost;
        const timing = body.payment_timing === "UNPAID" || body.payment_timing === "PARTIAL" ? body.payment_timing : "PAID";
        const acc = body.account_id ? await db.prepare("SELECT id, account_code FROM accounts WHERE id = ?").get(body.account_id) : await db.prepare("SELECT id, account_code FROM accounts WHERE account_code = '1001' LIMIT 1").get();
        let remainingPaidPool = timing === "UNPAID" ? 0 : timing === "PARTIAL" ? Math.min(totalInitExp, Math.max(0, Number(body.paid_now || 0))) : totalInitExp;
        for (const itemExp of initExpEntries) {
          const paidPart = Number(Math.min(itemExp.amount, remainingPaidPool).toFixed(2));
          remainingPaidPool = Number(Math.max(0, remainingPaidPool - paidPart).toFixed(2));
          const duePart = Number((itemExp.amount - paidPart).toFixed(2));
          const pStatus = paidPart <= 0 ? "UNPAID" : duePart <= 0.01 ? "PAID" : "PARTIAL";
          const expIns = await db.prepare(
            `INSERT INTO chatal_batch_expenses (
                chatal_batch_id, expense_type, vendor_name, total_amount, payment_status, paid_amount, account_id, paid_at, notes, created_by
              ) VALUES (?, ?, '', ?, ?, ?, ?, ${paidPart > 0 ? "datetime('now')" : "NULL"}, ?, ?)`
          ).run(chatalId, itemExp.type, itemExp.amount, pStatus, paidPart, paidPart > 0 && acc ? acc.id : null, itemExp.type === "DRYING" ? "\u09AA\u09CD\u09B0\u09BE\u09A5\u09AE\u09BF\u0995 \u09A7\u09BE\u09A8 \u09B6\u09C1\u0995\u09BE\u09A8\u09CB \u0996\u09B0\u099A" : "\u09AA\u09CD\u09B0\u09BE\u09A5\u09AE\u09BF\u0995 \u0996\u09BE\u09AE\u09BE\u09B2 \u0996\u09B0\u099A", req.user.id);
          if (paidPart > 0 && acc) {
            const pSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM chatal_expense_payments").get()).nextId;
            await db.prepare(
              `INSERT INTO chatal_expense_payments (receipt_no, expense_id, chatal_batch_id, account_id, amount, payment_mode, notes, paid_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(`CEXP-2026-${String(pSeq).padStart(4, "0")}`, Number(expIns.lastInsertRowid), chatalId, acc.id, paidPart, acc.account_code === "1002" ? "BANK_TRANSFER" : "CASH", "\u09AA\u09CD\u09B0\u09BE\u09A5\u09AE\u09BF\u0995 \u099A\u09BE\u09A4\u09BE\u09B2 \u0996\u09B0\u099A", req.user.id);
          }
          await capitalizeExpenseOntoChatalLots(chatalId, itemExp.amount);
          const jeLines = [{ accountCode: "1200", debit: itemExp.amount, credit: 0 }];
          if (paidPart > 0 && acc) jeLines.push({ accountCode: acc.account_code, debit: 0, credit: paidPart });
          if (duePart > 5e-3) jeLines.push({ accountCode: "2002", debit: 0, credit: duePart });
          await postJournalEntry({
            description: `Chatal ${itemExp.type} Expense Capitalized - ${chatalNo}`,
            referenceType: "CHATAL_BATCH",
            referenceId: chatalId,
            employeeId: req.user.id,
            lines: jeLines
          });
        }
        await db.prepare("UPDATE chatal_batches SET drying_cost = ?, khamal_cost = ? WHERE id = ?").run(initDryCost, initKhamalCost, chatalId);
      }
      await registerQrTag({
        qrCodeUid: qrUid,
        entityType: "CHATAL_BATCH",
        entityId: chatalId,
        entityCode: chatalNo,
        payload: { chatal_no: chatalNo, bags: totalBags, qty_kg: totalKg, total_paddy_cost: totalPaddyCost }
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CHATAL_BATCH_CREATED",
        entityType: "CHATAL_BATCH",
        entityId: chatalNo,
        afterObj: { bags: totalBags, qty_kg: totalKg, total_paddy_cost: totalPaddyCost }
      });
      const responseObj = { status: "SYNCED", chatal_batch: await getEnrichedChatalBatch(chatalId) };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: "/api/v1/chatal-batches",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/chatal-batches/:id/inputs", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const chatalId = Number(req.params.id);
  const body = req.body;
  try {
    const result = await db.transaction(async () => {
      const chatal = await db.prepare("SELECT * FROM chatal_batches WHERE id = ?").get(chatalId);
      if (!chatal) throw new Error("Chatal batch not found");
      if (chatal.status !== "ACTIVE") throw new Error("Chatal batch is already closed");
      const qtyKg = Number(body.qty_kg || 0);
      const bags = Math.max(0, Math.round(Number(body.bag_count || 0)));
      if (qtyKg <= 0) throw new Error("Paddy weight (kg) must be greater than zero");
      const itemId = Number(body.paddy_item_id || chatal.paddy_item_id);
      const divisor = Number(body.unit_divisor || 75.5) > 0 ? Number(body.unit_divisor || 75.5) : 75.5;
      const costingMethod = body.costing_method || "FIFO";
      const consumed = await consumeWarehouseStock({
        itemId,
        warehouseId: body.source_warehouse_id,
        qtyKg,
        bagCount: bags > 0 ? bags : void 0,
        preferredLotId: body.preferred_lot_id,
        costingMethod,
        movementType: "CHATAL_INTAKE_OUT",
        referenceType: "CHATAL_BATCH",
        referenceId: chatalId,
        employeeId: req.user.id
      });
      const netUnits = qtyKg > bags ? Number(((qtyKg - bags) / divisor).toFixed(4)) : 0;
      const bagRate = netUnits > 0 ? Number((consumed.totalCost / netUnits).toFixed(2)) : 0;
      const autoExtraPur = consumed.consumedLots.find((c) => c.source_type === "PADDY_PURCHASE" && Number(c.source_id || 0) > 0);
      const resolvedExtraPurchaseId = autoExtraPur?.source_id ? Number(autoExtraPur.source_id) : null;
      await db.prepare(
        `INSERT INTO chatal_batch_inputs (
            chatal_batch_id, source_warehouse_id, paddy_item_id, purchase_id, lot_id,
            bag_count, qty_kg, unit_divisor, net_units, bag_unit_rate, paddy_cost, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        chatalId,
        body.source_warehouse_id,
        itemId,
        resolvedExtraPurchaseId,
        consumed.consumedLots[0]?.lot_id ?? null,
        bags,
        qtyKg,
        divisor,
        netUnits,
        bagRate,
        consumed.totalCost,
        String(body.notes || "").trim(),
        req.user.id
      );
      const holdingLot = await db.prepare(
        `SELECT id, remaining_qty_kg, remaining_bags, unit_cost_per_kg
           FROM inventory_lots
           WHERE source_type = 'CHATAL_YARD' AND source_id = ? AND warehouse_id = ? AND item_id = ?
           ORDER BY id DESC LIMIT 1`
      ).get(chatalId, chatal.chatal_warehouse_id, itemId);
      if (holdingLot) {
        const oldVal = Number(holdingLot.remaining_qty_kg || 0) * Number(holdingLot.unit_cost_per_kg || 0);
        const newKg = Number((Number(holdingLot.remaining_qty_kg || 0) + qtyKg).toFixed(3));
        const newBags = Number(holdingLot.remaining_bags || 0) + bags;
        const newUnitCost = newKg > 0 ? Number(((oldVal + consumed.totalCost) / newKg).toFixed(6)) : 0;
        await db.prepare(
          `UPDATE inventory_lots
             SET initial_qty_kg = initial_qty_kg + ?, remaining_qty_kg = ?,
                 initial_bags = initial_bags + ?, remaining_bags = ?,
                 unit_cost_per_kg = ?, weight_pending = 0, version = version + 1
             WHERE id = ?`
        ).run(qtyKg, newKg, bags, newBags, newUnitCost, holdingLot.id);
        await db.prepare(
          `INSERT INTO stock_ledger (
              lot_id, item_id, warehouse_id, movement_type, reference_type, reference_id,
              qty_change_kg, unit_cost_per_kg, total_cost, balance_after_kg, employee_id
            ) VALUES (?, ?, ?, 'CHATAL_INTAKE_IN', 'CHATAL_BATCH', ?, ?, ?, ?, ?, ?)`
        ).run(
          holdingLot.id,
          itemId,
          chatal.chatal_warehouse_id,
          chatalId,
          qtyKg,
          qtyKg > 0 ? Number((consumed.totalCost / qtyKg).toFixed(4)) : 0,
          consumed.totalCost,
          newKg,
          req.user.id
        );
      } else {
        await createInventoryLot({
          prefix: "LOT-CHT",
          itemId,
          warehouseId: chatal.chatal_warehouse_id,
          sourceType: "CHATAL_YARD",
          sourceId: chatalId,
          chatalBatchId: chatalId,
          qtyKg,
          bagCount: bags,
          unitCostPerKg: qtyKg > 0 ? Number((consumed.totalCost / qtyKg).toFixed(6)) : 0,
          movementType: "CHATAL_INTAKE_IN",
          employeeId: req.user.id
        });
      }
      await db.prepare(
        `UPDATE chatal_batches
           SET total_intake_bags = total_intake_bags + ?,
               total_intake_kg = total_intake_kg + ?,
               total_paddy_cost = total_paddy_cost + ?
           WHERE id = ?`
      ).run(bags, qtyKg, consumed.totalCost, chatalId);
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CHATAL_EXTRA_PADDY_POURED",
        entityType: "CHATAL_BATCH",
        entityId: chatal.chatal_no,
        afterObj: { bags, qty_kg: qtyKg, paddy_cost: consumed.totalCost }
      });
      return { status: "OK", chatal_batch: await getEnrichedChatalBatch(chatalId) };
    })();
    res.json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/chatal-batches/:id/expenses", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const chatalId = Number(req.params.id);
  const body = req.body;
  const amount = Number(Number(body.total_amount || 0).toFixed(2));
  if (amount <= 0) {
    res.status(400).json({ error: "Expense amount must be greater than zero" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const chatal = await db.prepare("SELECT id, chatal_no FROM chatal_batches WHERE id = ?").get(chatalId);
      if (!chatal) throw new Error("Chatal batch not found");
      const expType = body.expense_type || "DRYING";
      const timing = body.payment_timing === "UNPAID" || body.payment_timing === "PARTIAL" ? body.payment_timing : "PAID";
      const paidNow = timing === "UNPAID" ? 0 : timing === "PARTIAL" ? Math.min(amount, Math.max(0, Number(body.paid_now || 0))) : amount;
      const dueNow = Number((amount - paidNow).toFixed(2));
      const payStatus = paidNow <= 0 ? "UNPAID" : dueNow <= 0.01 ? "PAID" : "PARTIAL";
      let payAccountCode = "1001";
      let resolvedAccId = null;
      if (paidNow > 0) {
        const acc = body.account_id ? await db.prepare("SELECT id, account_code FROM accounts WHERE id = ?").get(body.account_id) : await db.prepare("SELECT id, account_code FROM accounts WHERE account_code = '1001' LIMIT 1").get();
        if (!acc) throw new Error("Cash/Bank account not found");
        payAccountCode = acc.account_code;
        resolvedAccId = acc.id;
      }
      await db.prepare(
        "INSERT OR IGNORE INTO accounts (account_code, name, account_type, balance, is_system) VALUES ('2002', 'Accrued Milling & Vendor Expenses Payable', 'LIABILITY', 0, 1)"
      ).run();
      const expIns = await db.prepare(
        `INSERT INTO chatal_batch_expenses (
            chatal_batch_id, expense_type, vendor_name, total_amount, payment_status, paid_amount, account_id, paid_at, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ${paidNow > 0 ? "datetime('now')" : "NULL"}, ?, ?)`
      ).run(chatalId, expType, String(body.vendor_name || "").trim(), amount, payStatus, paidNow, resolvedAccId, String(body.notes || "").trim(), req.user.id);
      const expenseId = Number(expIns.lastInsertRowid);
      if (paidNow > 0 && resolvedAccId) {
        const pSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM chatal_expense_payments").get()).nextId;
        await db.prepare(
          `INSERT INTO chatal_expense_payments (receipt_no, expense_id, chatal_batch_id, account_id, amount, payment_mode, notes, paid_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `CEXP-2026-${String(pSeq).padStart(4, "0")}`,
          expenseId,
          chatalId,
          resolvedAccId,
          paidNow,
          payAccountCode === "1002" ? "BANK_TRANSFER" : "CASH",
          body.notes || "Chatal expense payment",
          req.user.id
        );
      }
      if (expType === "DRYING") {
        await db.prepare("UPDATE chatal_batches SET drying_cost = drying_cost + ? WHERE id = ?").run(amount, chatalId);
      } else if (expType === "KHAMAL") {
        await db.prepare("UPDATE chatal_batches SET khamal_cost = khamal_cost + ? WHERE id = ?").run(amount, chatalId);
      } else {
        await db.prepare("UPDATE chatal_batches SET other_cost = other_cost + ? WHERE id = ?").run(amount, chatalId);
      }
      const capitalized = await capitalizeExpenseOntoChatalLots(chatalId, amount);
      const debitAccountCode = capitalized ? "1200" : "5100";
      const jeLines = [
        { accountCode: debitAccountCode, debit: amount, credit: 0 }
      ];
      if (paidNow > 0) jeLines.push({ accountCode: payAccountCode, debit: 0, credit: paidNow });
      if (dueNow > 5e-3) jeLines.push({ accountCode: "2002", debit: 0, credit: dueNow });
      await postJournalEntry({
        description: `Chatal ${expType} Expense - ${chatal.chatal_no}`,
        referenceType: "CHATAL_BATCH",
        referenceId: chatalId,
        employeeId: req.user.id,
        lines: jeLines
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CHATAL_EXPENSE_RECORDED",
        entityType: "CHATAL_BATCH",
        entityId: chatal.chatal_no,
        afterObj: { expense_type: expType, amount, paidNow, dueNow, capitalized }
      });
      return { status: "OK", chatal_batch: await getEnrichedChatalBatch(chatalId) };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/chatal-batches/:id/expenses/:expId/pay", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const chatalId = Number(req.params.id);
  const expId = Number(req.params.expId);
  const body = req.body;
  const payAmt = Number(Number(body.amount || 0).toFixed(2));
  if (payAmt <= 0) {
    res.status(400).json({ error: "Payment amount must be greater than zero" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const chatal = await db.prepare("SELECT id, chatal_no FROM chatal_batches WHERE id = ?").get(chatalId);
      const exp = await db.prepare("SELECT * FROM chatal_batch_expenses WHERE id = ? AND chatal_batch_id = ?").get(expId, chatalId);
      if (!chatal || !exp) throw new Error("Chatal expense record not found");
      const remainingDue = Number((Number(exp.total_amount || 0) - Number(exp.paid_amount || 0)).toFixed(2));
      if (remainingDue <= 5e-3) throw new Error("Expense is already fully paid");
      if (payAmt > remainingDue + 0.01) throw new Error(`Amount exceeds remaining due (\u09F3${remainingDue.toFixed(2)})`);
      const acc = body.account_id ? await db.prepare("SELECT id, account_code FROM accounts WHERE id = ?").get(body.account_id) : await db.prepare("SELECT id, account_code FROM accounts WHERE account_code = '1001' LIMIT 1").get();
      if (!acc) throw new Error("Cash/Bank account not found");
      const newPaid = Number((Number(exp.paid_amount || 0) + payAmt).toFixed(2));
      const newStatus = newPaid >= Number(exp.total_amount) - 0.01 ? "PAID" : "PARTIAL";
      await db.prepare("UPDATE chatal_batch_expenses SET paid_amount = ?, payment_status = ?, account_id = ?, paid_at = datetime('now') WHERE id = ?").run(newPaid, newStatus, acc.id, expId);
      const pSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM chatal_expense_payments").get()).nextId;
      await db.prepare(
        `INSERT INTO chatal_expense_payments (receipt_no, expense_id, chatal_batch_id, account_id, amount, payment_mode, reference_no, notes, paid_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `CEXP-2026-${String(pSeq).padStart(4, "0")}`,
        expId,
        chatalId,
        acc.id,
        payAmt,
        body.payment_mode || (acc.account_code === "1002" ? "BANK_TRANSFER" : "CASH"),
        String(body.reference_no || "").trim(),
        String(body.notes || "").trim() || "Chatal due expense settled",
        req.user.id
      );
      await postJournalEntry({
        description: `Chatal Expense Due Settled - ${chatal.chatal_no} (${exp.expense_type})`,
        referenceType: "CHATAL_BATCH",
        referenceId: chatalId,
        employeeId: req.user.id,
        lines: [
          { accountCode: "2002", debit: payAmt, credit: 0 },
          { accountCode: acc.account_code, debit: 0, credit: payAmt }
        ]
      });
      return { status: "PAID", chatal_batch: await getEnrichedChatalBatch(chatalId) };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/chatal-batches/:id/dispatch", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const chatalId = Number(req.params.id);
  const body = req.body;
  const splits = Array.isArray(body.splits) ? body.splits.filter((s) => Number(s.bag_count || 0) > 0 || Number(s.qty_kg || 0) > 0) : [];
  if (splits.length === 0) {
    res.status(400).json({ error: "Add at least one destination godown split" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const chatal = await db.prepare("SELECT * FROM chatal_batches WHERE id = ?").get(chatalId);
      if (!chatal) throw new Error("Chatal batch not found");
      if (chatal.status !== "ACTIVE") throw new Error("Chatal batch is already closed");
      const holdingLot = await db.prepare(
        `SELECT * FROM inventory_lots
           WHERE source_type = 'CHATAL_YARD' AND source_id = ? AND remaining_qty_kg > 0.0001
           ORDER BY id ASC LIMIT 1`
      ).get(chatalId);
      if (!holdingLot) {
        throw new Error("No remaining paddy stock on Chatal yard to dispatch");
      }
      const moistureLoss = Math.max(0, Number(body.moisture_loss_kg || 0));
      const beforeKg = Number(holdingLot.remaining_qty_kg || 0);
      const beforeBags = Math.max(0, Number(holdingLot.remaining_bags || 0));
      const beforeCost = Number((beforeKg * Number(holdingLot.unit_cost_per_kg || 0)).toFixed(2));
      const effectiveDryKg = Number((beforeKg - moistureLoss).toFixed(3));
      if (effectiveDryKg <= 0) {
        throw new Error("Moisture loss cannot equal or exceed remaining Chatal weight");
      }
      const totalWeighedOutKg = splits.reduce((s, r) => s + (r.weight_pending ? 0 : Math.max(0, Number(r.qty_kg || 0))), 0);
      const totalOutBags = splits.reduce((s, r) => s + Math.max(0, Math.round(Number(r.bag_count || 0))), 0);
      if (totalWeighedOutKg > effectiveDryKg + 0.01) {
        throw new Error(`Dispatched weight (${totalWeighedOutKg} kg) exceeds available Chatal dry weight (${effectiveDryKg} kg)`);
      }
      const maxRoundRow = await db.prepare("SELECT COALESCE(MAX(round_no), 0) as maxRound FROM chatal_batch_dispatches WHERE chatal_batch_id = ?").get(chatalId);
      const roundNo = Number(maxRoundRow.maxRound || 0) + 1;
      let remainingCostPool = beforeCost;
      let remainingKgPool = effectiveDryKg;
      let remainingBagPool = beforeBags;
      const clearingAllBags = beforeBags > 0 && totalOutBags >= beforeBags && Math.abs(effectiveDryKg - totalWeighedOutKg) < 0.5;
      for (let idx = 0; idx < splits.length; idx++) {
        const sp = splits[idx];
        const spBags = Math.max(0, Math.round(Number(sp.bag_count || 0)));
        const isPending = Boolean(sp.weight_pending) || Number(sp.qty_kg || 0) <= 0;
        const spKg = isPending ? 0 : Number(Number(sp.qty_kg || 0).toFixed(3));
        const isLast = idx === splits.length - 1;
        let allocCost = 0;
        let deductKgFromHolding = spKg;
        if (isPending) {
          const bagShare = remainingBagPool > 0 ? Math.min(1, spBags / remainingBagPool) : 0;
          allocCost = Number((remainingCostPool * bagShare).toFixed(2));
          deductKgFromHolding = remainingBagPool > 0 ? Number((remainingKgPool * bagShare).toFixed(3)) : 0;
        } else {
          const kgShare = remainingKgPool > 0 ? Math.min(1, spKg / remainingKgPool) : 0;
          allocCost = Number((remainingCostPool * kgShare).toFixed(2));
        }
        if (isLast && (clearingAllBags || remainingKgPool - deductKgFromHolding <= 0.01 && remainingBagPool - spBags <= 0)) {
          allocCost = Number(remainingCostPool.toFixed(2));
          deductKgFromHolding = remainingKgPool;
        }
        allocCost = Math.min(remainingCostPool, Math.max(0, allocCost));
        remainingCostPool = Number(Math.max(0, remainingCostPool - allocCost).toFixed(2));
        remainingKgPool = Number(Math.max(0, remainingKgPool - deductKgFromHolding).toFixed(3));
        remainingBagPool = Math.max(0, remainingBagPool - spBags);
        const saleUnitKg = Number(sp.sale_style_unit_kg || 75.5) > 0 ? Number(sp.sale_style_unit_kg || 75.5) : 75.5;
        const saleRate = Math.max(0, Number(sp.sale_style_rate || 0));
        const netSaleUnits = !isPending && spKg > spBags ? (spKg - spBags) / saleUnitKg : 0;
        const estSaleVal = saleRate > 0 && netSaleUnits > 0 ? Number((netSaleUnits * saleRate).toFixed(2)) : 0;
        const dispIns = await db.prepare(
          `INSERT INTO chatal_batch_dispatches (
              chatal_batch_id, round_no, from_warehouse_id, dest_warehouse_id, dest_lot_id,
              paddy_item_id, bag_count, qty_kg, weight_pending, allocated_cost,
              sale_style_unit_kg, sale_style_rate, sale_style_est_value, notes, created_by
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          chatalId,
          roundNo,
          holdingLot.warehouse_id,
          sp.dest_warehouse_id,
          holdingLot.item_id,
          spBags,
          spKg,
          isPending ? 1 : 0,
          allocCost,
          saleUnitKg,
          saleRate,
          estSaleVal,
          String(sp.notes || body.notes || "").trim(),
          req.user.id
        );
        const dispatchId = Number(dispIns.lastInsertRowid);
        const destLot = await createInventoryLot({
          prefix: "LOT-CGD",
          itemId: holdingLot.item_id,
          warehouseId: sp.dest_warehouse_id,
          sourceType: "CHATAL_DISPATCH",
          sourceId: dispatchId,
          chatalBatchId: chatalId,
          qtyKg: spKg,
          bagCount: spBags,
          unitCostPerKg: !isPending && spKg > 0 ? Number((allocCost / spKg).toFixed(6)) : 0,
          weightPending: isPending,
          pendingCostTotal: isPending ? allocCost : 0,
          movementType: "CHATAL_DISPATCH_IN",
          employeeId: req.user.id
        });
        await db.prepare("UPDATE chatal_batch_dispatches SET dest_lot_id = ? WHERE id = ?").run(destLot.lotId, dispatchId);
        await db.prepare(
          `INSERT INTO stock_ledger (
              lot_id, item_id, warehouse_id, movement_type, reference_type, reference_id,
              qty_change_kg, unit_cost_per_kg, total_cost, balance_after_kg, employee_id
            ) VALUES (?, ?, ?, 'CHATAL_DISPATCH_OUT', 'CHATAL_BATCH', ?, ?, ?, ?, ?, ?)`
        ).run(
          holdingLot.id,
          holdingLot.item_id,
          holdingLot.warehouse_id,
          chatalId,
          -deductKgFromHolding,
          deductKgFromHolding > 0 ? Number((allocCost / deductKgFromHolding).toFixed(4)) : 0,
          allocCost,
          remainingKgPool,
          req.user.id
        );
      }
      const nextHoldingUnitCost = remainingKgPool > 1e-4 ? Number((remainingCostPool / remainingKgPool).toFixed(6)) : 0;
      const updHolding = await db.prepare(
        `UPDATE inventory_lots
           SET remaining_qty_kg = ?, remaining_bags = ?, unit_cost_per_kg = ?, version = version + 1
           WHERE id = ? AND version = ?`
      ).run(remainingKgPool, remainingBagPool, nextHoldingUnitCost, holdingLot.id, holdingLot.version);
      if (updHolding.changes === 0) {
        throw new Error("Concurrency conflict on Chatal holding lot. Please retry.");
      }
      if (moistureLoss > 0) {
        await db.prepare("UPDATE chatal_batches SET moisture_loss_kg = moisture_loss_kg + ? WHERE id = ?").run(moistureLoss, chatalId);
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CHATAL_MULTI_GODOWN_DISPATCH",
        entityType: "CHATAL_BATCH",
        entityId: chatal.chatal_no,
        afterObj: { round_no: roundNo, splits_count: splits.length, moisture_loss_kg: moistureLoss, chatal_remaining_kg: remainingKgPool }
      });
      return { status: "OK", round_no: roundNo, chatal_batch: await getEnrichedChatalBatch(chatalId) };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/chatal-batches/:id/send-to-crushing", authenticate, requirePermission("production.manage"), async (req, res) => {
  const chatalId = Number(req.params.id);
  const body = req.body;
  const qtyKg = Number(body.qty_kg || 0);
  if (!body.lot_id || qtyKg <= 0) {
    res.status(400).json({ error: "Select source lot and enter valid paddy weight (kg) for crushing" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const chatal = await db.prepare("SELECT id, chatal_no FROM chatal_batches WHERE id = ?").get(chatalId);
      if (!chatal) throw new Error("Chatal batch not found");
      const lot = await db.prepare("SELECT * FROM inventory_lots WHERE id = ?").get(body.lot_id);
      if (!lot) throw new Error("Source inventory lot not found");
      const procType = body.process_type === "RAW_ATAP" ? "RAW_ATAP" : "PARBOILED_SIDDHO";
      const bags = Math.max(0, Math.round(Number(body.bag_count ?? lot.remaining_bags ?? 0)));
      const divisor = Number(body.unit_divisor || 75.5) > 0 ? Number(body.unit_divisor || 75.5) : 75.5;
      const dryerCount = Number(body.dryer_count || 1) > 0 ? Number(body.dryer_count || 1) : 1;
      const dryerNo = String(body.dryer_no || "").trim() || `\u09A1\u09BE\u09AF\u09BC\u09BE\u09B0-${dryerCount}`;
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM production_batches").get()).nextId;
      const prefix = procType === "PARBOILED_SIDDHO" ? "PRD-SID" : "PRD-ATP";
      const batchNo = `${prefix}-${String(2600 + seq)}`;
      const qrUid = crypto4.randomUUID();
      const batchUuid = crypto4.randomUUID();
      const info = await db.prepare(
        `INSERT INTO production_batches (
            client_uuid, batch_no, process_type, source_warehouse_id, paddy_item_id, chatal_batch_id,
            input_paddy_qty_kg, input_bag_count, dryer_no, dryer_count, unit_divisor,
            paddy_net_units, paddy_bag_unit_rate, paddy_formula_cost, costing_method,
            status, qr_code_uid, notes, created_by, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'FIFO', 'IN_PROGRESS', ?, ?, ?, NULL)`
      ).run(
        batchUuid,
        batchNo,
        procType,
        lot.warehouse_id,
        lot.item_id,
        chatalId,
        qtyKg,
        bags,
        dryerNo,
        dryerCount,
        divisor,
        qrUid,
        String(body.notes || "").trim() || `Chatal ${chatal.chatal_no} -> Crushing`,
        req.user.id
      );
      const batchId = Number(info.lastInsertRowid);
      let paddyCost = 0;
      if (Number(lot.weight_pending || 0) === 1) {
        const closeLot = body.close_pending_lot !== void 0 ? Boolean(body.close_pending_lot) : bags >= Number(lot.remaining_bags || 0);
        const pendingRes = await consumePendingWeightLot({
          lotId: lot.id,
          qtyKg,
          bagCount: bags,
          closeLot,
          movementType: "PRODUCTION_INPUT",
          referenceType: "PRODUCTION_BATCH",
          referenceId: batchId,
          employeeId: req.user.id
        });
        paddyCost = pendingRes.totalCost;
      } else {
        const consumed = await consumeWarehouseStock({
          itemId: lot.item_id,
          warehouseId: lot.warehouse_id,
          qtyKg,
          bagCount: bags > 0 ? bags : void 0,
          preferredLotId: lot.id,
          costingMethod: "FIFO",
          movementType: "PRODUCTION_INPUT",
          referenceType: "PRODUCTION_BATCH",
          referenceId: batchId,
          employeeId: req.user.id
        });
        paddyCost = consumed.totalCost;
      }
      const netUnits = qtyKg > bags ? Number(((qtyKg - bags) / divisor).toFixed(4)) : 0;
      const bagRate = netUnits > 0 ? Number((paddyCost / netUnits).toFixed(4)) : 0;
      await db.prepare("UPDATE production_batches SET paddy_net_units = ?, paddy_bag_unit_rate = ?, paddy_formula_cost = ? WHERE id = ?").run(netUnits, bagRate, paddyCost, batchId);
      await db.prepare(
        `INSERT INTO production_batch_inputs (
            batch_id, source_warehouse_id, paddy_item_id, bag_count, qty_kg, unit_divisor, net_units, bag_unit_rate, paddy_cost, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(batchId, lot.warehouse_id, lot.item_id, bags, qtyKg, divisor, netUnits, bagRate, paddyCost, `Chatal ${chatal.chatal_no}`, req.user.id);
      await db.prepare(
        `INSERT INTO production_cost_sheets (
            batch_id, raw_paddy_cost, gross_batch_cost, byproduct_credit_value, net_head_rice_cost, cost_per_kg_head_rice, cost_per_bag_head_rice
          ) VALUES (?, ?, ?, 0, ?, 0, 0)`
      ).run(batchId, paddyCost, paddyCost, paddyCost);
      await registerQrTag({
        qrCodeUid: qrUid,
        entityType: "PRODUCTION_BATCH",
        entityId: batchId,
        entityCode: batchNo,
        payload: { batch_no: batchNo, chatal_no: chatal.chatal_no, qty_kg: qtyKg, bags }
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CHATAL_SENT_TO_CRUSHING",
        entityType: "CHATAL_BATCH",
        entityId: chatal.chatal_no,
        afterObj: { production_batch_no: batchNo, lot_id: lot.id, qty_kg: qtyKg, bags, paddy_cost: paddyCost }
      });
      return {
        status: "IN_PROGRESS",
        batch: await getEnrichedProductionBatch(batchId),
        chatal_batch: await getEnrichedChatalBatch(chatalId)
      };
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/chatal-batches/:id/close", authenticate, requirePermission("drying.manage"), async (req, res) => {
  const chatalId = Number(req.params.id);
  const body = req.body;
  try {
    const result = await db.transaction(async () => {
      const chatal = await db.prepare("SELECT id, chatal_no, status FROM chatal_batches WHERE id = ?").get(chatalId);
      if (!chatal) throw new Error("Chatal batch not found");
      const openLots = await db.prepare(
        `SELECT id, lot_code, remaining_qty_kg, unit_cost_per_kg, weight_pending, pending_cost_total
           FROM inventory_lots
           WHERE (chatal_batch_id = ? OR (source_type = 'CHATAL_YARD' AND source_id = ?))
             AND (remaining_qty_kg > 0.01 OR COALESCE(weight_pending, 0) = 1)`
      ).all(chatalId, chatalId);
      if (openLots.length > 0 && !body.write_off_remaining) {
        throw new Error("Unsold/unmilled paddy still remains on Chatal or split godowns. Sell/crush it first or check shrinkage write-off.");
      }
      if (openLots.length > 0 && body.write_off_remaining) {
        let writeOffCost = 0;
        for (const l of openLots) {
          const val = Number(l.weight_pending || 0) === 1 ? Number(l.pending_cost_total || 0) : Number(l.remaining_qty_kg || 0) * Number(l.unit_cost_per_kg || 0);
          writeOffCost += val;
          await db.prepare("UPDATE inventory_lots SET remaining_qty_kg = 0, remaining_bags = 0, weight_pending = 0, pending_cost_total = 0, version = version + 1 WHERE id = ?").run(l.id);
        }
        writeOffCost = Number(writeOffCost.toFixed(2));
        if (writeOffCost > 0.01) {
          await postJournalEntry({
            description: `Chatal Shrinkage / Dust Write-off - ${chatal.chatal_no}`,
            referenceType: "CHATAL_BATCH",
            referenceId: chatalId,
            employeeId: req.user.id,
            lines: [
              { accountCode: "5200", debit: writeOffCost, credit: 0 },
              { accountCode: "1200", debit: 0, credit: writeOffCost }
            ]
          });
        }
      }
      await db.prepare("UPDATE chatal_batches SET status = 'COMPLETED', closed_at = datetime('now') WHERE id = ?").run(chatalId);
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CHATAL_BATCH_CLOSED",
        entityType: "CHATAL_BATCH",
        entityId: chatal.chatal_no,
        afterObj: { write_off_remaining: Boolean(body.write_off_remaining) }
      });
      return { status: "COMPLETED", chatal_batch: await getEnrichedChatalBatch(chatalId) };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
async function getEnrichedProductionBatch(batchId) {
  const b = await db.prepare(
    `SELECT b.*, i.name as paddy_item_name, w.name as source_warehouse_name
       FROM production_batches b
       JOIN items i ON i.id = b.paddy_item_id
       JOIN warehouses w ON w.id = b.source_warehouse_id
       WHERE b.id = ?`
  ).get(batchId);
  if (!b) return null;
  const sheet = await db.prepare("SELECT * FROM production_cost_sheets WHERE batch_id = ?").get(batchId) || null;
  const inputLogs = await db.prepare(
    `SELECT pbi.*, w.name as warehouse_name, i.name as item_name, emp.full_name as created_by_name
       FROM production_batch_inputs pbi
       JOIN warehouses w ON w.id = pbi.source_warehouse_id
       JOIN items i ON i.id = pbi.paddy_item_id
       LEFT JOIN employees emp ON emp.id = pbi.created_by
       WHERE pbi.batch_id = ?
       ORDER BY pbi.id ASC`
  ).all(batchId);
  const expensesRaw = await db.prepare(
    `SELECT e.*, emp.full_name as created_by_name
       FROM production_batch_expenses e
       LEFT JOIN employees emp ON emp.id = e.created_by
       WHERE e.batch_id = ?
       ORDER BY e.id DESC`
  ).all(batchId);
  const prodExpIds = expensesRaw.map((exp) => Number(exp.id));
  const prodExpPaysByExp = /* @__PURE__ */ new Map();
  if (prodExpIds.length > 0) {
    const placeholders = prodExpIds.map(() => "?").join(",");
    const allProdExpPays = await db.prepare(
      `SELECT pep.*, a.name as account_name, emp.full_name as paid_by_name
         FROM production_expense_payments pep
         JOIN accounts a ON a.id = pep.account_id
         LEFT JOIN employees emp ON emp.id = pep.paid_by
         WHERE pep.expense_id IN (${placeholders})
         ORDER BY pep.id DESC`
    ).all(...prodExpIds);
    for (const p of allProdExpPays) {
      const eid = Number(p.expense_id);
      if (!prodExpPaysByExp.has(eid)) prodExpPaysByExp.set(eid, []);
      prodExpPaysByExp.get(eid).push(p);
    }
  }
  const expenseLogs = expensesRaw.map((exp) => ({
    ...exp,
    payment_logs: prodExpPaysByExp.get(Number(exp.id)) || []
  }));
  const expensePaymentReceipts = await db.prepare(
    `SELECT pep.*, a.name as account_name, emp.full_name as paid_by_name,
              pbe.expense_category, pbe.vendor_name, pbe.total_amount as expense_total
       FROM production_expense_payments pep
       JOIN production_batch_expenses pbe ON pbe.id = pep.expense_id
       JOIN accounts a ON a.id = pep.account_id
       LEFT JOIN employees emp ON emp.id = pep.paid_by
       WHERE pep.batch_id = ?
       ORDER BY pep.id DESC`
  ).all(batchId);
  const outputs = await db.prepare(
    `SELECT po.*, i.name as item_name, w.name as warehouse_name, l.lot_code, l.remaining_qty_kg, l.remaining_bags
       FROM production_outputs po
       JOIN items i ON i.id = po.item_id
       JOIN warehouses w ON w.id = po.warehouse_id
       LEFT JOIN inventory_lots l ON l.id = po.lot_id
       WHERE po.batch_id = ?
       ORDER BY po.id ASC`
  ).all(batchId);
  const salesAgg = await db.prepare(
    `SELECT COALESCE(SUM(qty_kg), 0) as sold_kg,
              COALESCE(SUM(bag_count), 0) as sold_bags,
              COALESCE(SUM(sale_amount), 0) as sold_revenue,
              COALESCE(SUM(cost_amount), 0) as sold_cogs,
              COALESCE(SUM(profit_amount), 0) as realized_profit,
              COUNT(DISTINCT invoice_id) as sales_count
       FROM sales_invoice_lot_allocations
       WHERE batch_id = ?`
  ).get(batchId);
  const stockAgg = await db.prepare(
    `SELECT COALESCE(SUM(remaining_qty_kg), 0) as unsold_kg,
              COALESCE(SUM(remaining_bags), 0) as unsold_bags,
              COALESCE(SUM(remaining_qty_kg * unit_cost_per_kg), 0) as unsold_val
       FROM inventory_lots
       WHERE (origin_batch_id = ? OR (source_type = 'PRODUCTION_OUTPUT' AND source_id = ?)) AND remaining_qty_kg > 0.0001`
  ).get(batchId, batchId);
  const totalBatchCost = Number(sheet?.gross_batch_cost ?? b.paddy_formula_cost ?? 0);
  const totalExpPaid = expensesRaw.reduce((s, e) => s + Number(e.paid_amount ?? e.total_amount ?? 0), 0);
  const totalExpDue = expensesRaw.reduce((s, e) => s + Math.max(0, Number(e.total_amount || 0) - Number(e.paid_amount ?? e.total_amount ?? 0)), 0);
  const soldRevenue = Number(Number(salesAgg.sold_revenue || 0).toFixed(2));
  const soldCogs = Number(Number(salesAgg.sold_cogs || 0).toFixed(2));
  const realizedProfit = Number(Number(salesAgg.realized_profit || 0).toFixed(2));
  const unsoldVal = Number(Number(stockAgg.unsold_val || 0).toFixed(2));
  const projectedTotal = Number((soldRevenue + unsoldVal).toFixed(2));
  const projectedProfit = Number((projectedTotal - totalBatchCost).toFixed(2));
  const divisorVal = Number(b.unit_divisor || 75.5) > 0 ? Number(b.unit_divisor || 75.5) : 75.5;
  const inputBagsVal = Number(b.input_bag_count || 0);
  const inputPaddyKgVal = Number(b.input_paddy_qty_kg || 0);
  const resolvedNetUnits = Number(b.paddy_net_units || 0) > 0 ? Number(b.paddy_net_units) : inputPaddyKgVal > inputBagsVal ? Number(((inputPaddyKgVal - inputBagsVal) / divisorVal).toFixed(4)) : 0;
  const headRiceKgVal = Number(b.head_rice_qty_kg || 0);
  const issuePerUnit = resolvedNetUnits > 0 && headRiceKgVal > 0 ? Number((headRiceKgVal / resolvedNetUnits).toFixed(4)) : 0;
  return {
    ...b,
    issue_per_unit: issuePerUnit,
    cost_sheet: sheet,
    input_logs: inputLogs,
    expense_logs: expenseLogs,
    expense_payment_receipts: expensePaymentReceipts,
    outputs,
    profit_summary: {
      total_batch_cost: totalBatchCost,
      total_expense_paid: Number(totalExpPaid.toFixed(2)),
      unpaid_expense_due: Number(totalExpDue.toFixed(2)),
      total_sold_kg: Number(Number(salesAgg.sold_kg || 0).toFixed(2)),
      total_sold_bags: Number(salesAgg.sold_bags || 0),
      total_sold_revenue: soldRevenue,
      total_sold_cogs: soldCogs,
      realized_profit_loss: realizedProfit,
      unsold_stock_kg: Number(Number(stockAgg.unsold_kg || 0).toFixed(2)),
      unsold_stock_bags: Number(stockAgg.unsold_bags || 0),
      unsold_stock_value: unsoldVal,
      projected_total_value: projectedTotal,
      projected_net_profit_loss: projectedProfit,
      sales_count: Number(salesAgg.sales_count || 0)
    }
  };
}
app.get("/api/v1/production-batches", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const batchIds = await db.prepare("SELECT id FROM production_batches ORDER BY id DESC").all();
  const enrichedAll = await Promise.all(batchIds.map((row) => getEnrichedProductionBatch(row.id)));
  const enriched = enrichedAll.filter((b) => b !== null);
  res.json({ batches: enriched });
});
app.post("/api/v1/production-batches", authenticate, requirePermission("production.manage"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const issueOnly = Boolean(body.issue_only);
  const headRiceQty = Number(body.head_rice_qty_kg || 0);
  const brokenRiceQty = Number(body.broken_rice_qty_kg || 0);
  const branQty = Number(body.bran_qty_kg || 0);
  const huskQty = Number(body.husk_qty_kg || 0);
  const totalOutput = headRiceQty + brokenRiceQty + branQty + huskQty;
  if (Number(body.input_paddy_qty_kg) <= 0) {
    res.status(400).json({ error: "Input paddy weight must be positive" });
    return;
  }
  if (!issueOnly && (totalOutput > body.input_paddy_qty_kg || headRiceQty <= 0)) {
    res.status(400).json({ error: "Total milled outputs cannot exceed input paddy weight, and head rice must be positive" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM production_batches").get()).nextId;
      const prefix = body.process_type === "PARBOILED_SIDDHO" ? "PRD-SID" : "PRD-ATP";
      const batchNo = `${prefix}-${String(2600 + seq)}`;
      const qrUid = crypto4.randomUUID();
      const costingMethod = body.costing_method || "FIFO";
      const activeLots = await db.prepare(
        `SELECT l.remaining_qty_kg, l.remaining_bags, l.unit_cost_per_kg, l.initial_qty_kg, l.source_type,
                  pp.bag_count as purchase_bag_count, i.bag_weight_kg
           FROM inventory_lots l
           JOIN items i ON i.id = l.item_id
           LEFT JOIN paddy_purchases pp ON l.source_type = 'PADDY_PURCHASE' AND pp.id = l.source_id
           WHERE l.item_id = ? AND l.warehouse_id = ? AND l.remaining_qty_kg > 0.0001`
      ).all(body.paddy_item_id, body.source_warehouse_id);
      const stockWeightKg = activeLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0), 0);
      const stockBags = activeLots.reduce((s, l) => {
        if (l.remaining_bags > 0) return s + Number(l.remaining_bags);
        if (l.source_type === "PADDY_PURCHASE" && (l.purchase_bag_count || 0) > 0 && l.initial_qty_kg > 0) {
          return s + Math.round(Number(l.remaining_qty_kg) * Number(l.purchase_bag_count) / Number(l.initial_qty_kg));
        }
        return s + Math.round(Number(l.remaining_qty_kg) / (Number(l.bag_weight_kg || 60) || 60));
      }, 0);
      const stockValue = activeLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0) * Number(l.unit_cost_per_kg || 0), 0);
      const divisor = Number(body.unit_divisor || 75.5) > 0 ? Number(body.unit_divisor || 75.5) : 75.5;
      const inputBags = Math.max(0, Math.round(Number(body.input_bag_count || 0)));
      const dryerCount = Number(body.dryer_count || 1) > 0 ? Number(body.dryer_count || 1) : 1;
      const dryerNo = String(body.dryer_no || "").trim() || `\u09A1\u09BE\u09AF\u09BC\u09BE\u09B0-${dryerCount}`;
      const stockNetUnits = stockWeightKg > stockBags ? (stockWeightKg - stockBags) / divisor : 0;
      const bagUnitRate = stockNetUnits > 0 ? Number((stockValue / stockNetUnits).toFixed(4)) : 0;
      const goingNetUnits = inputBags > 0 && body.input_paddy_qty_kg > inputBags ? Number(((body.input_paddy_qty_kg - inputBags) / divisor).toFixed(4)) : 0;
      const formulaCost = bagUnitRate > 0 && goingNetUnits > 0 ? Number((bagUnitRate * goingNetUnits).toFixed(2)) : 0;
      const wastageKg = issueOnly ? 0 : Number((body.input_paddy_qty_kg - totalOutput).toFixed(3));
      const headRiceYieldPct = issueOnly ? 0 : Number((headRiceQty / body.input_paddy_qty_kg * 100).toFixed(2));
      const totalRecoveryPct = issueOnly ? 0 : Number((totalOutput / body.input_paddy_qty_kg * 100).toFixed(2));
      const batchStatus = issueOnly ? "IN_PROGRESS" : "COMPLETED";
      const info = await db.prepare(
        `INSERT INTO production_batches (
            client_uuid, batch_no, process_type, source_warehouse_id, paddy_item_id, input_paddy_qty_kg,
            input_bag_count, dryer_no, dryer_count, unit_divisor, paddy_net_units, paddy_bag_unit_rate, paddy_formula_cost,
            costing_method, soaking_hours, steaming_temp_c, head_rice_qty_kg, broken_rice_qty_kg, bran_qty_kg,
            husk_qty_kg, wastage_qty_kg, head_rice_yield_pct, total_recovery_pct, status, qr_code_uid, notes, created_by, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${issueOnly ? "NULL" : "datetime('now')"})`
      ).run(
        clientUuid,
        batchNo,
        body.process_type,
        body.source_warehouse_id,
        body.paddy_item_id,
        body.input_paddy_qty_kg,
        inputBags,
        dryerNo,
        dryerCount,
        divisor,
        goingNetUnits,
        bagUnitRate,
        formulaCost,
        costingMethod,
        Number(body.soaking_hours || 0),
        Number(body.steaming_temp_c || 0),
        headRiceQty,
        brokenRiceQty,
        branQty,
        huskQty,
        wastageKg,
        headRiceYieldPct,
        totalRecoveryPct,
        batchStatus,
        qrUid,
        body.notes || "",
        req.user.id
      );
      const batchId = Number(info.lastInsertRowid);
      const consumed = await consumeWarehouseStock({
        itemId: body.paddy_item_id,
        warehouseId: body.source_warehouse_id,
        qtyKg: body.input_paddy_qty_kg,
        bagCount: inputBags > 0 ? inputBags : void 0,
        costingMethod,
        movementType: "PRODUCTION_INPUT",
        referenceType: "PRODUCTION_BATCH",
        referenceId: batchId,
        employeeId: req.user.id
      });
      const effectiveRawPaddyCost = formulaCost > 0 ? formulaCost : consumed.totalCost;
      if (formulaCost === 0 && goingNetUnits > 0) {
        await db.prepare("UPDATE production_batches SET paddy_formula_cost = ? WHERE id = ?").run(effectiveRawPaddyCost, batchId);
      }
      await db.prepare(
        `INSERT INTO production_batch_inputs (
          batch_id, source_warehouse_id, paddy_item_id, bag_count, qty_kg, unit_divisor, net_units, bag_unit_rate, paddy_cost, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        batchId,
        body.source_warehouse_id,
        body.paddy_item_id,
        inputBags,
        body.input_paddy_qty_kg,
        divisor,
        goingNetUnits,
        bagUnitRate,
        effectiveRawPaddyCost,
        body.notes || "\u09AA\u09CD\u09B0\u09BE\u09A5\u09AE\u09BF\u0995 \u09A1\u09BE\u09AF\u09BC\u09BE\u09B0\u09C7 \u09A7\u09BE\u09A8 \u0987\u09B8\u09CD\u09AF\u09C1",
        req.user.id
      );
      const brokenItem = await db.prepare("SELECT id, default_rate FROM items WHERE category = 'BROKEN_RICE' LIMIT 1").get();
      const branItem = await db.prepare("SELECT id, default_rate FROM items WHERE category = 'RICE_BRAN' LIMIT 1").get();
      const huskItem = await db.prepare("SELECT id, default_rate FROM items WHERE category = 'HUSK' LIMIT 1").get();
      const brokenVal = issueOnly ? 0 : Number((brokenRiceQty * brokenItem.default_rate).toFixed(2));
      const branVal = issueOnly ? 0 : Number((branQty * branItem.default_rate).toFixed(2));
      const huskVal = issueOnly ? 0 : Number((huskQty * huskItem.default_rate).toFixed(2));
      const byproductCredit = Number((brokenVal + branVal + huskVal).toFixed(2));
      const labor = Number(body.labor_cost || 0);
      const elec = Number(body.electricity_cost || 0);
      const fuel = Number(body.fuel_boiler_cost || 0);
      const mach = Number(body.machinery_overhead_cost || 0);
      const pack = Number(body.packaging_cost || 0);
      const grossBatchCost = Number((effectiveRawPaddyCost + labor + elec + fuel + mach + pack).toFixed(2));
      const netHeadRiceCost = Math.max(0, Number((grossBatchCost - byproductCredit).toFixed(2)));
      const costPerKgHeadRice = !issueOnly && headRiceQty > 0 ? Number((netHeadRiceCost / headRiceQty).toFixed(4)) : 0;
      const costPerBagHeadRice = !issueOnly && headRiceQty > 0 ? Number((costPerKgHeadRice * 50).toFixed(2)) : 0;
      await db.prepare(
        `INSERT INTO production_cost_sheets (
          batch_id, raw_paddy_cost, labor_cost, electricity_cost, fuel_boiler_cost, machinery_overhead_cost,
          packaging_cost, gross_batch_cost, byproduct_credit_value, net_head_rice_cost, cost_per_kg_head_rice, cost_per_bag_head_rice
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        batchId,
        effectiveRawPaddyCost,
        labor,
        elec,
        fuel,
        mach,
        pack,
        grossBatchCost,
        byproductCredit,
        netHeadRiceCost,
        costPerKgHeadRice,
        costPerBagHeadRice
      );
      if (!issueOnly && headRiceQty > 0 && body.head_rice_item_id && body.rice_warehouse_id && body.byproduct_warehouse_id) {
        const insertOutput = db.prepare(
          `INSERT INTO production_outputs (batch_id, item_id, warehouse_id, output_type, pack_size_kg, bag_count, qty_kg, allocated_unit_cost_per_kg, total_value, lot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const headLot = await createInventoryLot({
          prefix: "LOT-RIC",
          itemId: body.head_rice_item_id,
          warehouseId: body.rice_warehouse_id,
          sourceType: "PRODUCTION_OUTPUT",
          sourceId: batchId,
          qtyKg: headRiceQty,
          packSizeKg: 50,
          bagCount: Math.round(headRiceQty / 50),
          unitCostPerKg: costPerKgHeadRice,
          movementType: "PRODUCTION_OUTPUT",
          employeeId: req.user.id
        });
        await insertOutput.run(
          batchId,
          body.head_rice_item_id,
          body.rice_warehouse_id,
          "HEAD_RICE",
          50,
          Math.round(headRiceQty / 50),
          headRiceQty,
          costPerKgHeadRice,
          netHeadRiceCost,
          headLot.lotId
        );
        for (const b of [
          { qty: brokenRiceQty, item: brokenItem, type: "BROKEN_RICE", val: brokenVal, pack: 50 },
          { qty: branQty, item: branItem, type: "RICE_BRAN", val: branVal, pack: 50 },
          { qty: huskQty, item: huskItem, type: "HUSK", val: huskVal, pack: 35 }
        ]) {
          if (b.qty <= 0) continue;
          const bBags = Math.round(b.qty / b.pack);
          const bLot = await createInventoryLot({
            prefix: "LOT-BYP",
            itemId: b.item.id,
            warehouseId: body.byproduct_warehouse_id,
            sourceType: "PRODUCTION_OUTPUT",
            sourceId: batchId,
            qtyKg: b.qty,
            packSizeKg: b.pack,
            bagCount: bBags,
            unitCostPerKg: b.item.default_rate,
            movementType: "PRODUCTION_OUTPUT",
            employeeId: req.user.id
          });
          await insertOutput.run(batchId, b.item.id, body.byproduct_warehouse_id, b.type, b.pack, bBags, b.qty, b.item.default_rate, b.val, bLot.lotId);
        }
      }
      const overheadTotal = labor + elec + fuel + mach + pack;
      if (overheadTotal > 0) {
        await db.prepare(
          `INSERT INTO production_batch_expenses (
            batch_id, expense_category, labor_cost, electricity_cost, fuel_boiler_cost, machinery_overhead_cost, packaging_cost,
            total_amount, payment_status, paid_amount, paid_at, notes, created_by
          ) VALUES (?, 'GENERAL', ?, ?, ?, ?, ?, ?, 'PAID', ?, datetime('now'), ?, ?)`
        ).run(batchId, labor, elec, fuel, mach, pack, overheadTotal, overheadTotal, body.notes || "Initial batch overhead", req.user.id);
        await postJournalEntry({
          description: `Milling Overhead Capitalized - ${batchNo} (${body.process_type})`,
          referenceType: "PRODUCTION_BATCH",
          referenceId: batchId,
          employeeId: req.user.id,
          lines: [
            { accountCode: "1200", debit: overheadTotal, credit: 0 },
            { accountCode: "1001", debit: 0, credit: overheadTotal }
          ]
        });
      }
      await registerQrTag({
        qrCodeUid: qrUid,
        entityType: "PRODUCTION_BATCH",
        entityId: batchId,
        entityCode: batchNo,
        payload: {
          batch_no: batchNo,
          process: body.process_type,
          dryer: `${dryerCount} (${dryerNo})`,
          input_bags: inputBags,
          input_kg: body.input_paddy_qty_kg,
          paddy_cost: effectiveRawPaddyCost,
          head_rice_kg: headRiceQty,
          yield_pct: headRiceYieldPct,
          cost_per_kg: costPerKgHeadRice
        }
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: issueOnly ? "CRUSHING_DRYER_ISSUED" : "PRODUCTION_BATCH_COMPLETED",
        entityType: "PRODUCTION_BATCH",
        entityId: batchNo,
        afterObj: {
          process_type: body.process_type,
          dryer_no: dryerNo,
          dryer_count: dryerCount,
          input_bags: inputBags,
          input_kg: body.input_paddy_qty_kg,
          paddy_cost: effectiveRawPaddyCost
        },
        deviceType: body.client_type || "WEB_PWA"
      });
      const responseObj = { status: "SYNCED", batch: await getEnrichedProductionBatch(batchId) };
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/production-batches",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/production-batches/:id/add-paddy", authenticate, requirePermission("production.manage"), async (req, res) => {
  const batchId = Number(req.params.id);
  const body = req.body;
  const batch = await db.prepare("SELECT * FROM production_batches WHERE id = ?").get(batchId);
  if (!batch) {
    res.status(404).json({ error: "Production batch not found" });
    return;
  }
  if (batch.status !== "IN_PROGRESS") {
    res.status(400).json({ error: "Can only add extra paddy to an ongoing (IN_PROGRESS) dryer batch" });
    return;
  }
  const addBags = Math.max(0, Math.round(Number(body.bag_count || 0)));
  const addKg = Number(body.qty_kg || 0);
  const divisor = Number(body.unit_divisor || batch.unit_divisor || 75.5) > 0 ? Number(body.unit_divisor || batch.unit_divisor || 75.5) : 75.5;
  const costingMethod = body.costing_method || "FIFO";
  if (addKg <= 0 || addBags <= 0 || addKg <= addBags) {
    res.status(400).json({ error: "Valid bag count and weight (weight > bags) are required" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const activeLots = await db.prepare(
        `SELECT l.remaining_qty_kg, l.remaining_bags, l.unit_cost_per_kg, l.initial_qty_kg, l.source_type,
                  pp.bag_count as purchase_bag_count, i.bag_weight_kg
           FROM inventory_lots l
           JOIN items i ON i.id = l.item_id
           LEFT JOIN paddy_purchases pp ON l.source_type = 'PADDY_PURCHASE' AND pp.id = l.source_id
           WHERE l.item_id = ? AND l.warehouse_id = ? AND l.remaining_qty_kg > 0.0001`
      ).all(body.paddy_item_id, body.source_warehouse_id);
      const stockWeightKg = activeLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0), 0);
      const stockBags = activeLots.reduce((s, l) => {
        if (l.remaining_bags > 0) return s + Number(l.remaining_bags);
        if (l.source_type === "PADDY_PURCHASE" && (l.purchase_bag_count || 0) > 0 && l.initial_qty_kg > 0) {
          return s + Math.round(Number(l.remaining_qty_kg) * Number(l.purchase_bag_count) / Number(l.initial_qty_kg));
        }
        return s + Math.round(Number(l.remaining_qty_kg) / (Number(l.bag_weight_kg || 60) || 60));
      }, 0);
      const stockValue = activeLots.reduce((s, l) => s + Number(l.remaining_qty_kg || 0) * Number(l.unit_cost_per_kg || 0), 0);
      const stockNetUnits = stockWeightKg > stockBags ? (stockWeightKg - stockBags) / divisor : 0;
      const bagUnitRate = stockNetUnits > 0 ? Number((stockValue / stockNetUnits).toFixed(4)) : 0;
      const addNetUnits = Number(((addKg - addBags) / divisor).toFixed(4));
      const formulaCost = bagUnitRate > 0 && addNetUnits > 0 ? Number((bagUnitRate * addNetUnits).toFixed(2)) : 0;
      const consumed = await consumeWarehouseStock({
        itemId: body.paddy_item_id,
        warehouseId: body.source_warehouse_id,
        qtyKg: addKg,
        bagCount: addBags,
        costingMethod,
        movementType: "PRODUCTION_INPUT",
        referenceType: "PRODUCTION_BATCH",
        referenceId: batchId,
        employeeId: req.user.id
      });
      const addCost = formulaCost > 0 ? formulaCost : consumed.totalCost;
      await db.prepare(
        `INSERT INTO production_batch_inputs (
          batch_id, source_warehouse_id, paddy_item_id, bag_count, qty_kg, unit_divisor, net_units, bag_unit_rate, paddy_cost, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        batchId,
        body.source_warehouse_id,
        body.paddy_item_id,
        addBags,
        addKg,
        divisor,
        addNetUnits,
        bagUnitRate,
        addCost,
        String(body.notes || "").trim() || "\u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u09A7\u09BE\u09A8 \u09A1\u09BE\u09AF\u09BC\u09BE\u09B0\u09C7 \u09AF\u09CB\u0997",
        req.user.id
      );
      await db.prepare(
        `UPDATE production_batches
         SET input_paddy_qty_kg = input_paddy_qty_kg + ?,
             input_bag_count = input_bag_count + ?,
             paddy_net_units = paddy_net_units + ?,
             paddy_formula_cost = paddy_formula_cost + ?
         WHERE id = ?`
      ).run(addKg, addBags, addNetUnits, addCost, batchId);
      const sheet = await db.prepare("SELECT * FROM production_cost_sheets WHERE batch_id = ?").get(batchId);
      const newRaw = Number((Number(sheet.raw_paddy_cost) + addCost).toFixed(2));
      const newGross = Number(
        (newRaw + Number(sheet.labor_cost || 0) + Number(sheet.electricity_cost || 0) + Number(sheet.fuel_boiler_cost || 0) + Number(sheet.machinery_overhead_cost || 0) + Number(sheet.packaging_cost || 0)).toFixed(2)
      );
      await db.prepare("UPDATE production_cost_sheets SET raw_paddy_cost = ?, gross_batch_cost = ?, net_head_rice_cost = ? WHERE batch_id = ?").run(
        newRaw,
        newGross,
        Math.max(0, newGross - Number(sheet.byproduct_credit_value || 0)),
        batchId
      );
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CRUSHING_EXTRA_PADDY_ADDED",
        entityType: "PRODUCTION_BATCH",
        entityId: batch.batch_no,
        afterObj: { addBags, addKg, addCost, newRaw }
      });
      return { status: "OK", batch: await getEnrichedProductionBatch(batchId) };
    })();
    res.json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/production-batches/:id/complete", authenticate, requirePermission("production.manage"), async (req, res) => {
  const batchId = Number(req.params.id);
  const body = req.body;
  const batch = await db.prepare("SELECT * FROM production_batches WHERE id = ?").get(batchId);
  if (!batch) {
    res.status(404).json({ error: "Production batch not found" });
    return;
  }
  if (batch.status === "COMPLETED") {
    res.status(400).json({ error: "Production batch is already completed" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const sheet = await db.prepare("SELECT * FROM production_cost_sheets WHERE batch_id = ?").get(batchId);
      const headPacksRaw = Array.isArray(body.head_rice_packs) && body.head_rice_packs.length > 0 ? body.head_rice_packs.map((p) => {
        const packSize = Number(p.pack_size_kg || 50) > 0 ? Number(p.pack_size_kg || 50) : 50;
        const bags = Math.max(0, Math.round(Number(p.bag_count || 0)));
        const qty = p.qty_kg && Number(p.qty_kg) > 0 ? Number(p.qty_kg) : Number((bags * packSize).toFixed(3));
        return {
          item_id: Number(p.item_id || body.head_rice_item_id),
          warehouse_id: Number(p.warehouse_id || body.rice_warehouse_id),
          pack_size_kg: packSize,
          bag_count: bags > 0 ? bags : Math.round(qty / packSize),
          qty_kg: qty
        };
      }).filter((p) => p.qty_kg > 0) : Number(body.head_rice_qty_kg || 0) > 0 ? [
        {
          item_id: Number(body.head_rice_item_id),
          warehouse_id: Number(body.rice_warehouse_id),
          pack_size_kg: 50,
          bag_count: Math.round(Number(body.head_rice_qty_kg || 0) / 50),
          qty_kg: Number(body.head_rice_qty_kg || 0)
        }
      ] : [];
      const headRiceQty = Number(headPacksRaw.reduce((s, p) => s + p.qty_kg, 0).toFixed(3));
      const brokenItem = await db.prepare("SELECT id, default_rate FROM items WHERE category = 'BROKEN_RICE' LIMIT 1").get();
      const branItem = await db.prepare("SELECT id, default_rate FROM items WHERE category = 'RICE_BRAN' LIMIT 1").get();
      const huskItem = await db.prepare("SELECT id, default_rate FROM items WHERE category = 'HUSK' LIMIT 1").get();
      const secondaryResolved = [];
      if (Array.isArray(body.secondary_outputs) && body.secondary_outputs.length > 0) {
        for (const row of body.secondary_outputs) {
          const packSize = Number(row.pack_size_kg || 25) > 0 ? Number(row.pack_size_kg || 25) : 25;
          const bags = Math.max(0, Math.round(Number(row.bag_count || 0)));
          const qtyKg = row.qty_kg && Number(row.qty_kg) > 0 ? Number(row.qty_kg) : Number((bags * packSize).toFixed(3));
          if (qtyKg <= 0) continue;
          const resolvedBags = bags > 0 ? bags : Math.round(qtyKg / packSize);
          const hasBagRate = row.pricing_unit === "BAG" && Number(row.rate_per_bag || 0) > 0 && resolvedBags > 0;
          const ratePerBag = hasBagRate ? Number(row.rate_per_bag) : Number((Math.max(0, Number(row.rate_per_kg || 0)) * packSize).toFixed(2));
          const val = hasBagRate ? Number((resolvedBags * ratePerBag).toFixed(2)) : Number((qtyKg * Math.max(0, Number(row.rate_per_kg || 0))).toFixed(2));
          const ratePerKg = hasBagRate ? Number((val / qtyKg).toFixed(6)) : Math.max(0, Number(row.rate_per_kg || 0));
          let resolvedItemId = Number(row.item_id || 0);
          let resolvedCat = String(row.category || "BY_PRODUCT");
          if (resolvedItemId > 0) {
            const existingItem = await db.prepare("SELECT id, category FROM items WHERE id = ?").get(resolvedItemId);
            if (existingItem) {
              resolvedCat = existingItem.category;
            } else {
              resolvedItemId = 0;
            }
          }
          if (resolvedItemId <= 0) {
            const cleanName = String(row.item_name || "").trim();
            if (!cleanName) throw new Error("Each secondary output must have an item selected or a custom item name");
            const byName = await db.prepare("SELECT id, category FROM items WHERE LOWER(name) = LOWER(?) LIMIT 1").get(cleanName);
            if (byName) {
              resolvedItemId = byName.id;
              resolvedCat = byName.category;
            } else {
              const itemSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM items").get()).nextId;
              const sku = `BYP-OUT-${String(itemSeq).padStart(3, "0")}`;
              const insItem = await db.prepare(
                `INSERT INTO items (sku, name, category, process_grade, unit, bag_weight_kg, costing_method, default_rate, is_active)
                   VALUES (?, ?, ?, 'BY_PRODUCT', 'KG', ?, 'WEIGHTED_AVERAGE', ?, 1)`
              ).run(sku, cleanName, resolvedCat, packSize, ratePerKg);
              resolvedItemId = Number(insItem.lastInsertRowid);
            }
          }
          secondaryResolved.push({
            item_id: resolvedItemId,
            category: resolvedCat,
            warehouse_id: Number(row.warehouse_id || body.byproduct_warehouse_id),
            pack_size_kg: packSize,
            bag_count: resolvedBags,
            qty_kg: qtyKg,
            rate_per_kg: ratePerKg,
            rate_per_bag: ratePerBag,
            total_value: val
          });
        }
      } else {
        const brokenQty = Number(body.broken_rice_qty_kg || 0);
        const branQty2 = Number(body.bran_qty_kg || 0);
        const huskQty2 = Number(body.husk_qty_kg || 0);
        if (brokenQty > 0) {
          secondaryResolved.push({
            item_id: brokenItem.id,
            category: "BROKEN_RICE",
            warehouse_id: body.byproduct_warehouse_id,
            pack_size_kg: 50,
            bag_count: Math.round(brokenQty / 50),
            qty_kg: brokenQty,
            rate_per_kg: brokenItem.default_rate,
            rate_per_bag: Number((brokenItem.default_rate * 50).toFixed(2)),
            total_value: Number((brokenQty * brokenItem.default_rate).toFixed(2))
          });
        }
        if (branQty2 > 0) {
          secondaryResolved.push({
            item_id: branItem.id,
            category: "RICE_BRAN",
            warehouse_id: body.byproduct_warehouse_id,
            pack_size_kg: 50,
            bag_count: Math.round(branQty2 / 50),
            qty_kg: branQty2,
            rate_per_kg: branItem.default_rate,
            rate_per_bag: Number((branItem.default_rate * 50).toFixed(2)),
            total_value: Number((branQty2 * branItem.default_rate).toFixed(2))
          });
        }
        if (huskQty2 > 0) {
          secondaryResolved.push({
            item_id: huskItem.id,
            category: "HUSK",
            warehouse_id: body.byproduct_warehouse_id,
            pack_size_kg: 35,
            bag_count: Math.round(huskQty2 / 35),
            qty_kg: huskQty2,
            rate_per_kg: huskItem.default_rate,
            rate_per_bag: Number((huskItem.default_rate * 35).toFixed(2)),
            total_value: Number((huskQty2 * huskItem.default_rate).toFixed(2))
          });
        }
      }
      const secondaryTotalKg = secondaryResolved.reduce((s, r) => s + r.qty_kg, 0);
      const totalOutput = Number((headRiceQty + secondaryTotalKg).toFixed(3));
      if (headRiceQty <= 0 || totalOutput > batch.input_paddy_qty_kg + 0.01) {
        throw new Error("Head rice must be positive and total output cannot exceed input paddy weight");
      }
      const brokenRiceQty = secondaryResolved.filter((r) => r.category === "BROKEN_RICE").reduce((s, r) => s + r.qty_kg, 0);
      const branQty = secondaryResolved.filter((r) => r.category === "RICE_BRAN").reduce((s, r) => s + r.qty_kg, 0);
      const huskQty = secondaryResolved.filter((r) => r.category === "HUSK" || r.category === "BY_PRODUCT").reduce((s, r) => s + r.qty_kg, 0);
      const byproductCredit = Number(secondaryResolved.reduce((s, r) => s + r.total_value, 0).toFixed(2));
      const addLabor = Number(body.labor_cost ?? 0);
      const addElec = Number(body.electricity_cost ?? 0);
      const addFuel = Number(body.fuel_boiler_cost ?? 0);
      const addMach = Number(body.machinery_overhead_cost ?? 0);
      const addPack = Number(body.packaging_cost ?? 0);
      const labor = Number(sheet.labor_cost || 0) + addLabor;
      const elec = Number(sheet.electricity_cost || 0) + addElec;
      const fuel = Number(sheet.fuel_boiler_cost || 0) + addFuel;
      const mach = Number(sheet.machinery_overhead_cost || 0) + addMach;
      const pack = Number(sheet.packaging_cost || 0) + addPack;
      const grossBatchCost = Number((Number(sheet.raw_paddy_cost) + labor + elec + fuel + mach + pack).toFixed(2));
      const netHeadRiceCost = Math.max(0, Number((grossBatchCost - byproductCredit).toFixed(2)));
      const costPerKgHeadRice = Number((netHeadRiceCost / headRiceQty).toFixed(4));
      const costPerBagHeadRice = Number((costPerKgHeadRice * 50).toFixed(2));
      const wastageKg = Math.max(0, Number((batch.input_paddy_qty_kg - totalOutput).toFixed(3)));
      const headRiceYieldPct = Number((headRiceQty / batch.input_paddy_qty_kg * 100).toFixed(2));
      const totalRecoveryPct = Number((totalOutput / batch.input_paddy_qty_kg * 100).toFixed(2));
      await db.prepare(
        `UPDATE production_batches
         SET head_rice_qty_kg = ?, broken_rice_qty_kg = ?, bran_qty_kg = ?, husk_qty_kg = ?,
             wastage_qty_kg = ?, head_rice_yield_pct = ?, total_recovery_pct = ?,
             status = 'COMPLETED', completed_at = datetime('now')
         WHERE id = ?`
      ).run(headRiceQty, brokenRiceQty, branQty, huskQty, wastageKg, headRiceYieldPct, totalRecoveryPct, batchId);
      await db.prepare(
        `UPDATE production_cost_sheets
         SET labor_cost = ?, electricity_cost = ?, fuel_boiler_cost = ?, machinery_overhead_cost = ?, packaging_cost = ?,
             gross_batch_cost = ?, byproduct_credit_value = ?, net_head_rice_cost = ?,
             cost_per_kg_head_rice = ?, cost_per_bag_head_rice = ?
         WHERE batch_id = ?`
      ).run(labor, elec, fuel, mach, pack, grossBatchCost, byproductCredit, netHeadRiceCost, costPerKgHeadRice, costPerBagHeadRice, batchId);
      const insertOutput = db.prepare(
        `INSERT INTO production_outputs (batch_id, item_id, warehouse_id, output_type, pack_size_kg, bag_count, qty_kg, rate_per_bag, allocated_unit_cost_per_kg, total_value, lot_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const hp of headPacksRaw) {
        const hpValue = Number((hp.qty_kg * costPerKgHeadRice).toFixed(2));
        const headLot = await createInventoryLot({
          prefix: "LOT-RIC",
          itemId: hp.item_id,
          warehouseId: hp.warehouse_id,
          sourceType: "PRODUCTION_OUTPUT",
          sourceId: batchId,
          originBatchId: batchId,
          qtyKg: hp.qty_kg,
          bagCount: hp.bag_count,
          packSizeKg: hp.pack_size_kg,
          unitCostPerKg: costPerKgHeadRice,
          movementType: "PRODUCTION_OUTPUT",
          employeeId: req.user.id
        });
        await insertOutput.run(
          batchId,
          hp.item_id,
          hp.warehouse_id,
          "HEAD_RICE",
          hp.pack_size_kg,
          hp.bag_count,
          hp.qty_kg,
          Number((costPerKgHeadRice * hp.pack_size_kg).toFixed(2)),
          costPerKgHeadRice,
          hpValue,
          headLot.lotId
        );
      }
      for (const sec of secondaryResolved) {
        const bLot = await createInventoryLot({
          prefix: "LOT-BYP",
          itemId: sec.item_id,
          warehouseId: sec.warehouse_id,
          sourceType: "PRODUCTION_OUTPUT",
          sourceId: batchId,
          originBatchId: batchId,
          qtyKg: sec.qty_kg,
          bagCount: sec.bag_count,
          packSizeKg: sec.pack_size_kg,
          unitCostPerKg: sec.rate_per_kg,
          movementType: "PRODUCTION_OUTPUT",
          employeeId: req.user.id
        });
        await insertOutput.run(
          batchId,
          sec.item_id,
          sec.warehouse_id,
          sec.category,
          sec.pack_size_kg,
          sec.bag_count,
          sec.qty_kg,
          sec.rate_per_bag,
          sec.rate_per_kg,
          sec.total_value,
          bLot.lotId
        );
      }
      const addOverhead = addLabor + addElec + addFuel + addMach + addPack;
      if (addOverhead > 0) {
        await db.prepare(
          `INSERT INTO production_batch_expenses (
            batch_id, expense_category, labor_cost, electricity_cost, fuel_boiler_cost, machinery_overhead_cost, packaging_cost,
            total_amount, payment_status, paid_amount, paid_at, notes, created_by
          ) VALUES (?, 'GENERAL', ?, ?, ?, ?, ?, ?, 'PAID', ?, datetime('now'), ?, ?)`
        ).run(batchId, addLabor, addElec, addFuel, addMach, addPack, addOverhead, addOverhead, "\u09B8\u09AE\u09BE\u09AA\u09A8\u09C0 \u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u0996\u09B0\u099A", req.user.id);
        await postJournalEntry({
          description: `Milling Overhead Capitalized - ${batch.batch_no} (${batch.process_type})`,
          referenceType: "PRODUCTION_BATCH",
          referenceId: batchId,
          employeeId: req.user.id,
          lines: [
            { accountCode: "1200", debit: addOverhead, credit: 0 },
            { accountCode: "1001", debit: 0, credit: addOverhead }
          ]
        });
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "PRODUCTION_BATCH_COMPLETED",
        entityType: "PRODUCTION_BATCH",
        entityId: batch.batch_no,
        afterObj: { head_rice_qty_kg: headRiceQty, byproduct_credit: byproductCredit, cost_per_kg: costPerKgHeadRice }
      });
      return { status: "COMPLETED", batch: await getEnrichedProductionBatch(batchId) };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/production-batches/:id/expenses", authenticate, requirePermission("production.manage"), async (req, res) => {
  const batchId = Number(req.params.id);
  const body = req.body;
  const batch = await db.prepare("SELECT * FROM production_batches WHERE id = ?").get(batchId);
  if (!batch) {
    res.status(404).json({ error: "Production batch not found" });
    return;
  }
  const addLabor = Math.max(0, Number(body.labor_cost || 0));
  const addElec = Math.max(0, Number(body.electricity_cost || 0));
  const addFuel = Math.max(0, Number(body.fuel_boiler_cost || 0));
  const addMach = Math.max(0, Number(body.machinery_overhead_cost || 0));
  const addPack = Math.max(0, Number(body.packaging_cost || 0));
  const addTotal = Number((addLabor + addElec + addFuel + addMach + addPack).toFixed(2));
  if (addTotal <= 0) {
    res.status(400).json({ error: "Enter at least one positive expense amount" });
    return;
  }
  const timing = body.payment_timing === "UNPAID" || body.payment_timing === "PARTIAL" ? body.payment_timing : "PAID";
  const paidNow = timing === "UNPAID" ? 0 : timing === "PARTIAL" ? Math.min(addTotal, Math.max(0, Number(body.paid_now || 0))) : addTotal;
  const dueNow = Number((addTotal - paidNow).toFixed(2));
  const payStatus = paidNow <= 0 ? "UNPAID" : dueNow <= 0.01 ? "PAID" : "PARTIAL";
  try {
    const result = await db.transaction(async () => {
      const sheet = await db.prepare("SELECT * FROM production_cost_sheets WHERE batch_id = ?").get(batchId);
      const labor = Number(sheet.labor_cost || 0) + addLabor;
      const elec = Number(sheet.electricity_cost || 0) + addElec;
      const fuel = Number(sheet.fuel_boiler_cost || 0) + addFuel;
      const mach = Number(sheet.machinery_overhead_cost || 0) + addMach;
      const pack = Number(sheet.packaging_cost || 0) + addPack;
      const grossBatchCost = Number((Number(sheet.raw_paddy_cost) + labor + elec + fuel + mach + pack).toFixed(2));
      const netHeadRiceCost = Math.max(0, Number((grossBatchCost - Number(sheet.byproduct_credit_value || 0)).toFixed(2)));
      const costPerKgHeadRice = batch.head_rice_qty_kg > 0 ? Number((netHeadRiceCost / batch.head_rice_qty_kg).toFixed(4)) : 0;
      const costPerBagHeadRice = batch.head_rice_qty_kg > 0 ? Number((costPerKgHeadRice * 50).toFixed(2)) : 0;
      await db.prepare(
        `UPDATE production_cost_sheets
         SET labor_cost = ?, electricity_cost = ?, fuel_boiler_cost = ?, machinery_overhead_cost = ?, packaging_cost = ?,
             gross_batch_cost = ?, net_head_rice_cost = ?, cost_per_kg_head_rice = ?, cost_per_bag_head_rice = ?
         WHERE batch_id = ?`
      ).run(labor, elec, fuel, mach, pack, grossBatchCost, netHeadRiceCost, costPerKgHeadRice, costPerBagHeadRice, batchId);
      let payAccountCode = "1001";
      let resolvedAccId = null;
      if (paidNow > 0) {
        const acc = body.account_id ? await db.prepare("SELECT id, account_code FROM accounts WHERE id = ?").get(body.account_id) : await db.prepare("SELECT id, account_code FROM accounts WHERE account_code = '1001' LIMIT 1").get();
        if (!acc) throw new Error("Cash/Bank account not found");
        payAccountCode = acc.account_code;
        resolvedAccId = acc.id;
      }
      const category = String(body.expense_category || "GENERAL").trim() || "GENERAL";
      const vendorName = String(body.vendor_name || "").trim();
      const expInfo = await db.prepare(
        `INSERT INTO production_batch_expenses (
            batch_id, expense_category, vendor_name, labor_cost, electricity_cost, fuel_boiler_cost, machinery_overhead_cost, packaging_cost,
            total_amount, payment_status, paid_amount, account_id, paid_at, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${paidNow > 0 ? "datetime('now')" : "NULL"}, ?, ?)`
      ).run(
        batchId,
        category,
        vendorName,
        addLabor,
        addElec,
        addFuel,
        addMach,
        addPack,
        addTotal,
        payStatus,
        paidNow,
        resolvedAccId,
        String(body.notes || "").trim(),
        req.user.id
      );
      const expenseId = Number(expInfo.lastInsertRowid);
      if (paidNow > 0 && resolvedAccId) {
        const paySeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM production_expense_payments").get()).nextId;
        const receiptNo = `EXPR-2026-${String(paySeq).padStart(4, "0")}`;
        await db.prepare(
          `INSERT INTO production_expense_payments (receipt_no, expense_id, batch_id, account_id, amount, payment_mode, notes, paid_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(receiptNo, expenseId, batchId, resolvedAccId, paidNow, payAccountCode === "1002" ? "BANK_TRANSFER" : "CASH", body.notes || "Initial expense payment", req.user.id);
      }
      await db.prepare(
        "INSERT OR IGNORE INTO accounts (account_code, name, account_type, balance, is_system) VALUES ('2002', 'Accrued Milling & Vendor Expenses Payable', 'LIABILITY', 0, 1)"
      ).run();
      const jeLines = [
        { accountCode: "1200", debit: addTotal, credit: 0 }
      ];
      if (paidNow > 0) jeLines.push({ accountCode: payAccountCode, debit: 0, credit: paidNow });
      if (dueNow > 0) jeLines.push({ accountCode: "2002", debit: 0, credit: dueNow });
      await postJournalEntry({
        description: `Milling Expense (${category}) - ${batch.batch_no}${vendorName ? ` \xB7 ${vendorName}` : ""}${body.notes ? ` (${body.notes})` : ""}`,
        referenceType: "PRODUCTION_BATCH",
        referenceId: batchId,
        employeeId: req.user.id,
        lines: jeLines
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "PRODUCTION_EXPENSE_ADDED",
        entityType: "PRODUCTION_BATCH",
        entityId: batch.batch_no,
        afterObj: { category, vendorName, addTotal, paidNow, dueNow, payStatus, grossBatchCost }
      });
      const updatedBatch = await getEnrichedProductionBatch(batchId);
      return {
        status: "OK",
        cost_sheet: updatedBatch?.cost_sheet || null,
        expense_logs: updatedBatch?.expense_logs || [],
        batch: updatedBatch
      };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/production-batches/:id/expenses/:expId/pay", authenticate, requirePermission("production.manage"), async (req, res) => {
  const batchId = Number(req.params.id);
  const expId = Number(req.params.expId);
  const body = req.body;
  const expense = await db.prepare("SELECT * FROM production_batch_expenses WHERE id = ? AND batch_id = ?").get(expId, batchId);
  if (!expense) {
    res.status(404).json({ error: "Expense entry not found for this batch" });
    return;
  }
  const batch = await db.prepare("SELECT id, batch_no FROM production_batches WHERE id = ?").get(batchId);
  if (!batch) {
    res.status(404).json({ error: "Production batch not found" });
    return;
  }
  const openDue = Number((Number(expense.total_amount || 0) - Number(expense.paid_amount || 0)).toFixed(2));
  if (openDue <= 0.01) {
    res.status(400).json({ error: "This expense is already fully paid" });
    return;
  }
  const payAmount = body.amount && Number(body.amount) > 0 ? Math.min(openDue, Number(Number(body.amount).toFixed(2))) : openDue;
  try {
    const result = await db.transaction(async () => {
      const acc = body.account_id ? await db.prepare("SELECT id, account_code, name FROM accounts WHERE id = ?").get(body.account_id) : await db.prepare("SELECT id, account_code, name FROM accounts WHERE account_code = '1001' LIMIT 1").get();
      if (!acc) throw new Error("Selected payment account not found");
      const nextPaid = Number((Number(expense.paid_amount || 0) + payAmount).toFixed(2));
      const nextStatus = nextPaid >= Number(expense.total_amount) - 0.01 ? "PAID" : "PARTIAL";
      await db.prepare(
        `UPDATE production_batch_expenses
         SET paid_amount = ?, payment_status = ?, account_id = ?, paid_at = datetime('now')
         WHERE id = ?`
      ).run(nextPaid, nextStatus, acc.id, expId);
      const paySeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM production_expense_payments").get()).nextId;
      const receiptNo = `EXPR-2026-${String(paySeq).padStart(4, "0")}`;
      const payIns = await db.prepare(
        `INSERT INTO production_expense_payments (receipt_no, expense_id, batch_id, account_id, amount, payment_mode, reference_no, notes, paid_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        receiptNo,
        expId,
        batchId,
        acc.id,
        payAmount,
        body.payment_mode || (acc.account_code === "1002" ? "BANK_TRANSFER" : "CASH"),
        String(body.reference_no || "").trim(),
        String(body.notes || "").trim() || "\u09AC\u09BE\u0995\u09BF \u0996\u09B0\u099A \u09AA\u09B0\u09BF\u09B6\u09CB\u09A7",
        req.user.id
      );
      const newPayId = Number(payIns.lastInsertRowid);
      await db.prepare(
        "INSERT OR IGNORE INTO accounts (account_code, name, account_type, balance, is_system) VALUES ('2002', 'Accrued Milling & Vendor Expenses Payable', 'LIABILITY', 0, 1)"
      ).run();
      await postJournalEntry({
        description: `Milling Due Expense Paid (${receiptNo}) - ${batch.batch_no}${expense.vendor_name ? ` (${expense.vendor_name})` : ""}`,
        referenceType: "PRODUCTION_EXPENSE_PAYMENT",
        referenceId: expId,
        employeeId: req.user.id,
        lines: [
          { accountCode: "2002", debit: payAmount, credit: 0 },
          { accountCode: acc.account_code, debit: 0, credit: payAmount }
        ]
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "PRODUCTION_EXPENSE_PAID",
        entityType: "PRODUCTION_BATCH",
        entityId: batch.batch_no,
        afterObj: { receipt_no: receiptNo, expense_id: expId, payAmount, nextPaid, nextStatus, account: acc.name }
      });
      const receipt = await db.prepare(
        `SELECT pep.*, a.name as account_name, emp.full_name as paid_by_name,
                  pbe.expense_category, pbe.vendor_name, pbe.total_amount as expense_total
           FROM production_expense_payments pep
           JOIN production_batch_expenses pbe ON pbe.id = pep.expense_id
           JOIN accounts a ON a.id = pep.account_id
           LEFT JOIN employees emp ON emp.id = pep.paid_by
           WHERE pep.id = ?`
      ).get(newPayId);
      return { status: "PAID", receipt, batch: await getEnrichedProductionBatch(batchId) };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/supplier-bags", authenticate, async (req, res) => {
  const supplierIdFilter = req.query.supplier_id ? Number(req.query.supplier_id) : null;
  const summaries = await db.prepare(
    `SELECT
        pt.id as supplier_id,
        pt.party_code,
        pt.name as supplier_name,
        pt.phone,
        pt.address,
        COALESCE(SUM(CASE WHEN sbl.direction = 'OUT_TO_SUPPLIER' THEN sbl.jute_qty ELSE 0 END), 0) as jute_taken,
        COALESCE(SUM(CASE WHEN sbl.direction = 'IN_FROM_SUPPLIER' THEN sbl.jute_qty ELSE 0 END), 0) as jute_deposited,
        COALESCE(SUM(CASE WHEN sbl.direction = 'OUT_TO_SUPPLIER' THEN sbl.jute_qty ELSE -sbl.jute_qty END), 0) as jute_net,
        COALESCE(SUM(CASE WHEN sbl.direction = 'OUT_TO_SUPPLIER' THEN sbl.plastic_qty ELSE 0 END), 0) as plastic_taken,
        COALESCE(SUM(CASE WHEN sbl.direction = 'IN_FROM_SUPPLIER' THEN sbl.plastic_qty ELSE 0 END), 0) as plastic_deposited,
        COALESCE(SUM(CASE WHEN sbl.direction = 'OUT_TO_SUPPLIER' THEN sbl.plastic_qty ELSE -sbl.plastic_qty END), 0) as plastic_net,
        COALESCE(SUM(CASE WHEN sbl.direction = 'OUT_TO_SUPPLIER' THEN sbl.total_qty ELSE 0 END), 0) as total_taken,
        COALESCE(SUM(CASE WHEN sbl.direction = 'IN_FROM_SUPPLIER' THEN sbl.total_qty ELSE 0 END), 0) as total_deposited,
        COALESCE(SUM(CASE WHEN sbl.direction = 'OUT_TO_SUPPLIER' THEN sbl.total_qty ELSE -sbl.total_qty END), 0) as total_net,
        COUNT(sbl.id) as tx_count
       FROM parties pt
       LEFT JOIN supplier_bag_ledger sbl ON sbl.supplier_id = pt.id
       WHERE pt.party_type IN ('SUPPLIER', 'BOTH') AND pt.is_active = 1
       GROUP BY pt.id, pt.party_code, pt.name, pt.phone, pt.address
       ORDER BY pt.name ASC`
  ).all();
  const entries = supplierIdFilter ? await db.prepare(
    `SELECT sbl.*, pt.name as supplier_name, pt.party_code, e.full_name as created_by_name
           FROM supplier_bag_ledger sbl
           JOIN parties pt ON pt.id = sbl.supplier_id
           LEFT JOIN employees e ON e.id = sbl.created_by
           WHERE sbl.supplier_id = ?
           ORDER BY sbl.entry_date DESC, sbl.id DESC`
  ).all(supplierIdFilter) : await db.prepare(
    `SELECT sbl.*, pt.name as supplier_name, pt.party_code, e.full_name as created_by_name
           FROM supplier_bag_ledger sbl
           JOIN parties pt ON pt.id = sbl.supplier_id
           LEFT JOIN employees e ON e.id = sbl.created_by
           ORDER BY sbl.entry_date DESC, sbl.id DESC
           LIMIT 300`
  ).all();
  res.json({ summaries, entries });
});
app.post("/api/v1/supplier-bags", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const perms = req.user?.permissions || [];
  const allowed = roleCode === "OWNER" || roleCode === "MANAGER" || roleCode === "GODOWN_KEEPER" || perms.includes("paddy.purchase.create") || perms.includes("purchases.create") || perms.includes("parties.manage");
  if (!allowed) {
    res.status(403).json({ error: "Permission denied to record supplier bag transactions" });
    return;
  }
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const juteQty = Math.max(0, Math.round(Number(body.jute_qty || 0)));
  const plasticQty = Math.max(0, Math.round(Number(body.plastic_qty || 0)));
  const totalQty = juteQty + plasticQty;
  if (!body.supplier_id || totalQty <= 0) {
    res.status(400).json({ error: "Supplier and at least one Jute or Plastic bag quantity (> 0) are required" });
    return;
  }
  const entryType = body.entry_type || "ADVANCE_ISSUE";
  const direction = entryType === "EMPTY_RETURN" || entryType === "PADDY_DEPOSIT" ? "IN_FROM_SUPPLIER" : "OUT_TO_SUPPLIER";
  const entryDate = String(body.entry_date || "").trim() || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM supplier_bag_ledger").get()).nextId;
      const entryNo = `BAG-2026-${String(seq).padStart(4, "0")}`;
      const info = await db.prepare(
        `INSERT INTO supplier_bag_ledger (
            client_uuid, entry_no, supplier_id, entry_type, direction,
            jute_qty, plastic_qty, total_qty, reference_type, reference_id, reference_no, entry_date, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', NULL, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        entryNo,
        body.supplier_id,
        entryType,
        direction,
        juteQty,
        plasticQty,
        totalQty,
        String(body.reference_no || "").trim(),
        entryDate,
        String(body.notes || "").trim(),
        req.user.id
      );
      const created = await db.prepare(
        `SELECT sbl.*, pt.name as supplier_name, pt.party_code
           FROM supplier_bag_ledger sbl
           JOIN parties pt ON pt.id = sbl.supplier_id
           WHERE sbl.id = ?`
      ).get(Number(info.lastInsertRowid));
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: `BAG_${entryType}`,
        entityType: "SUPPLIER_BAG_LEDGER",
        entityId: entryNo,
        afterObj: { supplier_id: body.supplier_id, direction, juteQty, plasticQty, totalQty }
      });
      const responseObj = { status: "SYNCED", entry: created };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: "/api/v1/supplier-bags",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.delete("/api/v1/supplier-bags/:id", authenticate, async (req, res) => {
  const roleCode = req.user?.role_code;
  const canDelete = roleCode === "OWNER" || roleCode === "MANAGER" || (req.user?.permissions || []).includes("parties.manage");
  if (!canDelete) {
    res.status(403).json({ error: "Permission denied" });
    return;
  }
  const id = Number(req.params.id);
  const existing = await db.prepare("SELECT * FROM supplier_bag_ledger WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Bag ledger entry not found" });
    return;
  }
  if (existing.reference_type === "PADDY_PURCHASE") {
    res.status(400).json({ error: "Purchase-linked bag deposits cannot be deleted directly" });
    return;
  }
  await db.prepare("DELETE FROM supplier_bag_ledger WHERE id = ?").run(id);
  res.json({ deleted: true });
});
app.get("/api/v1/sales-invoices", authenticate, async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const [invoices, returnsRaw] = await Promise.all([
    db.prepare(
      `SELECT s.*, pt.name as customer_name
         FROM sales_invoices s
         JOIN parties pt ON pt.id = s.customer_id
         ORDER BY s.id DESC`
    ).all(),
    db.prepare(
      `SELECT r.*, r.total_qty_kg as return_qty_kg, r.total_bags as return_bags,
                si.invoice_no, pt.name as customer_name,
                a.name as account_name, emp.full_name as created_by_name
         FROM sales_returns r
         JOIN sales_invoices si ON si.id = r.invoice_id
         JOIN parties pt ON pt.id = r.customer_id
         LEFT JOIN accounts a ON a.id = r.account_id
         LEFT JOIN employees emp ON emp.id = r.created_by
         ORDER BY r.id DESC`
    ).all()
  ]);
  const returnsByInv = /* @__PURE__ */ new Map();
  const returnedByLineId = /* @__PURE__ */ new Map();
  for (const r of returnsRaw) {
    let parsedItems = [];
    try {
      const raw = typeof r.items_json === "string" ? JSON.parse(r.items_json) : [];
      if (Array.isArray(raw)) parsedItems = raw;
    } catch {
      parsedItems = [];
    }
    for (const it of parsedItems) {
      const lid = Number(it.invoice_item_id || 0);
      if (lid > 0) {
        const cur = returnedByLineId.get(lid) || { qty: 0, bags: 0 };
        cur.qty = Number((cur.qty + Number(it.return_qty_kg || 0)).toFixed(3));
        cur.bags = Math.round(cur.bags + Number(it.return_bags || 0));
        returnedByLineId.set(lid, cur);
      }
    }
    const iid = Number(r.invoice_id);
    if (!returnsByInv.has(iid)) returnsByInv.set(iid, []);
    returnsByInv.get(iid).push({ ...r, items: parsedItems });
  }
  const invIds = invoices.map((inv) => Number(inv.id));
  const linesByInv = /* @__PURE__ */ new Map();
  if (invIds.length > 0) {
    const placeholders = invIds.map(() => "?").join(",");
    const allLines = await db.prepare(
      `SELECT sii.*, i.name as item_name, w.name as warehouse_name
         FROM sales_invoice_items sii
         JOIN items i ON i.id = sii.item_id
         JOIN warehouses w ON w.id = sii.warehouse_id
         WHERE sii.invoice_id IN (${placeholders})`
    ).all(...invIds);
    for (const l of allLines) {
      const iid = Number(l.invoice_id);
      if (!linesByInv.has(iid)) linesByInv.set(iid, []);
      linesByInv.get(iid).push(l);
    }
  }
  const enrichedInvoices = invoices.map((inv) => {
    const lines = linesByInv.get(Number(inv.id)) || [];
    return {
      ...inv,
      returned_qty_kg: Number(inv.returned_qty_kg || 0),
      returned_amount: Number(inv.returned_amount || 0),
      return_logs: returnsByInv.get(Number(inv.id)) || [],
      items: lines.map((l) => {
        const retInfo = returnedByLineId.get(Number(l.id));
        return {
          ...l,
          returned_qty_kg: retInfo?.qty ?? 0,
          returned_bags: retInfo?.bags ?? 0
        };
      })
    };
  });
  res.json({
    invoices: enrichedInvoices
  });
});
app.post("/api/v1/sales-invoices", authenticate, requirePermission("rice.sale.create"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  if (!body.customer_id || !body.items?.length) {
    res.status(400).json({ error: "Customer and at least one invoice line item are required" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM sales_invoices").get()).nextId;
      const invoiceNo = `INV-2026-${String(seq).padStart(4, "0")}`;
      const qrUid = crypto4.randomUUID();
      const getItemBagWeight = db.prepare("SELECT bag_weight_kg FROM items WHERE id = ?");
      const getLotPackSize = db.prepare("SELECT pack_size_kg FROM inventory_lots WHERE id = ?");
      const resolvedLines = [];
      for (const line of body.items) {
        const bagCount = Math.max(0, Math.round(Number(line.bag_count || 0)));
        const lotInfo = line.preferred_lot_id ? await getLotPackSize.get(line.preferred_lot_id) : void 0;
        const itemInfo = await getItemBagWeight.get(line.item_id);
        const packSizeKg = Number(line.pack_size_kg || 0) > 0 ? Number(line.pack_size_kg) : Number(lotInfo?.pack_size_kg || 0) > 0 ? Number(lotInfo.pack_size_kg) : Number(itemInfo?.bag_weight_kg || 50) || 50;
        const ratePerBagInput = Number(line.rate_per_bag || 0);
        const qtyKg = Number(line.qty_kg || 0) > 0 ? Number(line.qty_kg) : Number((bagCount * packSizeKg).toFixed(3));
        if (qtyKg <= 0) {
          throw new Error("Line item weight / bag quantity must be greater than zero");
        }
        const usesBagPricing = bagCount > 0 && ratePerBagInput > 0;
        const lineTotal = usesBagPricing ? Number((bagCount * ratePerBagInput).toFixed(2)) : Number((qtyKg * Number(line.rate_per_kg || 0)).toFixed(2));
        const ratePerKg = usesBagPricing ? Number((lineTotal / qtyKg).toFixed(4)) : Number(line.rate_per_kg || 0);
        const ratePerBag = usesBagPricing ? ratePerBagInput : bagCount > 0 ? Number((lineTotal / bagCount).toFixed(2)) : 0;
        resolvedLines.push({
          ...line,
          bagCount,
          packSizeKg,
          ratePerBag,
          qtyKg,
          ratePerKg,
          lineTotal
        });
      }
      const subtotal = Number(resolvedLines.reduce((s, l) => s + l.lineTotal, 0).toFixed(2));
      const tax = Number(body.tax_amount || 0);
      const discount = Number(body.discount_amount || 0);
      const totalAmount = Math.max(0, Number((subtotal + tax - discount).toFixed(2)));
      const paidAmt = Math.min(totalAmount, Math.max(0, Number(body.paid_amount || 0)));
      const payStatus = paidAmt <= 0 ? "UNPAID" : paidAmt >= totalAmount ? "PAID" : "PARTIAL";
      const info = await db.prepare(
        `INSERT INTO sales_invoices (
            client_uuid, invoice_no, customer_id, subtotal_amount, tax_amount, discount_amount,
            total_amount, total_cogs, paid_amount, payment_status, vehicle_no, qr_code_uid, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        invoiceNo,
        body.customer_id,
        subtotal,
        tax,
        discount,
        totalAmount,
        0,
        paidAmt,
        payStatus,
        body.vehicle_no || "",
        qrUid,
        req.user.id
      );
      const invoiceId = Number(info.lastInsertRowid);
      let totalCogs = 0;
      const insertLine = db.prepare(
        `INSERT INTO sales_invoice_items (
          invoice_id, item_id, warehouse_id, bag_count, pack_size_kg, rate_per_bag,
          qty_kg, rate_per_kg, line_total, costing_method, line_cogs
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertLotAlloc = db.prepare(
        `INSERT INTO sales_invoice_lot_allocations (
          invoice_id, invoice_item_id, lot_id, batch_id, item_id, qty_kg, bag_count, cost_per_kg, cost_amount, sale_rate_per_kg, sale_amount, profit_amount
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const line of resolvedLines) {
        const cm = line.costing_method || "FIFO";
        const consumed = await consumeWarehouseStock({
          itemId: line.item_id,
          warehouseId: line.warehouse_id,
          qtyKg: line.qtyKg,
          bagCount: line.bagCount > 0 ? line.bagCount : void 0,
          preferredLotId: line.preferred_lot_id,
          preferredBatchId: line.preferred_batch_id,
          costingMethod: cm,
          movementType: "RICE_SALE_OUT",
          referenceType: "SALES_INVOICE",
          referenceId: invoiceId,
          employeeId: req.user.id
        });
        const lineInfo = await insertLine.run(
          invoiceId,
          line.item_id,
          line.warehouse_id,
          line.bagCount,
          line.packSizeKg,
          line.ratePerBag,
          line.qtyKg,
          line.ratePerKg,
          line.lineTotal,
          cm,
          consumed.totalCost
        );
        const invoiceItemId = Number(lineInfo.lastInsertRowid);
        let allocatedSaleTotal = 0;
        for (let idx = 0; idx < consumed.consumedLots.length; idx++) {
          const lotDetail = consumed.consumedLots[idx];
          const linkedBatchId = lotDetail.origin_batch_id != null ? Number(lotDetail.origin_batch_id) : lotDetail.source_type === "PRODUCTION_OUTPUT" && lotDetail.source_id ? Number(lotDetail.source_id) : null;
          const isLast = idx === consumed.consumedLots.length - 1;
          const saleAmt = isLast ? Number((line.lineTotal - allocatedSaleTotal).toFixed(2)) : Number((lotDetail.qty_taken_kg / line.qtyKg * line.lineTotal).toFixed(2));
          allocatedSaleTotal += saleAmt;
          const costAmt = Number(lotDetail.cost_amount.toFixed(2));
          const profitAmt = Number((saleAmt - costAmt).toFixed(2));
          await insertLotAlloc.run(
            invoiceId,
            invoiceItemId,
            lotDetail.lot_id,
            linkedBatchId,
            line.item_id,
            lotDetail.qty_taken_kg,
            lotDetail.bags_taken,
            lotDetail.unit_cost_per_kg,
            costAmt,
            line.ratePerKg,
            saleAmt,
            profitAmt
          );
        }
        totalCogs += consumed.totalCost;
      }
      await db.prepare("UPDATE sales_invoices SET total_cogs = ? WHERE id = ?").run(Number(totalCogs.toFixed(2)), invoiceId);
      const dueAmt = totalAmount - paidAmt;
      await db.prepare("UPDATE parties SET current_balance = current_balance + ? WHERE id = ?").run(dueAmt, body.customer_id);
      const jeLines = [
        { accountCode: "1100", debit: dueAmt, credit: 0, partyId: body.customer_id },
        { accountCode: "4001", debit: 0, credit: totalAmount },
        { accountCode: "5001", debit: totalCogs, credit: 0 },
        { accountCode: "1200", debit: 0, credit: totalCogs }
      ];
      if (paidAmt > 0) jeLines.push({ accountCode: "1001", debit: paidAmt, credit: 0, partyId: body.customer_id });
      await postJournalEntry({
        description: `Sales Invoice ${invoiceNo}`,
        referenceType: "SALES_INVOICE",
        referenceId: invoiceId,
        employeeId: req.user.id,
        lines: jeLines
      });
      const cust = await db.prepare("SELECT name FROM parties WHERE id = ?").get(body.customer_id);
      await registerQrTag({
        qrCodeUid: qrUid,
        entityType: "SALES_INVOICE",
        entityId: invoiceId,
        entityCode: invoiceNo,
        payload: { invoice_no: invoiceNo, customer: cust.name, total: totalAmount, vehicle: body.vehicle_no || "" }
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "SALES_INVOICE_CREATED",
        entityType: "SALES_INVOICE",
        entityId: invoiceNo,
        afterObj: { customer: cust.name, total_amount: totalAmount, total_cogs: totalCogs },
        deviceType: body.client_type || "WEB_PWA"
      });
      const created = await db.prepare("SELECT s.*, pt.name as customer_name FROM sales_invoices s JOIN parties pt ON pt.id = s.customer_id WHERE s.id = ?").get(invoiceId);
      const lineItems = await db.prepare(
        `SELECT sii.*, i.name as item_name, w.name as warehouse_name
           FROM sales_invoice_items sii
           JOIN items i ON i.id = sii.item_id
           JOIN warehouses w ON w.id = sii.warehouse_id
           WHERE sii.invoice_id = ?`
      ).all(invoiceId);
      const responseObj = { status: "SYNCED", invoice: { ...created, items: lineItems } };
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/sales-invoices",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      await recordSyncLog({
        clientUuid,
        deviceId: body.device_id || "WEB-BROWSER",
        clientType: body.client_type || "WEB_PWA",
        endpoint: "/api/v1/sales-invoices",
        status: "CONFLICT",
        conflictReason: err.message,
        employeeId: req.user.id
      });
      res.status(409).json({ error: err.message, code: "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/sales-invoices/:id/return", authenticate, requirePermission("rice.sale.create"), async (req, res) => {
  if (rejectPhysicalOnlyUser(req, res)) return;
  const invoiceId = Number(req.params.id);
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const returnType = body.return_type === "FINANCIAL_ADJUSTMENT" ? "FINANCIAL_ADJUSTMENT" : "PHYSICAL_RETURN";
  try {
    const result = await db.transaction(async () => {
      const inv = await db.prepare(
        `SELECT s.*, pt.name as customer_name
           FROM sales_invoices s
           JOIN parties pt ON pt.id = s.customer_id
           WHERE s.id = ?`
      ).get(invoiceId);
      if (!inv) throw new Error("Sales invoice not found");
      const invLines = await db.prepare(
        `SELECT sii.*, i.name as item_name, w.name as warehouse_name
           FROM sales_invoice_items sii
           JOIN items i ON i.id = sii.item_id
           JOIN warehouses w ON w.id = sii.warehouse_id
           WHERE sii.invoice_id = ?
           ORDER BY sii.id ASC`
      ).all(invoiceId);
      const prevReturns = await db.prepare("SELECT items_json FROM sales_returns WHERE invoice_id = ?").all(invoiceId);
      const prevReturnedByLine = /* @__PURE__ */ new Map();
      for (const pr of prevReturns) {
        try {
          const arr = JSON.parse(pr.items_json || "[]");
          if (Array.isArray(arr)) {
            for (const row of arr) {
              const lid = Number(row.invoice_item_id || 0);
              if (lid > 0) {
                const cur = prevReturnedByLine.get(lid) || { qty: 0, bags: 0 };
                cur.qty = Number((cur.qty + Number(row.return_qty_kg || 0)).toFixed(3));
                cur.bags = Math.round(cur.bags + Number(row.return_bags || 0));
                prevReturnedByLine.set(lid, cur);
              }
            }
          }
        } catch {
        }
      }
      const maxReturnableAmt = Math.max(0, Number((Number(inv.total_amount) - Number(inv.returned_amount || 0)).toFixed(2)));
      if (maxReturnableAmt <= 9e-3) {
        throw new Error(`Invoice ${inv.invoice_no} has already been fully returned/adjusted`);
      }
      const lineById = new Map(invLines.map((l) => [l.id, l]));
      const invoiceScaleFactor = Number(inv.subtotal_amount || 0) > 0 ? Number(inv.total_amount) / Number(inv.subtotal_amount) : 1;
      const returnItems = [];
      if (returnType === "PHYSICAL_RETURN") {
        const reqItems = Array.isArray(body.items) ? body.items : [];
        for (const reqLine of reqItems) {
          const line = lineById.get(Number(reqLine.invoice_item_id));
          if (!line) continue;
          const prev = prevReturnedByLine.get(line.id) || { qty: 0, bags: 0 };
          const maxLineQty = Math.max(0, Number((Number(line.qty_kg) - prev.qty).toFixed(3)));
          const packKg = Number(line.pack_size_kg || 0) || (line.bag_count > 0 ? line.qty_kg / line.bag_count : 50);
          const reqBags = Math.max(0, Math.round(Number(reqLine.return_bags || 0)));
          const reqQty = Number(reqLine.return_qty_kg || 0) > 0 ? Number(Number(reqLine.return_qty_kg).toFixed(3)) : Number((reqBags * packKg).toFixed(3));
          if (reqQty <= 0) continue;
          if (reqQty > maxLineQty + 0.01) {
            throw new Error(
              `Cannot return ${reqQty.toFixed(2)} kg of ${line.item_name} \u2014 only ${maxLineQty.toFixed(2)} kg remains returnable`
            );
          }
          const ratio = Number(line.qty_kg) > 0 ? Math.min(1, reqQty / Number(line.qty_kg)) : 0;
          const computedLineAmt = Number((Number(line.line_total) * ratio * invoiceScaleFactor).toFixed(2));
          const lineAmt = reqLine.return_amount && Number(reqLine.return_amount) > 0 ? Number(Number(reqLine.return_amount).toFixed(2)) : computedLineAmt;
          const lineCogsRev = Number((Number(line.line_cogs || 0) * ratio).toFixed(2));
          returnItems.push({
            invoice_item_id: line.id,
            item_id: line.item_id,
            item_name: line.item_name,
            warehouse_id: line.warehouse_id,
            warehouse_name: line.warehouse_name,
            return_bags: reqBags,
            return_qty_kg: reqQty,
            return_amount: lineAmt,
            cogs_reversed: lineCogsRev
          });
        }
        if (returnItems.length === 0) {
          throw new Error("Select at least one invoice item with return quantity > 0");
        }
      }
      const sumLineReturnAmt = Number(returnItems.reduce((s, it) => s + it.return_amount, 0).toFixed(2));
      const returnAmount = body.return_amount && Number(body.return_amount) > 0 ? Math.min(maxReturnableAmt, Number(Number(body.return_amount).toFixed(2))) : Math.min(maxReturnableAmt, sumLineReturnAmt);
      if (returnAmount <= 0) {
        throw new Error("Return / adjustment amount must be greater than zero");
      }
      const returnQtyKg = Number(returnItems.reduce((s, it) => s + it.return_qty_kg, 0).toFixed(3));
      const returnBags = Math.round(returnItems.reduce((s, it) => s + it.return_bags, 0));
      const totalCogsReversed = Number(returnItems.reduce((s, it) => s + it.cogs_reversed, 0).toFixed(2));
      const refundMode = body.refund_mode === "CASH_REFUND" ? "CASH_REFUND" : "ADJUST_RECEIVABLE";
      let accRow;
      if (refundMode === "CASH_REFUND") {
        accRow = body.account_id ? await db.prepare("SELECT id, account_code, name FROM accounts WHERE id = ?").get(Number(body.account_id)) : await db.prepare("SELECT id, account_code, name FROM accounts WHERE account_code = '1001' LIMIT 1").get();
        if (!accRow) throw new Error("Refund account not found");
      }
      const retSeq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM sales_returns").get()).nextId;
      const returnNo = `SRT-2026-${String(retSeq).padStart(4, "0")}`;
      const retIns = await db.prepare(
        `INSERT INTO sales_returns (
            client_uuid, return_no, invoice_id, customer_id, return_type,
            total_qty_kg, total_bags, return_amount, cogs_reversed,
            refund_mode, account_id, items_json, reason, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        returnNo,
        invoiceId,
        inv.customer_id,
        returnType,
        returnQtyKg,
        returnBags,
        returnAmount,
        totalCogsReversed,
        refundMode,
        accRow?.id ?? null,
        JSON.stringify(returnItems),
        String(body.reason || "").trim(),
        req.user.id
      );
      const returnId = Number(retIns.lastInsertRowid);
      if (returnType === "PHYSICAL_RETURN") {
        for (const it of returnItems) {
          const line = lineById.get(it.invoice_item_id);
          const allocs = await db.prepare(
            `SELECT sila.lot_id, sila.qty_kg, sila.bag_count, sila.cost_per_kg,
                      il.warehouse_id, il.weight_pending
               FROM sales_invoice_lot_allocations sila
               JOIN inventory_lots il ON il.id = sila.lot_id
               WHERE sila.invoice_item_id = ?
               ORDER BY sila.id DESC`
          ).all(it.invoice_item_id);
          let remQty = it.return_qty_kg;
          let remBags = it.return_bags;
          for (const alloc of allocs) {
            if (remQty <= 1e-4) break;
            if (Number(alloc.weight_pending || 0) !== 0) continue;
            const restoreQty = Math.min(remQty, Number(alloc.qty_kg || remQty));
            const restoreBags = remBags > 0 ? Math.min(remBags, Number(alloc.bag_count || remBags)) : 0;
            const unitCost = Number(alloc.cost_per_kg || (it.return_qty_kg > 0 ? it.cogs_reversed / it.return_qty_kg : 0));
            await db.prepare(
              `UPDATE inventory_lots
                 SET remaining_qty_kg = remaining_qty_kg + ?,
                     remaining_bags = remaining_bags + ?,
                     version = version + 1
                 WHERE id = ?`
            ).run(restoreQty, restoreBags, alloc.lot_id);
            await db.prepare(
              `INSERT INTO stock_ledger (
                  item_id, warehouse_id, lot_id, movement_type, qty_change_kg, bag_change,
                  unit_cost, total_cost, reference_type, reference_id, created_by
                ) VALUES (?, ?, ?, 'SALES_RETURN', ?, ?, ?, ?, 'SALES_RETURN', ?, ?)`
            ).run(
              it.item_id,
              alloc.warehouse_id,
              alloc.lot_id,
              restoreQty,
              restoreBags,
              unitCost,
              Number((restoreQty * unitCost).toFixed(2)),
              returnId,
              req.user.id
            );
            remQty = Number((remQty - restoreQty).toFixed(3));
            remBags = Math.max(0, remBags - restoreBags);
          }
          if (remQty > 1e-4) {
            const unitCost = it.return_qty_kg > 0 ? Number((it.cogs_reversed / it.return_qty_kg).toFixed(4)) : 0;
            await createInventoryLot({
              prefix: "LOT-SRET",
              itemId: it.item_id,
              warehouseId: it.warehouse_id,
              qtyKg: remQty,
              bagCount: remBags,
              packSizeKg: Number(line.pack_size_kg || 50) || 50,
              unitCostPerKg: unitCost,
              sourceType: "SALES_RETURN",
              sourceId: returnId,
              employeeId: req.user.id,
              movementType: "SALES_RETURN"
            });
          }
        }
      }
      const nextReturnedQty = Number((Number(inv.returned_qty_kg || 0) + returnQtyKg).toFixed(3));
      const nextReturnedAmt = Number((Number(inv.returned_amount || 0) + returnAmount).toFixed(2));
      const netTotalAfter = Math.max(0, Number((Number(inv.total_amount) - nextReturnedAmt).toFixed(2)));
      const nextStatus = Number(inv.paid_amount || 0) >= netTotalAfter - 0.01 ? "PAID" : Number(inv.paid_amount || 0) > 0 ? "PARTIAL" : "UNPAID";
      await db.prepare("UPDATE sales_invoices SET returned_qty_kg = ?, returned_amount = ?, payment_status = ? WHERE id = ?").run(nextReturnedQty, nextReturnedAmt, nextStatus, invoiceId);
      if (refundMode === "ADJUST_RECEIVABLE") {
        await db.prepare("UPDATE parties SET current_balance = current_balance - ? WHERE id = ?").run(returnAmount, inv.customer_id);
      }
      const jeLines = [
        { accountCode: "4001", debit: returnAmount, credit: 0 },
        {
          accountCode: refundMode === "CASH_REFUND" && accRow ? accRow.account_code : "1100",
          debit: 0,
          credit: returnAmount,
          partyId: refundMode === "ADJUST_RECEIVABLE" ? inv.customer_id : null
        }
      ];
      if (returnType === "PHYSICAL_RETURN" && totalCogsReversed > 0) {
        jeLines.push({ accountCode: "1200", debit: totalCogsReversed, credit: 0 });
        jeLines.push({ accountCode: "5001", debit: 0, credit: totalCogsReversed });
      }
      await postJournalEntry({
        description: returnType === "FINANCIAL_ADJUSTMENT" ? `Sales Invoice Adjustment ${returnNo} against ${inv.invoice_no} (\u09F3${returnAmount})` : `Sales Return ${returnNo} against ${inv.invoice_no} (${returnQtyKg} kg)`,
        referenceType: "SALES_RETURN",
        referenceId: returnId,
        employeeId: req.user.id,
        lines: jeLines
      });
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "SALES_INVOICE_RETURNED",
        entityType: "SALES_RETURN",
        entityId: returnNo,
        afterObj: {
          invoice_no: inv.invoice_no,
          return_type: returnType,
          return_qty_kg: returnQtyKg,
          return_amount: returnAmount,
          refund_mode: refundMode
        }
      });
      const retRow = await db.prepare(
        `SELECT r.*, r.total_qty_kg as return_qty_kg, r.total_bags as return_bags,
                  si.invoice_no, pt.name as customer_name,
                  a.name as account_name, emp.full_name as created_by_name
           FROM sales_returns r
           JOIN sales_invoices si ON si.id = r.invoice_id
           JOIN parties pt ON pt.id = r.customer_id
           LEFT JOIN accounts a ON a.id = r.account_id
           LEFT JOIN employees emp ON emp.id = r.created_by
           WHERE r.id = ?`
      ).get(returnId);
      const responseObj = {
        status: "SYNCED",
        return_record: { ...retRow, items: returnItems }
      };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: `/api/v1/sales-invoices/${invoiceId}/return`,
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/delivery-challans", authenticate, async (_req, res) => {
  const invoices = await db.prepare(
    `SELECT s.id, s.invoice_no, s.vehicle_no, s.qr_code_uid, s.created_at, pt.name as customer_name
       FROM sales_invoices s
       JOIN parties pt ON pt.id = s.customer_id
       ORDER BY s.id DESC`
  ).all();
  const challanInvIds = invoices.map((inv) => Number(inv.id));
  const invLinesMap = /* @__PURE__ */ new Map();
  if (challanInvIds.length > 0) {
    const placeholders = challanInvIds.map(() => "?").join(",");
    const allChallanLines = await db.prepare(
      `SELECT sii.invoice_id, sii.warehouse_id, w.name as warehouse_name, sii.item_id, i.name as item_name,
                sii.bag_count, sii.pack_size_kg, sii.qty_kg
         FROM sales_invoice_items sii
         JOIN items i ON i.id = sii.item_id
         JOIN warehouses w ON w.id = sii.warehouse_id
         WHERE sii.invoice_id IN (${placeholders})
         ORDER BY sii.id ASC`
    ).all(...challanInvIds);
    for (const l of allChallanLines) {
      const iid = Number(l.invoice_id);
      if (!invLinesMap.has(iid)) invLinesMap.set(iid, []);
      invLinesMap.get(iid).push(l);
    }
  }
  const invoiceChallans = invoices.map((inv) => {
    const lines = invLinesMap.get(Number(inv.id)) || [];
    const cleanItems = lines.map((l) => ({
      warehouse_id: Number(l.warehouse_id),
      warehouse_name: String(l.warehouse_name || ""),
      item_id: Number(l.item_id),
      item_name: String(l.item_name || ""),
      bag_count: Number(l.bag_count || 0),
      pack_size_kg: Number(l.pack_size_kg || 0),
      qty_kg: Number(l.qty_kg || 0)
    }));
    return {
      source_type: "SALES_INVOICE",
      source_id: Number(inv.id),
      challan_no: String(inv.invoice_no),
      ref_challan_no: "",
      customer_name: String(inv.customer_name || ""),
      vehicle_no: String(inv.vehicle_no || ""),
      qr_code_uid: String(inv.qr_code_uid || ""),
      created_at: String(inv.created_at || ""),
      total_bags: cleanItems.reduce((s, x) => s + x.bag_count, 0),
      total_qty_kg: Number(cleanItems.reduce((s, x) => s + x.qty_kg, 0).toFixed(3)),
      items: cleanItems
    };
  });
  const paddySales = await db.prepare(
    `SELECT ps.id, ps.sale_no, ps.challan_no, ps.warehouse_id, w.name as warehouse_name,
              ps.item_id, i.name as item_name, ps.bag_count, ps.jute_bag_count, ps.plastic_bag_count,
              ps.qty_kg, ps.vehicle_no, ps.qr_code_uid, ps.created_at, pt.name as customer_name
       FROM paddy_sales ps
       JOIN parties pt ON pt.id = ps.customer_id
       JOIN warehouses w ON w.id = ps.warehouse_id
       JOIN items i ON i.id = ps.item_id
       ORDER BY ps.id DESC`
  ).all();
  const paddyChallans = paddySales.map((ps) => {
    const bags = Number(ps.bag_count || 0);
    const qty = Number(ps.qty_kg || 0);
    return {
      source_type: "PADDY_SALE",
      source_id: Number(ps.id),
      challan_no: String(ps.sale_no),
      ref_challan_no: String(ps.challan_no || ""),
      customer_name: String(ps.customer_name || ""),
      vehicle_no: String(ps.vehicle_no || ""),
      qr_code_uid: String(ps.qr_code_uid || ""),
      created_at: String(ps.created_at || ""),
      total_bags: bags,
      total_qty_kg: Number(qty.toFixed(3)),
      items: [
        {
          warehouse_id: Number(ps.warehouse_id),
          warehouse_name: String(ps.warehouse_name || ""),
          item_id: Number(ps.item_id),
          item_name: String(ps.item_name || ""),
          bag_count: bags,
          jute_bag_count: Number(ps.jute_bag_count || 0),
          plastic_bag_count: Number(ps.plastic_bag_count || 0),
          qty_kg: qty
        }
      ]
    };
  });
  const challans = [...invoiceChallans, ...paddyChallans].sort(
    (a, b) => b.created_at.localeCompare(a.created_at)
  );
  res.json({ challans });
});
app.get("/api/v1/weighbridge-logs", authenticate, async (_req, res) => {
  const logs = await db.prepare(
    `SELECT wl.*, e.full_name as operator_name
       FROM weighbridge_logs wl
       JOIN employees e ON e.id = wl.operator_id
       ORDER BY wl.id DESC LIMIT 100`
  ).all();
  res.json({ logs });
});
app.post("/api/v1/weighbridge-logs", authenticate, requirePermission("weighbridge.operate"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const net2 = Number((body.gross_weight_kg - body.tare_weight_kg).toFixed(3));
  if (net2 <= 0) {
    res.status(400).json({ error: "Net weight (Gross - Tare) must be positive" });
    return;
  }
  const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM weighbridge_logs").get()).nextId;
  const ticketNo = `WB-2026-${String(100 + seq).padStart(4, "0")}`;
  const info = await db.prepare(
    `INSERT INTO weighbridge_logs (client_uuid, ticket_no, vehicle_no, driver_name, gross_weight_kg, tare_weight_kg, net_weight_kg, device_mode, raw_device_string, operator_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    clientUuid,
    ticketNo,
    body.vehicle_no.trim().toUpperCase(),
    body.driver_name || "",
    body.gross_weight_kg,
    body.tare_weight_kg,
    net2,
    body.device_mode || "MANUAL",
    body.raw_device_string || "MANUAL_ENTRY",
    req.user.id
  );
  const created = await db.prepare("SELECT wl.*, e.full_name as operator_name FROM weighbridge_logs wl JOIN employees e ON e.id = wl.operator_id WHERE wl.id = ?").get(info.lastInsertRowid);
  const responseObj = { status: "SYNCED", log: created };
  await recordSyncLog({
    clientUuid,
    deviceId: "WEIGHBRIDGE-TERMINAL",
    clientType: "WEB_PWA",
    endpoint: "/api/v1/weighbridge-logs",
    status: "SYNCED",
    responseObj,
    employeeId: req.user.id
  });
  res.status(201).json(responseObj);
});
app.get("/api/v1/qr/lookup", authenticate, async (req, res) => {
  const code = String(req.query.code || "").trim();
  if (!code) {
    res.status(400).json({ error: "QR UID or entity code is required" });
    return;
  }
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const tag = await db.prepare("SELECT * FROM qr_tags WHERE qr_code_uid = ? OR entity_code = ? LIMIT 1").get(code, code);
  if (tag) {
    if (physicalOnly && ["SALES_INVOICE", "PADDY_SALE", "PRODUCTION_BATCH"].includes(tag.entity_type)) {
      res.status(403).json({ error: "Commercial dispatch and milling cost QR records are restricted for Godown Keeper" });
      return;
    }
    const parsedPayload = JSON.parse(tag.payload_json);
    res.json({
      qr_code_uid: tag.qr_code_uid,
      entity_type: tag.entity_type,
      entity_id: tag.entity_id,
      entity_code: tag.entity_code,
      payload: physicalOnly ? sanitizeQrPayloadForPhysical(parsedPayload) : parsedPayload,
      created_at: tag.created_at
    });
    return;
  }
  const lot = await db.prepare(
    `SELECT l.*, i.name as item_name, i.sku, i.category, i.process_grade, i.bag_weight_kg,
              w.name as warehouse_name, w.code as warehouse_code,
              pb.batch_no as origin_batch_no, pb.dryer_no as origin_dryer_no
       FROM inventory_lots l
       JOIN items i ON i.id = l.item_id
       JOIN warehouses w ON w.id = l.warehouse_id
       LEFT JOIN production_batches pb ON pb.id = COALESCE(l.origin_batch_id, CASE WHEN l.source_type = 'PRODUCTION_OUTPUT' THEN l.source_id ELSE NULL END)
       WHERE l.qr_code_uid = ? OR l.lot_code = ?
       LIMIT 1`
  ).get(code, code);
  if (!lot) {
    res.status(404).json({ error: `No lot, batch, or dispatch record found for QR "${code}"` });
    return;
  }
  const lotPayload = {
    lot_code: lot.lot_code,
    item: lot.item_name,
    sku: lot.sku,
    category: lot.category,
    process_grade: lot.process_grade,
    warehouse: `${lot.warehouse_name} (${lot.warehouse_code})`,
    source_type: lot.source_type,
    ...lot.origin_batch_no ? { origin_batch_no: lot.origin_batch_no } : {},
    ...lot.origin_dryer_no ? { origin_dryer_no: lot.origin_dryer_no } : {},
    remaining_qty_kg: Number(lot.remaining_qty_kg || 0),
    initial_qty_kg: Number(lot.initial_qty_kg || 0),
    remaining_bags: Number(lot.remaining_bags || 0),
    pack_size_kg: Number(lot.pack_size_kg || lot.bag_weight_kg || 50),
    ...lot.moisture_pct !== null && lot.moisture_pct !== void 0 ? { moisture_pct: Number(lot.moisture_pct) } : {},
    unit_cost_per_kg: Number(lot.unit_cost_per_kg || 0),
    received_at: lot.received_at
  };
  res.json({
    qr_code_uid: String(lot.qr_code_uid),
    entity_type: "LOT",
    entity_id: Number(lot.id),
    entity_code: String(lot.lot_code),
    payload: physicalOnly ? sanitizeQrPayloadForPhysical(lotPayload) : lotPayload,
    created_at: String(lot.received_at)
  });
});
app.get("/api/v1/qr/registry", authenticate, async (req, res) => {
  const physicalOnly = isPhysicalOnlyUser(req.user);
  const rows = await db.prepare("SELECT * FROM qr_tags ORDER BY created_at DESC LIMIT 50").all();
  const filteredRows = physicalOnly ? rows.filter((r) => !["SALES_INVOICE", "PADDY_SALE", "PRODUCTION_BATCH"].includes(r.entity_type)) : rows;
  res.json({
    tags: filteredRows.map((r) => {
      const parsed = JSON.parse(r.payload_json);
      const safePayload = physicalOnly ? sanitizeQrPayloadForPhysical(parsed) : parsed;
      return {
        ...r,
        payload_json: JSON.stringify(safePayload),
        payload: safePayload
      };
    })
  });
});
app.get("/api/v1/accounting", authenticate, requirePermission("accounting.view"), async (_req, res) => {
  const [accounts, payments, entries] = await Promise.all([
    db.prepare("SELECT * FROM accounts ORDER BY account_code ASC").all(),
    db.prepare(
      `SELECT pay.*, pt.name as party_name, pt.party_code, pt.party_type, a.name as account_name
         FROM payments pay
         JOIN parties pt ON pt.id = pay.party_id
         JOIN accounts a ON a.id = pay.account_id
         ORDER BY pay.id DESC LIMIT 200`
    ).all(),
    db.prepare("SELECT * FROM journal_entries ORDER BY id DESC LIMIT 150").all()
  ]);
  const entryIds = entries.map((e) => Number(e.id));
  const linesByEntry = /* @__PURE__ */ new Map();
  if (entryIds.length > 0) {
    const placeholders = entryIds.map(() => "?").join(",");
    const allLines = await db.prepare(
      `SELECT jl.journal_entry_id, jl.account_id, jl.debit, jl.credit, a.account_code, a.name as account_name
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         WHERE jl.journal_entry_id IN (${placeholders})`
    ).all(...entryIds);
    for (const l of allLines) {
      const jeid = Number(l.journal_entry_id);
      if (!linesByEntry.has(jeid)) linesByEntry.set(jeid, []);
      linesByEntry.get(jeid).push({
        account_id: l.account_id,
        debit: l.debit,
        credit: l.credit,
        account_code: l.account_code,
        account_name: l.account_name
      });
    }
  }
  const enrichedEntries = entries.map((e) => ({
    ...e,
    lines: linesByEntry.get(Number(e.id)) || []
  }));
  res.json({
    accounts,
    payments,
    journal_entries: enrichedEntries
  });
});
app.get("/api/v1/accounting/statements", authenticate, requirePermission("accounting.view"), async (_req, res) => {
  const accounts = await db.prepare("SELECT * FROM accounts ORDER BY account_code ASC").all();
  let tbDebitTotal = 0;
  let tbCreditTotal = 0;
  const tbRows = accounts.map((a) => {
    const bal = Number(a.balance || 0);
    const isDebitNormal = a.account_type === "ASSET" || a.account_type === "EXPENSE";
    let debitBal = 0;
    let creditBal = 0;
    if (isDebitNormal) {
      if (bal >= 0) debitBal = bal;
      else creditBal = Math.abs(bal);
    } else {
      if (bal >= 0) creditBal = bal;
      else debitBal = Math.abs(bal);
    }
    tbDebitTotal += debitBal;
    tbCreditTotal += creditBal;
    return {
      id: a.id,
      account_code: a.account_code,
      name: a.name,
      account_type: a.account_type,
      debit_balance: Number(debitBal.toFixed(2)),
      credit_balance: Number(creditBal.toFixed(2))
    };
  });
  const revenues = accounts.filter((a) => a.account_type === "REVENUE");
  const totalRevenue = revenues.reduce((s, a) => s + Number(a.balance || 0), 0);
  const cogs = accounts.filter((a) => a.account_type === "EXPENSE" && a.account_code === "5001");
  const totalCogs = cogs.reduce((s, a) => s + Number(a.balance || 0), 0);
  const grossProfit = totalRevenue - totalCogs;
  const expenses = accounts.filter((a) => a.account_type === "EXPENSE" && a.account_code !== "5001");
  const totalExpenses = expenses.reduce((s, a) => s + Number(a.balance || 0), 0);
  const netProfit = grossProfit - totalExpenses;
  const assets = accounts.filter((a) => a.account_type === "ASSET");
  const totalAssets = assets.reduce((s, a) => s + Number(a.balance || 0), 0);
  const liabilities = accounts.filter((a) => a.account_type === "LIABILITY");
  const totalLiabilities = liabilities.reduce((s, a) => s + Number(a.balance || 0), 0);
  const equity = accounts.filter((a) => a.account_type === "EQUITY");
  const totalEquity = equity.reduce((s, a) => s + Number(a.balance || 0), 0);
  const totalLiabAndEq = totalLiabilities + totalEquity + netProfit;
  res.json({
    trial_balance: {
      rows: tbRows,
      total_debit: Number(tbDebitTotal.toFixed(2)),
      total_credit: Number(tbCreditTotal.toFixed(2)),
      is_balanced: Math.abs(tbDebitTotal - tbCreditTotal) < 0.05
    },
    profit_and_loss: {
      revenues,
      total_revenue: Number(totalRevenue.toFixed(2)),
      cogs,
      total_cogs: Number(totalCogs.toFixed(2)),
      gross_profit: Number(grossProfit.toFixed(2)),
      expenses,
      total_expenses: Number(totalExpenses.toFixed(2)),
      net_profit: Number(netProfit.toFixed(2))
    },
    balance_sheet: {
      assets,
      total_assets: Number(totalAssets.toFixed(2)),
      liabilities,
      total_liabilities: Number(totalLiabilities.toFixed(2)),
      equity,
      total_equity: Number(totalEquity.toFixed(2)),
      current_net_profit: Number(netProfit.toFixed(2)),
      total_liabilities_and_equity: Number(totalLiabAndEq.toFixed(2)),
      is_balanced: Math.abs(totalAssets - totalLiabAndEq) < 0.05
    }
  });
});
app.get("/api/v1/accounting/cashbook", authenticate, requirePermission("accounting.view"), async (req, res) => {
  const fromRaw = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const toRaw = typeof req.query.to === "string" ? req.query.to.trim() : "";
  const accountParam = typeof req.query.account_id === "string" ? req.query.account_id.trim() : "ALL";
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (fromRaw && !isoDateRe.test(fromRaw) || toRaw && !isoDateRe.test(toRaw)) {
    res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD." });
    return;
  }
  let cashBankAccounts = await db.prepare(
    `SELECT * FROM accounts
       WHERE account_type = 'ASSET'
         AND account_code NOT IN ('1100', '1200')
         AND (
           account_code LIKE '10%'
           OR lower(name) LIKE '%cash%'
           OR lower(name) LIKE '%bank%'
           OR lower(name) LIKE '%petty%'
           OR lower(name) LIKE '%upi%'
           OR lower(name) LIKE '%bkash%'
           OR lower(name) LIKE '%nagad%'
         )
       ORDER BY account_code ASC`
  ).all();
  if (cashBankAccounts.length === 0) {
    cashBankAccounts = await db.prepare(`SELECT * FROM accounts WHERE account_code IN ('1001', '1002') ORDER BY account_code ASC`).all();
  }
  let targetIds = cashBankAccounts.map((a) => a.id);
  let selectedAccountId = "ALL";
  if (accountParam && accountParam !== "ALL") {
    const parsedId = Number(accountParam);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      res.status(400).json({ error: "Invalid account_id parameter." });
      return;
    }
    const found = cashBankAccounts.find((a) => a.id === parsedId);
    if (!found) {
      res.status(404).json({ error: "Cash/Bank account not found." });
      return;
    }
    targetIds = [found.id];
    selectedAccountId = found.id;
  }
  let openingBalance = 0;
  let rows = [];
  if (targetIds.length > 0) {
    const placeholders = targetIds.map(() => "?").join(", ");
    if (fromRaw) {
      const openRow = await db.prepare(
        `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) as bal
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.journal_entry_id
           WHERE jl.account_id IN (${placeholders}) AND date(je.entry_date) < date(?)`
      ).get(...targetIds, fromRaw);
      openingBalance = Number(Number(openRow?.bal || 0).toFixed(2));
    }
    const whereParts = [`jl.account_id IN (${placeholders})`];
    const params = [...targetIds];
    if (fromRaw) {
      whereParts.push("date(je.entry_date) >= date(?)");
      params.push(fromRaw);
    }
    if (toRaw) {
      whereParts.push("date(je.entry_date) <= date(?)");
      params.push(toRaw);
    }
    rows = await db.prepare(
      `SELECT jl.id, jl.journal_entry_id, jl.account_id, a.account_code, a.name as account_name,
                je.voucher_no, je.entry_date, je.description, je.reference_type, je.created_at,
                jl.debit, jl.credit
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE ${whereParts.join(" AND ")}
         ORDER BY date(je.entry_date) ASC, je.id ASC, jl.id ASC`
    ).all(...params);
  }
  const contraStmt = db.prepare(
    `SELECT a.account_code, a.name as account_name
     FROM journal_lines jl
     JOIN accounts a ON a.id = jl.account_id
     WHERE jl.journal_entry_id = ? AND jl.id != ?`
  );
  const contraCache = /* @__PURE__ */ new Map();
  let running = openingBalance;
  let totalReceipts = 0;
  let totalPayments = 0;
  const entries = [];
  for (const r of rows) {
    const receipt = Number(r.debit || 0);
    const payment = Number(r.credit || 0);
    totalReceipts += receipt;
    totalPayments += payment;
    running = Number((running + receipt - payment).toFixed(2));
    const cacheKey = `${r.journal_entry_id}:${r.id}`;
    let contraHead = contraCache.get(cacheKey);
    if (contraHead === void 0) {
      const others = await contraStmt.all(r.journal_entry_id, r.id);
      contraHead = others.map((o) => `${o.account_code} ${o.account_name}`).join(", ");
      contraCache.set(cacheKey, contraHead);
    }
    entries.push({
      id: r.id,
      journal_entry_id: r.journal_entry_id,
      account_id: r.account_id,
      account_code: r.account_code,
      account_name: r.account_name,
      voucher_no: r.voucher_no,
      entry_date: r.entry_date,
      description: r.description,
      contra_head: contraHead,
      reference_type: r.reference_type || "",
      created_at: r.created_at || r.entry_date,
      receipt: Number(receipt.toFixed(2)),
      payment: Number(payment.toFixed(2)),
      running_balance: running
    });
  }
  let cashClosing = 0;
  let bankClosing = 0;
  const balStmt = toRaw ? db.prepare(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) as bal
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         WHERE jl.account_id = ? AND date(je.entry_date) <= date(?)`
  ) : null;
  for (const acc of cashBankAccounts) {
    const bal = toRaw ? Number(((await balStmt.get(acc.id, toRaw))?.bal || 0).toFixed(2)) : Number(acc.balance || 0);
    const isCashAcc = acc.account_code === "1001" || /cash|petty/i.test(acc.name);
    if (isCashAcc) cashClosing += bal;
    else bankClosing += bal;
  }
  res.json({
    from: fromRaw || null,
    to: toRaw || null,
    account_id: selectedAccountId,
    accounts: cashBankAccounts,
    opening_balance: openingBalance,
    total_receipts: Number(totalReceipts.toFixed(2)),
    total_payments: Number(totalPayments.toFixed(2)),
    net_change: Number((totalReceipts - totalPayments).toFixed(2)),
    closing_balance: running,
    cash_closing: Number(cashClosing.toFixed(2)),
    bank_closing: Number(bankClosing.toFixed(2)),
    entries
  });
});
app.get("/api/v1/accounts/:id/ledger", authenticate, requirePermission("accounting.view"), async (req, res) => {
  const accountId = Number(req.params.id);
  const fromRaw = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const toRaw = typeof req.query.to === "string" ? req.query.to.trim() : "";
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (fromRaw && !isoDateRe.test(fromRaw) || toRaw && !isoDateRe.test(toRaw)) {
    res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD." });
    return;
  }
  const account = await db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId);
  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  const isDebitNormal = account.account_type === "ASSET" || account.account_type === "EXPENSE";
  let openingBalance = 0;
  if (fromRaw) {
    const openRow = await db.prepare(
      `SELECT COALESCE(SUM(jl.debit), 0) as dr, COALESCE(SUM(jl.credit), 0) as cr
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         WHERE jl.account_id = ? AND date(je.entry_date) < date(?)`
    ).get(accountId, fromRaw);
    const dr = Number(openRow?.dr || 0);
    const cr = Number(openRow?.cr || 0);
    openingBalance = Number((isDebitNormal ? dr - cr : cr - dr).toFixed(2));
  }
  const whereParts = ["jl.account_id = ?"];
  const params = [accountId];
  if (fromRaw) {
    whereParts.push("date(je.entry_date) >= date(?)");
    params.push(fromRaw);
  }
  if (toRaw) {
    whereParts.push("date(je.entry_date) <= date(?)");
    params.push(toRaw);
  }
  const rows = await db.prepare(
    `SELECT jl.id, jl.journal_entry_id, je.voucher_no, je.entry_date, je.description, je.reference_type, jl.debit, jl.credit
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       WHERE ${whereParts.join(" AND ")}
       ORDER BY date(je.entry_date) ASC, je.id ASC, jl.id ASC`
  ).all(...params);
  const contraStmt = db.prepare(
    `SELECT a.account_code, a.name as account_name
     FROM journal_lines jl
     JOIN accounts a ON a.id = jl.account_id
     WHERE jl.journal_entry_id = ? AND jl.id != ?`
  );
  let running = openingBalance;
  let totalDebit = 0;
  let totalCredit = 0;
  const ledger = [];
  for (const r of rows) {
    const dr = Number(r.debit || 0);
    const cr = Number(r.credit || 0);
    totalDebit += dr;
    totalCredit += cr;
    running = Number((running + (isDebitNormal ? dr - cr : cr - dr)).toFixed(2));
    const others = await contraStmt.all(r.journal_entry_id, r.id);
    ledger.push({
      ...r,
      contra_head: others.map((o) => `${o.account_code} ${o.account_name}`).join(", "),
      running_balance: running
    });
  }
  res.json({
    account,
    from: fromRaw || null,
    to: toRaw || null,
    opening_balance: openingBalance,
    total_debit: Number(totalDebit.toFixed(2)),
    total_credit: Number(totalCredit.toFixed(2)),
    closing_balance: running,
    entries: ledger
  });
});
app.post("/api/v1/accounts", authenticate, requirePermission("accounting.post"), async (req, res) => {
  const body = req.body;
  const code = String(body.account_code || "").trim().toUpperCase();
  const name = String(body.name || "").trim();
  const validTypes = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"];
  if (!code || !name || !validTypes.includes(body.account_type)) {
    res.status(400).json({ error: "Account code, name, and valid account type are required" });
    return;
  }
  try {
    const created = await db.transaction(async () => {
      const existing = await db.prepare("SELECT id FROM accounts WHERE account_code = ?").get(code);
      if (existing) throw new Error(`Account code ${code} already exists`);
      const info = await db.prepare("INSERT INTO accounts (account_code, name, account_type, balance, is_system) VALUES (?, ?, ?, 0, 0)").run(code, name, body.account_type);
      const accountId = Number(info.lastInsertRowid);
      const opening = Number(body.opening_balance || 0);
      if (opening > 0 && code !== "3001") {
        const isDebitNormal = body.account_type === "ASSET" || body.account_type === "EXPENSE";
        await postJournalEntry({
          description: `Opening Balance \u2014 ${code} ${name}`,
          referenceType: "OPENING_BALANCE",
          referenceId: accountId,
          employeeId: req.user.id,
          lines: isDebitNormal ? [
            { accountCode: code, debit: opening, credit: 0 },
            { accountCode: "3001", debit: 0, credit: opening }
          ] : [
            { accountCode: "3001", debit: opening, credit: 0 },
            { accountCode: code, debit: 0, credit: opening }
          ]
        });
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "GL_ACCOUNT_CREATED",
        entityType: "ACCOUNT",
        entityId: code,
        afterObj: { code, name, account_type: body.account_type, opening_balance: opening }
      });
      return await db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId);
    })();
    res.status(201).json({ account: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/accounts/:id", authenticate, requirePermission("accounting.post"), async (req, res) => {
  const id = Number(req.params.id);
  const body = req.body;
  const name = String(body.name || "").trim();
  if (!name) {
    res.status(400).json({ error: "Account name is required" });
    return;
  }
  const acc = await db.prepare("SELECT * FROM accounts WHERE id = ?").get(id);
  if (!acc) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  await db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(name, id);
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "GL_ACCOUNT_UPDATED",
    entityType: "ACCOUNT",
    entityId: acc.account_code,
    beforeObj: { name: acc.name },
    afterObj: { name }
  });
  res.json({ account: await db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) });
});
app.post("/api/v1/payments", authenticate, requirePermission("accounting.post"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  if (!body.party_id || !body.account_id || Number(body.amount) <= 0) {
    res.status(400).json({ error: "Party, account, and positive payment amount are required" });
    return;
  }
  const voucherType = body.voucher_type || (body.direction === "RECEIPT" ? "DUE_RECEIPT" : "DUE_PAYMENT");
  const direction = voucherType === "DUE_RECEIPT" || voucherType === "ADVANCE_RECEIPT" ? "RECEIPT" : voucherType === "DUE_PAYMENT" || voucherType === "ADVANCE_PAYMENT" ? "PAYMENT" : body.direction === "RECEIPT" ? "RECEIPT" : "PAYMENT";
  try {
    const result = await db.transaction(async () => {
      const party = await db.prepare("SELECT id, name, party_type FROM parties WHERE id = ?").get(body.party_id);
      if (!party) throw new Error("Selected customer/supplier does not exist");
      const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM payments").get()).nextId;
      const prefix = voucherType === "ADVANCE_RECEIPT" || voucherType === "ADVANCE_PAYMENT" ? direction === "RECEIPT" ? "AVR" : "AVP" : direction === "RECEIPT" ? "RCP" : "PAY";
      const paymentNo = `${prefix}-2026-${String(seq).padStart(4, "0")}`;
      const acc = await db.prepare("SELECT account_code, name FROM accounts WHERE id = ?").get(body.account_id);
      if (!acc) throw new Error("Invalid cash/bank account");
      const amount = Number(Number(body.amount).toFixed(2));
      const settledRefs = [];
      if (voucherType === "DUE_PAYMENT") {
        let rem = amount;
        const targetRef = body.settled_ref_no?.trim();
        const purchases = await db.prepare(
          `SELECT id, purchase_no, total_payable, paid_amount
             FROM paddy_purchases
             WHERE supplier_id = ? AND payment_status != 'PAID'
             ORDER BY CASE WHEN purchase_no = ? THEN 0 ELSE 1 END, created_at ASC, id ASC`
        ).all(body.party_id, targetRef || "");
        for (const p of purchases) {
          if (rem <= 0.01) break;
          if (targetRef && p.purchase_no !== targetRef) continue;
          const openAmt = Number((p.total_payable - p.paid_amount).toFixed(2));
          if (openAmt <= 0) continue;
          const alloc = Math.min(rem, openAmt);
          const nextPaid = Number((p.paid_amount + alloc).toFixed(2));
          const nextStatus = nextPaid >= p.total_payable - 0.01 ? "PAID" : "PARTIAL";
          await db.prepare("UPDATE paddy_purchases SET paid_amount = ?, payment_status = ? WHERE id = ?").run(nextPaid, nextStatus, p.id);
          settledRefs.push(p.purchase_no);
          rem = Number((rem - alloc).toFixed(2));
        }
      } else if (voucherType === "DUE_RECEIPT") {
        let rem = amount;
        const targetRef = body.settled_ref_no?.trim();
        const openSales = [
          ...await db.prepare(
            `SELECT 'INV' as kind, id, invoice_no as ref_no, (total_amount - COALESCE(returned_amount, 0)) as net_total, paid_amount, created_at
               FROM sales_invoices WHERE customer_id = ? AND payment_status != 'PAID'`
          ).all(body.party_id),
          ...await db.prepare(
            `SELECT 'PDS' as kind, id, sale_no as ref_no, (total_amount - COALESCE(returned_amount, 0)) as net_total, paid_amount, created_at
               FROM paddy_sales WHERE customer_id = ? AND payment_status != 'PAID'`
          ).all(body.party_id)
        ].sort((a, b) => {
          if (targetRef && a.ref_no === targetRef) return -1;
          if (targetRef && b.ref_no === targetRef) return 1;
          return a.created_at.localeCompare(b.created_at);
        });
        for (const s of openSales) {
          if (rem <= 0.01) break;
          if (targetRef && s.ref_no !== targetRef) continue;
          const openAmt = Number((s.net_total - s.paid_amount).toFixed(2));
          if (openAmt <= 0) continue;
          const alloc = Math.min(rem, openAmt);
          const nextPaid = Number((s.paid_amount + alloc).toFixed(2));
          const nextStatus = nextPaid >= s.net_total - 0.01 ? "PAID" : "PARTIAL";
          if (s.kind === "INV") {
            await db.prepare("UPDATE sales_invoices SET paid_amount = ?, payment_status = ? WHERE id = ?").run(nextPaid, nextStatus, s.id);
          } else {
            await db.prepare("UPDATE paddy_sales SET paid_amount = ?, payment_status = ? WHERE id = ?").run(nextPaid, nextStatus, s.id);
          }
          settledRefs.push(s.ref_no);
          rem = Number((rem - alloc).toFixed(2));
        }
      }
      const finalSettledRef = body.settled_ref_no?.trim() || settledRefs.join(", ");
      const info = await db.prepare(
        `INSERT INTO payments (client_uuid, payment_no, direction, voucher_type, party_id, account_id, amount, payment_mode, reference_no, settled_ref_no, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientUuid,
        paymentNo,
        direction,
        voucherType,
        body.party_id,
        body.account_id,
        amount,
        body.payment_mode,
        body.reference_no || "",
        finalSettledRef,
        body.notes || "",
        req.user.id
      );
      const payId = Number(info.lastInsertRowid);
      const labelMap = {
        DUE_RECEIPT: "Customer Due Receipt",
        ADVANCE_RECEIPT: "Customer Advance Receipt",
        DUE_PAYMENT: "Supplier Due Payment",
        ADVANCE_PAYMENT: "Supplier Advance Payment",
        DUE_SETTLEMENT: direction === "RECEIPT" ? "Customer Receipt" : "Supplier Payment"
      };
      const label = labelMap[voucherType] || direction;
      if (direction === "RECEIPT") {
        await db.prepare("UPDATE parties SET current_balance = current_balance - ? WHERE id = ?").run(amount, body.party_id);
        await postJournalEntry({
          description: `${label} ${paymentNo} - ${party.name} (${body.payment_mode})`,
          referenceType: "PAYMENT",
          referenceId: payId,
          employeeId: req.user.id,
          lines: [
            { accountCode: acc.account_code, debit: amount, credit: 0 },
            { accountCode: "1100", debit: 0, credit: amount, partyId: body.party_id }
          ]
        });
      } else {
        await db.prepare("UPDATE parties SET current_balance = current_balance + ? WHERE id = ?").run(amount, body.party_id);
        await postJournalEntry({
          description: `${label} ${paymentNo} - ${party.name} (${body.payment_mode})`,
          referenceType: "PAYMENT",
          referenceId: payId,
          employeeId: req.user.id,
          lines: [
            { accountCode: "2001", debit: amount, credit: 0, partyId: body.party_id },
            { accountCode: acc.account_code, debit: 0, credit: amount }
          ]
        });
      }
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: `FINANCE_${voucherType}`,
        entityType: "PAYMENT",
        entityId: paymentNo,
        afterObj: { amount, party_id: body.party_id, voucher_type: voucherType, mode: body.payment_mode, settled_ref_no: finalSettledRef }
      });
      const created = await db.prepare(
        `SELECT pay.*, pt.name as party_name, pt.party_code, pt.party_type, a.name as account_name
           FROM payments pay
           JOIN parties pt ON pt.id = pay.party_id
           JOIN accounts a ON a.id = pay.account_id
           WHERE pay.id = ?`
      ).get(payId);
      const responseObj = { status: "SYNCED", payment: created };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: "/api/v1/payments",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/expenses", authenticate, requirePermission("accounting.post"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const amount = Number(Number(body.amount || 0).toFixed(2));
  if (!body.expense_account_id || !body.paid_from_account_id || amount <= 0) {
    res.status(400).json({ error: "Expense account, Cash/Bank account, and positive amount are required" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const expAcc = await db.prepare("SELECT id, account_code, name, account_type FROM accounts WHERE id = ?").get(body.expense_account_id);
      const payAcc = await db.prepare("SELECT id, account_code, name, account_type FROM accounts WHERE id = ?").get(body.paid_from_account_id);
      if (!expAcc || !payAcc) throw new Error("Invalid expense or payment account");
      if (expAcc.id === payAcc.id) throw new Error("Expense account and payment account must be different");
      const desc = `Expense: ${expAcc.name}${body.payee_name ? ` (${body.payee_name})` : ""}${body.payment_mode ? ` \xB7 ${body.payment_mode}` : ""}${body.reference_no ? ` \xB7 Ref: ${body.reference_no}` : ""}${body.notes ? ` \u2014 ${body.notes}` : ""}`;
      const jeId = await postJournalEntry({
        clientUuid,
        description: desc,
        referenceType: "EXPENSE",
        referenceId: expAcc.id,
        employeeId: req.user.id,
        entryDate: body.entry_date,
        voucherPrefix: "EXP",
        lines: [
          { accountCode: expAcc.account_code, debit: amount, credit: 0 },
          { accountCode: payAcc.account_code, debit: 0, credit: amount }
        ]
      });
      const entry = await db.prepare("SELECT * FROM journal_entries WHERE id = ?").get(jeId);
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "EXPENSE_POSTED",
        entityType: "EXPENSE",
        entityId: entry.voucher_no,
        afterObj: { amount, expense_account: expAcc.account_code, paid_from: payAcc.account_code, payee: body.payee_name }
      });
      const responseObj = { status: "SYNCED", journal_entry: entry, amount };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: "/api/v1/expenses",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/contra-transfers", authenticate, requirePermission("accounting.post"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  const amount = Number(Number(body.amount || 0).toFixed(2));
  if (!body.from_account_id || !body.to_account_id || amount <= 0) {
    res.status(400).json({ error: "Source account, destination account, and positive amount are required" });
    return;
  }
  if (body.from_account_id === body.to_account_id) {
    res.status(400).json({ error: "Source and destination accounts cannot be the same" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const fromAcc = await db.prepare("SELECT id, account_code, name, account_type FROM accounts WHERE id = ?").get(body.from_account_id);
      const toAcc = await db.prepare("SELECT id, account_code, name, account_type FROM accounts WHERE id = ?").get(body.to_account_id);
      if (!fromAcc || !toAcc) throw new Error("Invalid source or destination account");
      const desc = `Contra Transfer: ${fromAcc.name} \u2192 ${toAcc.name}${body.reference_no ? ` \xB7 Ref: ${body.reference_no}` : ""}${body.notes ? ` \u2014 ${body.notes}` : ""}`;
      const jeId = await postJournalEntry({
        clientUuid,
        description: desc,
        referenceType: "CONTRA",
        referenceId: toAcc.id,
        employeeId: req.user.id,
        entryDate: body.entry_date,
        voucherPrefix: "CTR",
        lines: [
          { accountCode: toAcc.account_code, debit: amount, credit: 0 },
          { accountCode: fromAcc.account_code, debit: 0, credit: amount }
        ]
      });
      const entry = await db.prepare("SELECT * FROM journal_entries WHERE id = ?").get(jeId);
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CONTRA_TRANSFER_POSTED",
        entityType: "CONTRA",
        entityId: entry.voucher_no,
        afterObj: { amount, from: fromAcc.account_code, to: toAcc.account_code }
      });
      const responseObj = { status: "SYNCED", journal_entry: entry, amount };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: "/api/v1/contra-transfers",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post("/api/v1/journal-entries", authenticate, requirePermission("accounting.post"), async (req, res) => {
  const body = req.body;
  const clientUuid = body.client_uuid || crypto4.randomUUID();
  const idem = await checkIdempotency(clientUuid);
  if (idem.duplicate) {
    res.status(200).json(idem.cachedResponse);
    return;
  }
  if (!body.description?.trim() || !Array.isArray(body.lines) || body.lines.length < 2) {
    res.status(400).json({ error: "Description and at least 2 journal lines are required" });
    return;
  }
  try {
    const result = await db.transaction(async () => {
      const resolvedLines = [];
      for (const l of body.lines) {
        const dr = Number(Number(l.debit || 0).toFixed(2));
        const cr = Number(Number(l.credit || 0).toFixed(2));
        if (dr < 0 || cr < 0 || dr > 0 && cr > 0) {
          throw new Error("Each journal line must have either non-negative debit OR credit");
        }
        if (dr === 0 && cr === 0) continue;
        const acc = await db.prepare("SELECT account_code FROM accounts WHERE id = ?").get(l.account_id);
        if (!acc) throw new Error(`Account ID ${l.account_id} not found`);
        resolvedLines.push({ accountCode: acc.account_code, debit: dr, credit: cr });
      }
      if (resolvedLines.length < 2) throw new Error("At least 2 non-zero lines are required");
      const jeId = await postJournalEntry({
        clientUuid,
        description: body.description.trim(),
        referenceType: "MANUAL_JV",
        referenceId: 0,
        employeeId: req.user.id,
        entryDate: body.entry_date,
        voucherPrefix: "JV",
        lines: resolvedLines
      });
      const entry = await db.prepare("SELECT * FROM journal_entries WHERE id = ?").get(jeId);
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "MANUAL_JOURNAL_POSTED",
        entityType: "JOURNAL_ENTRY",
        entityId: entry.voucher_no,
        afterObj: { description: body.description, lines: resolvedLines }
      });
      const responseObj = { status: "SYNCED", journal_entry: entry };
      await recordSyncLog({
        clientUuid,
        deviceId: "WEB-BROWSER",
        clientType: "WEB_PWA",
        endpoint: "/api/v1/journal-entries",
        status: "SYNCED",
        responseObj,
        employeeId: req.user.id
      });
      return responseObj;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/employees", authenticate, requirePermission("employees.manage"), async (_req, res) => {
  if (isMongooseConnected()) {
    const mongoData = await listEmployeesAndRbacMongo();
    if (mongoData) {
      res.json(mongoData);
      return;
    }
  }
  const employees = await db.prepare(
    `SELECT e.id, e.employee_code, e.full_name, e.email, e.phone, e.role_id, e.is_active, e.last_login_at,
              r.code as role_code, r.name as role_name
       FROM employees e
       JOIN roles r ON r.id = e.role_id
       ORDER BY e.id ASC`
  ).all();
  const roles = await db.prepare("SELECT * FROM roles ORDER BY id ASC").all();
  const permissions = await db.prepare("SELECT * FROM permissions ORDER BY module ASC, id ASC").all();
  const rolePerms = await db.prepare("SELECT * FROM role_permissions").all();
  res.json({ employees, roles, permissions, role_permissions: rolePerms });
});
app.post("/api/v1/employees", authenticate, requirePermission("employees.manage"), async (req, res) => {
  const { full_name, email, phone, password, role_id } = req.body;
  const parsedRoleId = Number(role_id);
  if (typeof full_name !== "string" || typeof email !== "string" || typeof password !== "string" || !full_name.trim() || !email.trim() || !password.trim() || !Number.isFinite(parsedRoleId) || parsedRoleId <= 0) {
    res.status(400).json({ error: "Name, email, password, and role are required" });
    return;
  }
  if (password.trim().length < 6) {
    res.status(400).json({ error: "Password must be at least 6 characters" });
    return;
  }
  const cleanPhone = typeof phone === "string" ? phone.trim() : "";
  const hash = bcrypt3.hashSync(password.trim(), 10);
  try {
    if (isMongooseConnected()) {
      const { employee, rawDoc } = await createEmployeeMongo({
        full_name: full_name.trim(),
        email: email.trim().toLowerCase(),
        phone: cleanPhone,
        password_hash: hash,
        role_id: parsedRoleId
      });
      await db.prepare(
        "INSERT OR REPLACE INTO employees (id, employee_code, full_name, email, phone, password_hash, role_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        rawDoc.id,
        rawDoc.employee_code,
        rawDoc.full_name,
        rawDoc.email,
        rawDoc.phone,
        rawDoc.password_hash,
        rawDoc.role_id,
        rawDoc.is_active,
        rawDoc.created_at
      );
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "CREATE_EMPLOYEE",
        entityType: "EMPLOYEE",
        entityId: rawDoc.employee_code,
        afterObj: { full_name: rawDoc.full_name, email: rawDoc.email, role_id: rawDoc.role_id }
      });
      invalidateAuthUserCache(rawDoc.id);
      res.status(201).json({ employee });
      return;
    }
    const seq = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM employees").get()).nextId;
    const empCode = `EMP-${String(seq).padStart(3, "0")}`;
    const info = await db.prepare("INSERT INTO employees (employee_code, full_name, email, phone, password_hash, role_id) VALUES (?, ?, ?, ?, ?, ?)").run(empCode, full_name.trim(), email.trim().toLowerCase(), cleanPhone, hash, parsedRoleId);
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "CREATE_EMPLOYEE",
      entityType: "EMPLOYEE",
      entityId: empCode,
      afterObj: { full_name: full_name.trim(), email: email.trim().toLowerCase(), role_id: parsedRoleId }
    });
    const created = await db.prepare(
      `SELECT e.id, e.employee_code, e.full_name, e.email, e.phone, e.role_id, e.is_active, r.code as role_code, r.name as role_name
         FROM employees e JOIN roles r ON r.id = e.role_id WHERE e.id = ?`
    ).get(info.lastInsertRowid);
    invalidateAuthUserCache(Number(info.lastInsertRowid));
    res.status(201).json({ employee: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.put("/api/v1/employees/:id", authenticate, requirePermission("employees.manage"), async (req, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isFinite(targetId) || targetId <= 0) {
    res.status(400).json({ error: "Invalid employee ID" });
    return;
  }
  const { full_name, email, phone, role_id, is_active, password } = req.body;
  if (password !== void 0 && typeof password !== "string") {
    res.status(400).json({ error: "Invalid password format" });
    return;
  }
  if (typeof password === "string" && password.trim().length > 0 && password.trim().length < 6) {
    res.status(400).json({ error: "New password must be at least 6 characters" });
    return;
  }
  if (isMongooseConnected()) {
    try {
      const nextPassHash = typeof password === "string" && password.trim().length >= 6 ? bcrypt3.hashSync(password.trim(), 10) : void 0;
      const result = await updateEmployeeMongo(targetId, {
        full_name: typeof full_name === "string" ? full_name : void 0,
        email: typeof email === "string" ? email : void 0,
        phone: typeof phone === "string" ? phone : void 0,
        role_id: role_id !== void 0 ? Number(role_id) : void 0,
        is_active: is_active !== void 0 ? Boolean(is_active) : void 0,
        password_hash: nextPassHash
      });
      const d = result.rawDoc;
      await db.prepare(
        "INSERT OR REPLACE INTO employees (id, employee_code, full_name, email, phone, password_hash, role_id, is_active, last_login_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        d.id,
        d.employee_code,
        d.full_name,
        d.email,
        d.phone,
        d.password_hash,
        d.role_id,
        d.is_active,
        d.last_login_at,
        d.created_at
      );
      await writeAuditLog({
        employeeId: req.user.id,
        employeeName: req.user.full_name,
        action: "UPDATE_EMPLOYEE",
        entityType: "EMPLOYEE",
        entityId: d.employee_code,
        beforeObj: result.before,
        afterObj: {
          full_name: d.full_name,
          email: d.email,
          role_id: d.role_id,
          is_active: d.is_active,
          password_changed: Boolean(nextPassHash)
        }
      });
      invalidateAuthUserCache(targetId);
      res.json({ employee: result.employee });
      return;
    } catch (err) {
      const msg = err.message;
      if (msg.startsWith("NOT_FOUND:")) {
        res.status(404).json({ error: msg.replace("NOT_FOUND:", "") });
        return;
      }
      res.status(400).json({ error: msg });
      return;
    }
  }
  const existing = await db.prepare(
    `SELECT e.id, e.employee_code, e.full_name, e.email, e.phone, e.role_id, e.is_active, r.code as role_code
       FROM employees e JOIN roles r ON r.id = e.role_id WHERE e.id = ?`
  ).get(targetId);
  if (!existing) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  const nextName = (typeof full_name === "string" ? full_name : existing.full_name).trim();
  const nextEmail = (typeof email === "string" ? email : existing.email).trim().toLowerCase();
  const nextPhone = typeof phone === "string" ? phone.trim() : existing.phone || "";
  const nextRoleId = role_id !== void 0 ? Number(role_id) : existing.role_id;
  const nextActive = is_active !== void 0 ? is_active ? 1 : 0 : existing.is_active;
  if (!nextName || !nextEmail) {
    res.status(400).json({ error: "Full name and email are required" });
    return;
  }
  const targetRole = await db.prepare("SELECT id, code FROM roles WHERE id = ?").get(nextRoleId);
  if (!targetRole) {
    res.status(400).json({ error: "Invalid role selected" });
    return;
  }
  if (existing.role_code === "OWNER" && existing.is_active === 1 && (targetRole.code !== "OWNER" || nextActive !== 1)) {
    const otherActiveOwners = (await db.prepare(
      `SELECT COUNT(*) as c FROM employees e
           JOIN roles r ON r.id = e.role_id
           WHERE r.code = 'OWNER' AND e.is_active = 1 AND e.id != ?`
    ).get(targetId)).c;
    if (otherActiveOwners < 1) {
      res.status(400).json({ error: "Cannot deactivate or demote the last active Mill Owner account" });
      return;
    }
  }
  try {
    if (typeof password === "string" && password.trim().length >= 6) {
      const hash = bcrypt3.hashSync(password.trim(), 10);
      await db.prepare(
        "UPDATE employees SET full_name = ?, email = ?, phone = ?, role_id = ?, is_active = ?, password_hash = ? WHERE id = ?"
      ).run(nextName, nextEmail, nextPhone, nextRoleId, nextActive, hash, targetId);
    } else {
      await db.prepare(
        "UPDATE employees SET full_name = ?, email = ?, phone = ?, role_id = ?, is_active = ? WHERE id = ?"
      ).run(nextName, nextEmail, nextPhone, nextRoleId, nextActive, targetId);
    }
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: "UPDATE_EMPLOYEE",
      entityType: "EMPLOYEE",
      entityId: existing.employee_code,
      beforeObj: {
        full_name: existing.full_name,
        email: existing.email,
        role_id: existing.role_id,
        is_active: existing.is_active
      },
      afterObj: {
        full_name: nextName,
        email: nextEmail,
        role_id: nextRoleId,
        is_active: nextActive,
        password_changed: Boolean(typeof password === "string" && password.trim().length >= 6)
      }
    });
    invalidateAuthUserCache(targetId);
    const updated = await db.prepare(
      `SELECT e.id, e.employee_code, e.full_name, e.email, e.phone, e.role_id, e.is_active, e.last_login_at,
                r.code as role_code, r.name as role_name
         FROM employees e JOIN roles r ON r.id = e.role_id WHERE e.id = ?`
    ).get(targetId);
    res.json({ employee: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.get("/api/v1/audit-logs", authenticate, requirePermission("audit.view"), async (_req, res) => {
  const logs = await db.prepare("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150").all();
  const syncLogs = await db.prepare(
    `SELECT s.*, COALESCE(e.full_name, 'System') as employee_name
       FROM sync_logs s
       LEFT JOIN employees e ON e.id = s.employee_id
       ORDER BY s.id DESC LIMIT 100`
  ).all();
  res.json({ audit_logs: logs, sync_logs: syncLogs });
});
app.delete("/api/v1/audit-logs/:id", authenticate, requireOwner, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid audit log ID" });
    return;
  }
  const existing = await db.prepare("SELECT id FROM audit_logs WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Audit log not found" });
    return;
  }
  await db.prepare("DELETE FROM audit_logs WHERE id = ?").run(id);
  res.json({ deleted: true, id });
});
app.delete("/api/v1/sync-logs/:id", authenticate, requireOwner, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid sync log ID" });
    return;
  }
  const existing = await db.prepare("SELECT id FROM sync_logs WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "Sync log not found" });
    return;
  }
  await db.prepare("DELETE FROM sync_logs WHERE id = ?").run(id);
  res.json({ deleted: true, id });
});
app.post("/api/v1/audit-logs/bulk-delete", authenticate, requireOwner, async (req, res) => {
  const body = req.body || {};
  const target = body.target === "audit" || body.target === "sync" ? body.target : null;
  const mode = body.mode === "selected" || body.mode === "all" ? body.mode : null;
  if (!target || !mode) {
    res.status(400).json({ error: "Invalid target or delete mode" });
    return;
  }
  if (mode === "all") {
    if (target === "audit") {
      const result3 = await db.prepare("DELETE FROM audit_logs").run();
      res.json({ deleted: true, target, mode, count: result3.changes });
      return;
    }
    const result2 = await db.prepare("DELETE FROM sync_logs").run();
    res.json({ deleted: true, target, mode, count: result2.changes });
    return;
  }
  const rawIds = Array.isArray(body.ids) ? body.ids : [];
  const cleanIds = Array.from(
    new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
  ).slice(0, 200);
  if (cleanIds.length === 0) {
    res.status(400).json({ error: "Select at least one log entry to delete" });
    return;
  }
  const placeholders = cleanIds.map(() => "?").join(",");
  if (target === "audit") {
    const result2 = await db.prepare(`DELETE FROM audit_logs WHERE id IN (${placeholders})`).run(...cleanIds);
    res.json({ deleted: true, target, mode, count: result2.changes, ids: cleanIds });
    return;
  }
  const result = await db.prepare(`DELETE FROM sync_logs WHERE id IN (${placeholders})`).run(...cleanIds);
  res.json({ deleted: true, target, mode, count: result.changes, ids: cleanIds });
});
app.get("/api/v1/backups", authenticate, requirePermission("backup.manage"), async (_req, res) => {
  const history = await db.prepare(
    `SELECT b.*, e.full_name as created_by_name
       FROM backup_history b
       JOIN employees e ON e.id = b.created_by
       ORDER BY b.id DESC LIMIT 30`
  ).all();
  res.json({ backups: history });
});
var BACKUP_TABLES = [
  "company_settings",
  "roles",
  "permissions",
  "role_permissions",
  "employees",
  "warehouses",
  "product_units",
  "product_categories",
  "parties",
  "items",
  "accounts",
  "paddy_purchases",
  "paddy_purchase_returns",
  "paddy_purchase_documents",
  "supplier_bag_ledger",
  "stock_transfers",
  "paddy_sales",
  "paddy_sale_returns",
  "paddy_drying_batches",
  "chatal_batches",
  "chatal_batch_inputs",
  "chatal_batch_expenses",
  "chatal_expense_payments",
  "chatal_batch_dispatches",
  "production_batches",
  "inventory_lots",
  "production_outputs",
  "production_cost_sheets",
  "production_batch_inputs",
  "production_batch_expenses",
  "production_expense_payments",
  "sales_invoices",
  "sales_invoice_items",
  "sales_invoice_lot_allocations",
  "sales_returns",
  "weighbridge_logs",
  "qr_tags",
  "stock_ledger",
  "journal_entries",
  "journal_lines",
  "payments",
  "sync_logs",
  "audit_logs",
  "backup_history"
];
var BACKUP_TABLE_SET = new Set(BACKUP_TABLES);
async function getValidTableColumns(tableName) {
  if (!BACKUP_TABLE_SET.has(tableName)) {
    throw new Error(`Invalid backup table: ${tableName}`);
  }
  if (isPostgres) {
    const rows2 = await db.prepare(
      `SELECT column_name as name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = ?
         ORDER BY ordinal_position`
    ).all(tableName);
    return rows2.map((r) => r.name);
  }
  if (isMysql) {
    const rows2 = await db.prepare(
      `SELECT COLUMN_NAME as name FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`
    ).all(tableName);
    return rows2.map((r) => r.name);
  }
  const rows = await db.prepare(`PRAGMA table_info(\`${tableName}\`)`).all();
  return rows.map((r) => r.name);
}
app.post("/api/v1/backups/export", authenticate, requirePermission("backup.manage"), async (req, res) => {
  const snapshot = {};
  for (const t of BACKUP_TABLES) {
    snapshot[t] = await db.prepare(`SELECT * FROM \`${t}\``).all();
  }
  const snapshotBytes = isMysql || isPostgres ? Buffer.byteLength(JSON.stringify(snapshot), "utf8") : fs2.existsSync(DB_PATH) ? fs2.statSync(DB_PATH).size : 0;
  const payloadStr = JSON.stringify(
    { exported_at: (/* @__PURE__ */ new Date()).toISOString(), db_engine: dbEngine, db_file_bytes: snapshotBytes, tables: snapshot },
    null,
    2
  );
  const backupName = `sonagrain-backup-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}.json`;
  await db.prepare("INSERT INTO backup_history (backup_name, file_size_bytes, created_by) VALUES (?, ?, ?)").run(
    backupName,
    Buffer.byteLength(payloadStr, "utf8"),
    req.user.id
  );
  await writeAuditLog({
    employeeId: req.user.id,
    employeeName: req.user.full_name,
    action: "DATABASE_BACKUP_EXPORTED",
    entityType: "BACKUP",
    entityId: backupName,
    afterObj: { bytes: Buffer.byteLength(payloadStr, "utf8") }
  });
  res.json({ backup_name: backupName, snapshot: JSON.parse(payloadStr) });
});
app.post("/api/v1/backups/restore", authenticate, requirePermission("backup.manage"), async (req, res) => {
  const body = req.body;
  const incomingTables = body?.tables && typeof body.tables === "object" ? body.tables : body?.snapshot?.tables && typeof body.snapshot.tables === "object" ? body.snapshot.tables : null;
  if (!incomingTables) {
    res.status(400).json({ error: 'Invalid backup JSON: missing "tables" object' });
    return;
  }
  const hasValidTableArray = BACKUP_TABLES.some((t) => Array.isArray(incomingTables[t]));
  if (!hasValidTableArray) {
    res.status(400).json({ error: "Backup JSON contains no recognized ERP tables" });
    return;
  }
  const restoreSummary = await db.transaction(async () => {
    const existingEmps = await db.prepare("SELECT id, email, password_hash FROM employees").all();
    const hashById = new Map(existingEmps.map((e) => [e.id, e.password_hash]));
    const hashByEmail = new Map(existingEmps.map((e) => [e.email.toLowerCase(), e.password_hash]));
    const fallbackHash = bcrypt3.hashSync("123456", 10);
    const authTables = /* @__PURE__ */ new Set(["roles", "permissions", "role_permissions", "employees"]);
    const incomingEmployees = Array.isArray(incomingTables.employees) ? incomingTables.employees : [];
    const restoreAuthTables = incomingEmployees.length > 0;
    const reverseTables = [...BACKUP_TABLES].reverse();
    for (const tbl of reverseTables) {
      if (authTables.has(tbl) && !restoreAuthTables) continue;
      if (tbl === "company_settings" && !Array.isArray(incomingTables.company_settings)) continue;
      await db.prepare(`DELETE FROM \`${tbl}\``).run();
    }
    const restoredCounts = {};
    for (const tbl of BACKUP_TABLES) {
      if (authTables.has(tbl) && !restoreAuthTables) continue;
      const rows = incomingTables[tbl];
      if (!Array.isArray(rows) || rows.length === 0) {
        restoredCounts[tbl] = 0;
        continue;
      }
      const validCols = await getValidTableColumns(tbl);
      const validColSet = new Set(validCols);
      let inserted = 0;
      for (const rawRow of rows) {
        if (!rawRow || typeof rawRow !== "object") continue;
        const row = { ...rawRow };
        if (tbl === "employees" && (!row.password_hash || typeof row.password_hash !== "string")) {
          const idMatch = typeof row.id === "number" ? hashById.get(row.id) : void 0;
          const emailMatch = typeof row.email === "string" ? hashByEmail.get(row.email.toLowerCase()) : void 0;
          row.password_hash = idMatch || emailMatch || fallbackHash;
        }
        const cols = Object.keys(row).filter((col) => validColSet.has(col));
        if (cols.length === 0) continue;
        const colSql = cols.map((c) => `\`${c}\``).join(", ");
        const placeholders = cols.map(() => "?").join(", ");
        const values = cols.map((c) => row[c]);
        await db.prepare(`INSERT OR IGNORE INTO \`${tbl}\` (${colSql}) VALUES (${placeholders})`).run(...values);
        inserted += 1;
      }
      restoredCounts[tbl] = inserted;
    }
    await db.prepare("INSERT OR IGNORE INTO company_settings (id) VALUES (1)").run();
    await syncPostgresSequences();
    const activeEmp = await db.prepare("SELECT id, full_name FROM employees WHERE id = ?").get(req.user.id);
    const fallbackEmp = activeEmp || await db.prepare("SELECT id, full_name FROM employees ORDER BY id ASC LIMIT 1").get();
    await writeAuditLog({
      employeeId: fallbackEmp?.id ?? req.user.id,
      employeeName: fallbackEmp?.full_name ?? req.user.full_name,
      action: "DATABASE_BACKUP_RESTORED",
      entityType: "BACKUP",
      entityId: "JSON_RESTORE",
      afterObj: { total_rows: Object.values(restoredCounts).reduce((s, v) => s + v, 0), restoredCounts }
    });
    return restoredCounts;
  })();
  res.json({
    restored: true,
    tables: restoreSummary,
    total_rows: Object.values(restoreSummary).reduce((s, v) => s + v, 0)
  });
});
app.post("/api/v1/admin/clear-all-data", authenticate, requirePermission("backup.manage"), async (req, res) => {
  const body = req.body;
  const scope = body.scope === "TRANSACTIONS_ONLY" ? "TRANSACTIONS_ONLY" : "ALL_DATA";
  const clearedTables = await db.transaction(async () => {
    const transactionalTables = [
      "sales_invoice_lot_allocations",
      "stock_ledger",
      "production_outputs",
      "production_expense_payments",
      "production_batch_expenses",
      "production_batch_inputs",
      "production_cost_sheets",
      "production_batches",
      "chatal_batch_dispatches",
      "chatal_expense_payments",
      "chatal_batch_expenses",
      "chatal_batch_inputs",
      "chatal_batches",
      "paddy_drying_batches",
      "sales_returns",
      "sales_invoice_items",
      "sales_invoices",
      "paddy_sale_returns",
      "paddy_sales",
      "stock_transfers",
      "supplier_bag_ledger",
      "paddy_purchase_documents",
      "paddy_purchase_returns",
      "paddy_purchases",
      "weighbridge_logs",
      "inventory_lots",
      "qr_tags",
      "journal_lines",
      "journal_entries",
      "payments",
      "sync_logs",
      "backup_history",
      "audit_logs"
    ];
    for (const tbl of transactionalTables) {
      await db.prepare(`DELETE FROM \`${tbl}\``).run();
    }
    await db.prepare("UPDATE accounts SET balance = 0").run();
    const masterTables = ["parties", "items", "warehouses", "product_categories", "product_units"];
    if (scope === "ALL_DATA") {
      for (const tbl of masterTables) {
        await db.prepare(`DELETE FROM \`${tbl}\``).run();
      }
    } else {
      await db.prepare("UPDATE parties SET opening_balance = 0, current_balance = 0").run();
    }
    const seqResetTables = scope === "ALL_DATA" ? [...transactionalTables, ...masterTables] : transactionalTables;
    for (const tbl of seqResetTables) {
      await resetAutoIncrement(tbl);
    }
    await writeAuditLog({
      employeeId: req.user.id,
      employeeName: req.user.full_name,
      action: scope === "ALL_DATA" ? "ALL_DATA_CLEARED" : "TRANSACTIONS_CLEARED",
      entityType: "SYSTEM",
      entityId: scope,
      afterObj: { scope, preserved: ["employees", "roles", "permissions", "accounts_structure"] }
    });
    return seqResetTables;
  })();
  res.json({
    cleared: true,
    scope,
    cleared_tables: clearedTables
  });
});
app.use((err, _req, res, _next) => {
  console.error("Unhandled API error:", err);
  if (res.headersSent) return;
  const msg = err instanceof Error ? err.message : "Internal server error";
  res.status(500).json({ error: msg });
});
var serverInitPromise = null;
async function ensureServerInitialized() {
  if (serverReady) return app;
  if (!serverInitPromise) {
    serverInitPromise = (async () => {
      serverInitError = null;
      await initDatabase();
      JWT_SECRET = await getOrCreateServerJwtSecret();
      serverReady = true;
      return app;
    })().catch((err) => {
      serverReady = false;
      serverInitError = err instanceof Error ? err.message : String(err);
      serverInitPromise = null;
      console.error("Database initialization error:", serverInitError);
      throw err;
    });
  }
  return serverInitPromise;
}
var server_default = app;
async function startServer() {
  const httpServer = http.createServer(app);
  const distPath = path2.resolve(process.cwd(), "dist");
  const isProdMode = process.env.NODE_ENV === "production" || Boolean(process.argv[1]) && path2.basename(process.argv[1]) === "server.js" && fs2.existsSync(path2.join(distPath, "index.html"));
  if (!isProdMode) {
    const vitePkg = "vite";
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer }
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distPath, "index.html"));
    });
  }
  httpServer.on("error", (err) => {
    console.error("HTTP server error:", err);
    process.exit(1);
  });
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`SonaGrain Rice Mill ERP running on http://0.0.0.0:${PORT} (${dbEngine}, ${isProdMode ? "production" : "dev"})`);
  });
  void ensureServerInitialized().catch(() => void 0);
  let shuttingDown = false;
  const handleShutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => process.exit(0), 3e3);
    forceTimer.unref();
    httpServer.close(() => {
      void closeDatabaseConnections().catch(() => void 0).finally(() => process.exit(0));
    });
  };
  process.once("SIGINT", handleShutdown);
  process.once("SIGTERM", handleShutdown);
}
if (!isServerlessRuntime2) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
export {
  server_default as default,
  ensureServerInitialized
};
