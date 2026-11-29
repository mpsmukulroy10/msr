import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mongoose, { Schema, type Model } from 'mongoose';

export interface MongooseConnectionStatus {
  enabled: boolean;
  connected: boolean;
  dbName: string;
  lastSyncedAt: string | null;
  error: string | null;
  driver: 'mongoose';
}

export interface RoleDoc {
  id: number;
  code: string;
  name: string;
  description: string;
}

export interface PermissionDoc {
  id: number;
  perm_key: string;
  module: string;
  description: string;
}

export interface RolePermissionDoc {
  role_id: number;
  permission_id: number;
}

export interface EmployeeDoc {
  id: number;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string;
  password_hash: string;
  role_id: number;
  is_active: number;
  last_login_at: string | null;
  created_at: string;
}

export interface AppMetaDoc {
  meta_key: string;
  meta_value: string;
}

const roleSchema = new Schema<RoleDoc>(
  {
    id: { type: Number, required: true, unique: true },
    code: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
  },
  { versionKey: false, collection: 'roles' }
);

const permissionSchema = new Schema<PermissionDoc>(
  {
    id: { type: Number, required: true, unique: true },
    perm_key: { type: String, required: true, unique: true, trim: true },
    module: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
  },
  { versionKey: false, collection: 'permissions' }
);

const rolePermissionSchema = new Schema<RolePermissionDoc>(
  {
    role_id: { type: Number, required: true },
    permission_id: { type: Number, required: true },
  },
  { versionKey: false, collection: 'role_permissions' }
);
rolePermissionSchema.index({ role_id: 1, permission_id: 1 }, { unique: true });

const employeeSchema = new Schema<EmployeeDoc>(
  {
    id: { type: Number, required: true, unique: true },
    employee_code: { type: String, required: true, unique: true, trim: true },
    full_name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, default: '' },
    password_hash: { type: String, required: true },
    role_id: { type: Number, required: true },
    is_active: { type: Number, default: 1 },
    last_login_at: { type: String, default: null },
    created_at: { type: String, default: () => formatUtcDateTime() },
  },
  { versionKey: false, collection: 'employees' }
);

const appMetaSchema = new Schema<AppMetaDoc>(
  {
    meta_key: { type: String, required: true, unique: true },
    meta_value: { type: String, required: true },
  },
  { versionKey: false, collection: 'app_meta' }
);

export const RoleModel: Model<RoleDoc> =
  (mongoose.models.Role as Model<RoleDoc>) || mongoose.model<RoleDoc>('Role', roleSchema);
export const PermissionModel: Model<PermissionDoc> =
  (mongoose.models.Permission as Model<PermissionDoc>) ||
  mongoose.model<PermissionDoc>('Permission', permissionSchema);
export const RolePermissionModel: Model<RolePermissionDoc> =
  (mongoose.models.RolePermission as Model<RolePermissionDoc>) ||
  mongoose.model<RolePermissionDoc>('RolePermission', rolePermissionSchema);
export const EmployeeModel: Model<EmployeeDoc> =
  (mongoose.models.Employee as Model<EmployeeDoc>) ||
  mongoose.model<EmployeeDoc>('Employee', employeeSchema);
export const AppMetaModel: Model<AppMetaDoc> =
  (mongoose.models.AppMeta as Model<AppMetaDoc>) ||
  mongoose.model<AppMetaDoc>('AppMeta', appMetaSchema);

export function formatUtcDateTime(date = new Date()): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function sanitizeMongoError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown MongoDB error');
  return raw.replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, 'mongodb$1://***:***@');
}

export function getMongoUri(): string {
  let raw = (
    process.env.MONGODB_URI ||
    process.env.STORAGE_MONGODB_URI ||
    process.env.STORAGE_URL ||
    ''
  ).trim();
  if (/^MONGODB_URI\s*=/i.test(raw)) {
    raw = raw.replace(/^MONGODB_URI\s*=/i, '').trim();
  }
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    raw = raw.slice(1, -1).trim();
  }
  return raw;
}

