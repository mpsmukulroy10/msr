import type Database from 'better-sqlite3';
import mongoose from 'mongoose';
import {
  closeMongoose,
  connectMongoose,
  getMongooseStatus,
  getMongoUri,
  resolveMongoDbName,
  sanitizeMongoError,
  setMongooseLastSyncedAt,
  setMongooseSyncError,
  type MongooseConnectionStatus,
} from './mongooseDb.ts';

export const ERP_TABLES = [
  'app_meta',
  'company_settings',
  'roles',
  'permissions',
  'role_permissions',
  'employees',
  'warehouses',
  'parties',
  'product_units',
  'product_categories',
  'items',
  'accounts',
  'paddy_purchases',
  'paddy_purchase_returns',
  'paddy_purchase_documents',
  'inventory_lots',
  'stock_transfers',
  'paddy_drying_batches',
  'chatal_batches',
  'chatal_batch_inputs',
  'chatal_batch_expenses',
  'chatal_expense_payments',
  'chatal_batch_dispatches',
  'production_batches',
  'production_batch_inputs',
  'production_batch_expenses',
  'production_expense_payments',
  'production_cost_sheets',
  'production_outputs',
  'sales_invoices',
  'sales_invoice_items',
  'sales_invoice_lot_allocations',
  'sales_returns',
  'paddy_sales',
  'paddy_sale_returns',
  'stock_ledger',
  'weighbridge_logs',
  'qr_tags',
  'journal_entries',
  'journal_lines',
  'payments',
  'supplier_bag_ledger',
  'sync_logs',
  'audit_logs',
  'backup_history',
  'sms_logs',
] as const;

export type ErpTableName = (typeof ERP_TABLES)[number];
const ERP_TABLES_SET = new Set<string>(ERP_TABLES);
const COMPOSITE_KEY_TABLES = new Set<string>(['role_permissions', 'qr_tags', 'app_meta']);

export type MongoConnectionStatus = MongooseConnectionStatus;

export { getMongoUri, resolveMongoDbName, sanitizeMongoError };

export function getMongoStatus(): MongoConnectionStatus {
  return getMongooseStatus();
}

const pendingTables = new Set<string>();
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncChain: Promise<void> = Promise.resolve();

export function extractModifiedTablesFromSql(sql: string): string[] {
  const tables: string[] = [];
  const patterns = [
    /\bINSERT\s+(?:OR\s+(?:IGNORE|REPLACE)\s+)?INTO\s+["`]?([a-zA-Z0-9_]+)["`]?/gi,
    /\bREPLACE\s+INTO\s+["`]?([a-zA-Z0-9_]+)["`]?/gi,
    /\bUPDATE\s+["`]?([a-zA-Z0-9_]+)["`]?\s+SET\b/gi,
    /\bDELETE\s+FROM\s+["`]?([a-zA-Z0-9_]+)["`]?/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql)) !== null) {
      const tbl = m[1];
      if (tbl && ERP_TABLES_SET.has(tbl)) {
        tables.push(tbl);
      }
    }
  }
  return tables;
}

export async function connectMongo() {
  const conn = await connectMongoose();
  if (!conn || !mongoose.connection.db) return null;
  return mongoose.connection.db;
}

export async function hydrateSqliteFromMongo(sqliteDb: Database.Database): Promise<'disabled' | 'hydrated' | 'empty' | 'error'> {
  const uri = getMongoUri();
  if (!uri) return 'disabled';

  const db = await connectMongo();
  if (!db) return 'error';

  try {
    const empCount = await db.collection('employees').countDocuments();
    if (empCount === 0) {
      return 'empty';
    }

    const tableColumnsMap = new Map<string, string[]>();
    for (const table of ERP_TABLES) {
      const cols = sqliteDb.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
      tableColumnsMap.set(
        table,
        cols.map((c) => c.name)
      );
    }

    const tableDocsMap = new Map<string, Array<Record<string, unknown>>>();
    const BATCH_SIZE = 10;
    for (let i = 0; i < ERP_TABLES.length; i += BATCH_SIZE) {
      const batch = ERP_TABLES.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (table) => {
          const docs = (await db.collection(table).find({}).toArray()) as Array<Record<string, unknown>>;
          return [table, docs] as const;
        })
      );
      for (const [table, docs] of results) {
        tableDocsMap.set(table, docs);
      }
    }

    sqliteDb.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    try {
      for (const table of [...ERP_TABLES].reverse()) {
        sqliteDb.prepare(`DELETE FROM "${table}"`).run();
      }
      sqliteDb.prepare('DELETE FROM sqlite_sequence').run();

      for (const table of ERP_TABLES) {
        const docs = tableDocsMap.get(table) || [];
        if (docs.length === 0) continue;
        const validCols = tableColumnsMap.get(table) || [];
        if (validCols.length === 0) continue;

        const docKeys = new Set<string>();
        for (const doc of docs) {
          for (const k of Object.keys(doc)) {
            if (k !== '_id') docKeys.add(k);
          }
        }
        const colsToInsert = validCols.filter((c) => docKeys.has(c));
        if (colsToInsert.length === 0) continue;

        const placeholders = colsToInsert.map(() => '?').join(', ');
        const colList = colsToInsert.map((c) => `"${c}"`).join(', ');
        const insertStmt = sqliteDb.prepare(`INSERT OR REPLACE INTO "${table}" (${colList}) VALUES (${placeholders})`);

        for (const doc of docs) {
          const vals = colsToInsert.map((c) => {
            const v = doc[c];
            if (v === undefined) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            return v;
          });
          insertStmt.run(...vals);
        }
      }

      sqliteDb.exec('COMMIT;');
    } catch (err) {
      try {
        sqliteDb.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      sqliteDb.exec('PRAGMA foreign_keys = ON;');
    }

    setMongooseLastSyncedAt(new Date().toISOString());
    return 'hydrated';
  } catch (err) {
    setMongooseSyncError(err);
    console.error('MongoDB hydration failed:', sanitizeMongoError(err));
    return 'error';
  }
}

async function pushTablesToMongo(sqliteDb: Database.Database, tables: string[]): Promise<void> {
  const db = await connectMongo();
  if (!db) return;

  for (const table of tables) {
    if (!ERP_TABLES_SET.has(table)) continue;
    const rows = sqliteDb.prepare(`SELECT * FROM "${table}"`).all() as Array<Record<string, unknown>>;
    const col = db.collection(table);

    if (rows.length === 0) {
      await col.deleteMany({});
      continue;
    }

    if (!COMPOSITE_KEY_TABLES.has(table) && Object.prototype.hasOwnProperty.call(rows[0], 'id')) {
      const ids = rows.map((r) => r.id);
      const ops = rows.map((row) => ({
        replaceOne: {
          filter: { id: row.id },
          replacement: row,
          upsert: true,
        },
      }));
      await col.bulkWrite(ops, { ordered: false });
      await col.deleteMany({ id: { $nin: ids } });
    } else {
      await col.deleteMany({});
      await col.insertMany(rows, { ordered: false });
    }
  }

  setMongooseLastSyncedAt(new Date().toISOString());
}

export function queueMongoTableSync(sqliteDb: Database.Database, tables: string[]): void {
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
    syncChain = syncChain
      .then(() => pushTablesToMongo(sqliteDb, batch))
      .catch((err) => {
        setMongooseSyncError(err);
        console.error('MongoDB background sync error:', sanitizeMongoError(err));
      });
  }, 40);
}

export async function syncAllTablesToMongo(sqliteDb: Database.Database): Promise<void> {
  if (!getMongoUri()) return;
  syncChain = syncChain
    .then(() => pushTablesToMongo(sqliteDb, [...ERP_TABLES]))
    .catch((err) => {
      setMongooseSyncError(err);
      console.error('MongoDB full sync error:', sanitizeMongoError(err));
    });
  await syncChain;
}

export async function flushMongoSync(sqliteDb?: Database.Database): Promise<void> {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (sqliteDb && pendingTables.size > 0 && getMongoUri()) {
    const batch = Array.from(pendingTables);
    pendingTables.clear();
    syncChain = syncChain
      .then(() => pushTablesToMongo(sqliteDb, batch))
      .catch((err) => {
        setMongooseSyncError(err);
        console.error('MongoDB flush error:', sanitizeMongoError(err));
      });
  }
  await syncChain;
}

export async function closeMongo(): Promise<void> {
  await closeMongoose();
}