export function resolveMongoDbName(uri: string): string {
  const explicit = (process.env.MONGODB_DB_NAME || '').trim();
  if (explicit) return explicit;
  try {
    const cleaned = uri.replace(/^mongodb\+srv:\/\//i, 'https://').replace(/^mongodb:\/\//i, 'http://');
    const parsed = new URL(cleaned);
    const pathDb = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (pathDb) return pathDb;
  } catch {
    // fallback below
  }
  return 'sonagrain_erp';
}

let statusState: MongooseConnectionStatus = {
  enabled: false,
  connected: false,
  dbName: '',
  lastSyncedAt: null,
  error: null,
  driver: 'mongoose',
};

let connectPromise: Promise<typeof mongoose | null> | null = null;

export function getMongooseStatus(): MongooseConnectionStatus {
  return {
    ...statusState,
    connected: mongoose.connection.readyState === 1 && statusState.connected,
  };
}

export function setMongooseLastSyncedAt(isoTimestamp: string): void {
  statusState.lastSyncedAt = isoTimestamp;
  statusState.error = null;
  statusState.connected = mongoose.connection.readyState === 1;
}

export function setMongooseSyncError(err: unknown): void {
  statusState.error = sanitizeMongoError(err);
}

export function isMongooseConnected(): boolean {
  return Boolean(getMongoUri()) && mongoose.connection.readyState === 1;
}

export async function connectMongoose(): Promise<typeof mongoose | null> {
  const uri = getMongoUri();
  if (!uri) {
    statusState = {
      enabled: false,
      connected: false,
      dbName: '',
      lastSyncedAt: null,
      error: null,
      driver: 'mongoose',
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
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
        maxPoolSize: 10,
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
      console.warn('MongoDB connection unavailable (using local SQLite fallback):', statusState.error);
      return null;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

export async function closeMongoose(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  statusState.connected = false;
}

export async function seedMongooseAuthIfEmpty(): Promise<boolean> {
  if (!isMongooseConnected()) return false;

  const roles: RoleDoc[] = [
    { id: 1, code: 'OWNER', name: 'Mill Owner / Admin', description: 'Full unrestricted access including financial overrides, backups, and RBAC' },
    { id: 2, code: 'MANAGER', name: 'Mill Manager', description: 'Operations across godowns, purchases, drying, milling, and sales' },
    { id: 3, code: 'WEIGHBRIDGE', name: 'Weighbridge Operator', description: 'Paddy purchase weigh-ins, weight discrepancy logging, and QR tagging' },
    { id: 4, code: 'PRODUCTION', name: 'Production Supervisor', description: 'Drying batches, Siddho/Atap production runs, and cost sheets' },
    { id: 5, code: 'ACCOUNTANT', name: 'Chief Accountant', description: 'Cash/bank vouchers, party payments, financial reports, and audit logs' },
    { id: 6, code: 'SALES', name: 'Sales & Dispatch Officer', description: 'Direct paddy sales, rice & by-product invoicing, and gate-pass QR' },
    { id: 7, code: 'GODOWN_KEEPER', name: 'Godown Keeper (গোডাউন কিপার)', description: 'Physical paddy intake, bag ledger, godown stock & transfers only (no monetary access)' },
  ];

  for (const r of roles) {
    await RoleModel.updateOne({ id: r.id }, { $setOnInsert: r }, { upsert: true });
  }

  const permsRaw: Array<[string, string, string]> = [
    ['dashboard.view', 'Dashboard', 'View executive analytics and KPIs'],
    ['paddy.purchase.create', 'Procurement', 'Record paddy purchases and weighbridge entries'],
    ['stock.transfer', 'Inventory', 'Execute inter-godown stock transfers'],
    ['paddy.sale.create', 'Sales', 'Execute direct paddy sales without milling'],
    ['drying.manage', 'Drying', 'Create and complete paddy drying cycles'],
    ['production.manage', 'Production', 'Manage Siddho & Atap milling batches and cost sheets'],
    ['rice.sale.create', 'Sales', 'Create rice and by-product sales invoices'],
    ['weighbridge.operate', 'Weighbridge', 'Operate digital/manual weighbridge scale'],
    ['qr.scan', 'Traceability', 'Scan and inspect QR lot traceability'],
    ['parties.manage', 'Parties', 'Manage suppliers and customers'],
    ['accounting.view', 'Accounting', 'View cash, bank, and trial balance ledgers'],
    ['accounting.post', 'Accounting', 'Post payments, receipts, and journal vouchers'],
    ['employees.manage', 'Admin', 'Create/update employees and role permissions'],
    ['reports.export', 'Reports', 'Export PDF and Excel reports'],
    ['audit.view', 'Security', 'View immutable audit logs'],
    ['backup.manage', 'Security', 'Create and restore database backups'],
  ];

  for (let idx = 0; idx < permsRaw.length; idx++) {
    const [perm_key, module, description] = permsRaw[idx];
    const pid = idx + 1;
    await PermissionModel.updateOne(
      { id: pid },
      { $setOnInsert: { id: pid, perm_key, module, description } },
      { upsert: true }
    );

    const roleAssignments: Array<{ role_id: number; permission_id: number }> = [{ role_id: 1, permission_id: pid }];
    if (!['employees.manage', 'backup.manage'].includes(perm_key)) roleAssignments.push({ role_id: 2, permission_id: pid });
    if (['dashboard.view', 'paddy.purchase.create', 'weighbridge.operate', 'qr.scan'].includes(perm_key)) {
      roleAssignments.push({ role_id: 3, permission_id: pid });
    }
    if (['dashboard.view', 'drying.manage', 'production.manage', 'stock.transfer', 'qr.scan'].includes(perm_key)) {
      roleAssignments.push({ role_id: 4, permission_id: pid });
    }
    if (['dashboard.view', 'accounting.view', 'accounting.post', 'parties.manage', 'reports.export', 'audit.view'].includes(perm_key)) {
      roleAssignments.push({ role_id: 5, permission_id: pid });
    }
    if (['dashboard.view', 'paddy.sale.create', 'rice.sale.create', 'parties.manage', 'qr.scan', 'reports.export'].includes(perm_key)) {
      roleAssignments.push({ role_id: 6, permission_id: pid });
    }
    if (['dashboard.view', 'paddy.purchase.create', 'stock.transfer', 'weighbridge.operate', 'qr.scan'].includes(perm_key)) {
      roleAssignments.push({ role_id: 7, permission_id: pid });
    }

    for (const rp of roleAssignments) {
      await RolePermissionModel.updateOne(rp, { $setOnInsert: rp }, { upsert: true });
    }
  }

  const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();

  const existingEmpCount = await EmployeeModel.countDocuments();
  if (existingEmpCount === 0) {
    const nowStr = formatUtcDateTime();
    const adminEmail = envAdminEmail || 'admin@gmail.com';
    const adminHash = bcrypt.hashSync(envAdminPass || 'admin', 10);
    const staffHash = bcrypt.hashSync('Mill@2026', 10);

    const seedEmployees: EmployeeDoc[] = [
      { id: 1, employee_code: 'EMP-001', full_name: 'Admin', email: adminEmail, phone: '+880 1711-000000', password_hash: adminHash, role_id: 1, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 2, employee_code: 'EMP-002', full_name: 'Suman Das', email: 'weighbridge@sonagrain.com', phone: '+91 98300 11002', password_hash: staffHash, role_id: 3, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 3, employee_code: 'EMP-003', full_name: 'Prakash Sen', email: 'production@sonagrain.com', phone: '+91 98300 11003', password_hash: staffHash, role_id: 4, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 4, employee_code: 'EMP-004', full_name: 'Meera Chatterjee', email: 'accounts@sonagrain.com', phone: '+91 98300 11004', password_hash: staffHash, role_id: 5, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 5, employee_code: 'EMP-005', full_name: 'Debashis Paul', email: 'sales@sonagrain.com', phone: '+91 98300 11005', password_hash: staffHash, role_id: 6, is_active: 1, last_login_at: null, created_at: nowStr },
      { id: 6, employee_code: 'EMP-006', full_name: 'রতন মণ্ডল (গোডাউন কিপার)', email: 'godown@sonagrain.com', phone: '+880 1711-000606', password_hash: staffHash, role_id: 7, is_active: 1, last_login_at: null, created_at: nowStr },
    ];

    for (const emp of seedEmployees) {
      await EmployeeModel.updateOne({ id: emp.id }, { $setOnInsert: emp }, { upsert: true });
    }
  } else if (envAdminEmail || envAdminPass) {
    const updates: Partial<EmployeeDoc> = {};
    if (envAdminEmail) updates.email = envAdminEmail;
    if (envAdminPass) updates.password_hash = bcrypt.hashSync(envAdminPass, 10);
    await EmployeeModel.updateOne({ id: 1 }, { $set: updates });
  }

  return true;
}

export async function findEmployeeByEmailMongo(email: string): Promise<EmployeeDoc | null> {
  if (!isMongooseConnected()) return null;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  return EmployeeModel.findOne({ email: cleanEmail }).lean<EmployeeDoc>().exec();
}

export async function findEmployeeByIdMongo(id: number): Promise<EmployeeDoc | null> {
  if (!isMongooseConnected()) return null;
  return EmployeeModel.findOne({ id }).lean<EmployeeDoc>().exec();
}

export async function getEmployeeWithPermissionsMongo(employeeId: number): Promise<{
  id: number;
  employee_code: string;
  full_name: string;
  email: string;
  role_id: number;
  role_code: string;
  role_name: string;
  permissions: string[];
} | null> {
  if (!isMongooseConnected()) return null;

  const emp = await EmployeeModel.findOne({ id: employeeId }).lean<EmployeeDoc>().exec();
  if (!emp || !emp.is_active) return null;

  const role = await RoleModel.findOne({ id: emp.role_id }).lean<RoleDoc>().exec();
  if (!role) return null;

  const rolePerms = await RolePermissionModel.find({ role_id: emp.role_id }).lean<RolePermissionDoc[]>().exec();
  const permIds = rolePerms.map((rp) => rp.permission_id);
  const perms =
    permIds.length > 0
      ? await PermissionModel.find({ id: { $in: permIds } }).lean<PermissionDoc[]>().exec()
      : [];

  return {
    id: emp.id,
    employee_code: emp.employee_code,
    full_name: emp.full_name,
    email: emp.email,
    role_id: emp.role_id,
    role_code: role.code,
    role_name: role.name,
    permissions: perms.map((p) => p.perm_key),
  };
}

export async function updateEmployeeLastLoginMongo(employeeId: number, timestamp = formatUtcDateTime()): Promise<void> {
  if (!isMongooseConnected()) return;
  await EmployeeModel.updateOne({ id: employeeId }, { $set: { last_login_at: timestamp } }).exec();
}

export async function updateEmployeePasswordMongo(employeeId: number, passwordHash: string): Promise<void> {
  if (!isMongooseConnected()) return;
  await EmployeeModel.updateOne({ id: employeeId }, { $set: { password_hash: passwordHash } }).exec();
}

export async function listEmployeesAndRbacMongo(): Promise<{
  employees: Array<Record<string, unknown>>;
  roles: RoleDoc[];
  permissions: PermissionDoc[];
  role_permissions: RolePermissionDoc[];
} | null> {
  if (!isMongooseConnected()) return null;

  const [emps, roles, permissions, role_permissions] = await Promise.all([
    EmployeeModel.find({}).sort({ id: 1 }).lean<EmployeeDoc[]>().exec(),
    RoleModel.find({}).sort({ id: 1 }).lean<RoleDoc[]>().exec(),
    PermissionModel.find({}).sort({ id: 1 }).lean<PermissionDoc[]>().exec(),
    RolePermissionModel.find({}).lean<RolePermissionDoc[]>().exec(),
  ]);

  const roleMap = new Map<number, RoleDoc>();
  for (const r of roles) roleMap.set(r.id, r);

  const employees = emps.map((e) => {
    const r = roleMap.get(e.role_id);
    return {
      id: e.id,
      employee_code: e.employee_code,
      full_name: e.full_name,
      email: e.email,
      phone: e.phone || '',
      role_id: e.role_id,
      is_active: e.is_active,
      last_login_at: e.last_login_at ?? null,
      role_code: r?.code || '',
      role_name: r?.name || '',
    };
  });

  return { employees, roles, permissions, role_permissions };
}

export async function createEmployeeMongo(input: {
  full_name: string;
  email: string;
  phone?: string;
  password_hash: string;
  role_id: number;
}): Promise<{ employee: Record<string, unknown>; rawDoc: EmployeeDoc }> {
  const cleanEmail = input.email.trim().toLowerCase();
  const duplicate = await EmployeeModel.findOne({ email: cleanEmail }).lean<EmployeeDoc>().exec();
  if (duplicate) {
    throw new Error('An employee with this email already exists');
  }

  const role = await RoleModel.findOne({ id: input.role_id }).lean<RoleDoc>().exec();
  if (!role) {
    throw new Error('Invalid role selected');
  }

  const last = await EmployeeModel.findOne({}).sort({ id: -1 }).lean<EmployeeDoc>().exec();
  const nextId = (last?.id || 0) + 1;
  const empCode = `EMP-${String(nextId).padStart(3, '0')}`;
  const createdAt = formatUtcDateTime();

  const rawDoc: EmployeeDoc = {
    id: nextId,
    employee_code: empCode,
    full_name: input.full_name.trim(),
    email: cleanEmail,
    phone: (input.phone || '').trim(),
    password_hash: input.password_hash,
    role_id: input.role_id,
    is_active: 1,
    last_login_at: null,
    created_at: createdAt,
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
      role_name: role.name,
    },
  };
}

export async function updateEmployeeMongo(
  targetId: number,
  input: {
    full_name?: string;
    email?: string;
    phone?: string;
    role_id?: number;
    is_active?: boolean | number;
    password_hash?: string;
  }
): Promise<{
  before: { full_name: string; email: string; role_id: number; is_active: number };
  employee: Record<string, unknown>;
  rawDoc: EmployeeDoc;
}> {
  const existing = await EmployeeModel.findOne({ id: targetId }).lean<EmployeeDoc>().exec();
  if (!existing) {
    throw new Error('NOT_FOUND:Employee not found');
  }

  const existingRole = await RoleModel.findOne({ id: existing.role_id }).lean<RoleDoc>().exec();
  const nextName = (input.full_name ?? existing.full_name).trim();
  const nextEmail = (input.email ?? existing.email).trim().toLowerCase();
  const nextPhone = input.phone !== undefined ? String(input.phone).trim() : existing.phone || '';
  const nextRoleId = input.role_id !== undefined ? Number(input.role_id) : existing.role_id;
  const nextActive = input.is_active !== undefined ? (input.is_active ? 1 : 0) : existing.is_active;

  if (!nextName || !nextEmail) {
    throw new Error('Full name and email are required');
  }

  const duplicate = await EmployeeModel.findOne({ email: nextEmail, id: { $ne: targetId } }).lean<EmployeeDoc>().exec();
  if (duplicate) {
    throw new Error('Another employee already uses this email');
  }

  const targetRole = await RoleModel.findOne({ id: nextRoleId }).lean<RoleDoc>().exec();
  if (!targetRole) {
    throw new Error('Invalid role selected');
  }

  if (existingRole?.code === 'OWNER' && existing.is_active === 1 && (targetRole.code !== 'OWNER' || nextActive !== 1)) {
    const ownerRole = await RoleModel.findOne({ code: 'OWNER' }).lean<RoleDoc>().exec();
    const otherActiveOwners = ownerRole
      ? await EmployeeModel.countDocuments({ role_id: ownerRole.id, is_active: 1, id: { $ne: targetId } })
      : 0;
    if (otherActiveOwners < 1) {
      throw new Error('Cannot deactivate or demote the last active Mill Owner account');
    }
  }

  const setFields: Partial<EmployeeDoc> = {
    full_name: nextName,
    email: nextEmail,
    phone: nextPhone,
    role_id: nextRoleId,
    is_active: nextActive,
  };
  if (input.password_hash) {
    setFields.password_hash = input.password_hash;
  }

  const updatedDoc = await EmployeeModel.findOneAndUpdate(
    { id: targetId },
    { $set: setFields },
    { new: true }
  )
    .lean<EmployeeDoc>()
    .exec();

  if (!updatedDoc) {
    throw new Error('NOT_FOUND:Employee not found');
  }

  return {
    before: {
      full_name: existing.full_name,
      email: existing.email,
      role_id: existing.role_id,
      is_active: existing.is_active,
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
      role_name: targetRole.name,
    },
  };
}

export async function getOrCreateJwtSecretMongo(): Promise<string | null> {
  if (!isMongooseConnected()) return null;
  const existing = await AppMetaModel.findOne({ meta_key: 'jwt_secret' }).lean<AppMetaDoc>().exec();
  if (existing?.meta_value) return existing.meta_value;

  const generated = crypto.randomBytes(32).toString('hex');
  await AppMetaModel.updateOne(
    { meta_key: 'jwt_secret' },
    { $setOnInsert: { meta_key: 'jwt_secret', meta_value: generated } },
    { upsert: true }
  );
  const stored = await AppMetaModel.findOne({ meta_key: 'jwt_secret' }).lean<AppMetaDoc>().exec();
  return stored?.meta_value || generated;
}

export async function isAdminSetupRequiredMongo(): Promise<boolean> {
  if (!isMongooseConnected()) return false;
  if ((process.env.ADMIN_EMAIL || '').trim() || (process.env.ADMIN_PASSWORD || '').trim()) {
    return false;
  }
  const claimed = await AppMetaModel.findOne({ meta_key: 'admin_setup_claimed' }).lean<AppMetaDoc>().exec();
  if (claimed?.meta_value === '1') return false;

  const empCount = await EmployeeModel.countDocuments();
  if (empCount === 0) return true;

  const emp1 = await EmployeeModel.findOne({ id: 1 }).lean<EmployeeDoc>().exec();
  return Boolean(
    emp1 &&
      emp1.email === 'admin@gmail.com' &&
      !emp1.last_login_at &&
      bcrypt.compareSync('admin', emp1.password_hash)
  );
}

export async function markAdminSetupClaimedMongo(): Promise<void> {
  if (!isMongooseConnected()) return;
  await AppMetaModel.updateOne(
    { meta_key: 'admin_setup_claimed' },
    { $set: { meta_value: '1' } },
    { upsert: true }
  );
}

export async function claimAdminSetupMongo(input: {
  full_name: string;
  email: string;
  password_hash: string;
}): Promise<EmployeeDoc> {
  if (!isMongooseConnected()) {
    throw new Error('Mongoose is not connected');
  }
  const allowed = await isAdminSetupRequiredMongo();
  if (!allowed) {
    throw new Error('ALREADY_CLAIMED:Admin account is already configured. Please sign in.');
  }

  await seedMongooseAuthIfEmpty();

  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.full_name.trim() || 'Admin';

  const duplicate = await EmployeeModel.findOne({ email: cleanEmail, id: { $ne: 1 } }).lean<EmployeeDoc>().exec();
  if (duplicate) {
    throw new Error('Another employee already uses this email');
  }

  const nowStr = formatUtcDateTime();
  const updated = await EmployeeModel.findOneAndUpdate(
    { id: 1 },
    {
      $set: {
        employee_code: 'EMP-001',
        full_name: cleanName,
        email: cleanEmail,
        password_hash: input.password_hash,
        role_id: 1,
        is_active: 1,
        last_login_at: nowStr,
      },
      $setOnInsert: {
        id: 1,
        phone: '+880 1711-000000',
        created_at: nowStr,
      },
    },
    { new: true, upsert: true }
  )
    .lean<EmployeeDoc>()
    .exec();

  await markAdminSetupClaimedMongo();
  if (!updated) {
    throw new Error('Failed to save Admin account');
  }
  return updated;
}

