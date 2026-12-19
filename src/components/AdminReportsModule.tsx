import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Calendar, CheckCircle2, Database, DatabaseBackup, Download, Edit3, FileSpreadsheet, FileText, KeyRound, MessageSquare, Plus, RefreshCw, Search, Send, ShieldAlert, Smartphone, Trash2, Upload, Users, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { apiGet, apiMutate, getClientType, getStoredToken, resolveApiUrl } from '../services/api';
import { cacheSet, clearOfflineStorage } from '../services/offlineDb';
import { setActiveCompanySettings } from '../utils/companySettings';
import type {
  Account,
  AuditLog,
  CompanySettings,
  DirectPaddySale,
  DryingBatch,
  EmployeeUser,
  InventoryLot,
  PaddyPurchase,
  Party,
  PaymentRecord,
  ProductionBatch,
  SalesInvoice,
  SmsGatewayPublicConfig,
  SmsLogEntry,
  SmsProviderType,
  StockLedgerEntry,
  StockTransfer,
} from '../types/erp';
import { exportAllReportsWorkbook, exportIndividualReport, type ReportDataset } from '../utils/allReports';

export type AdminSubTab = 'reports' | 'company' | 'messaging' | 'employees' | 'audit' | 'backup';

interface AdminReportsModuleProps {
  currentUser: EmployeeUser;
  companySettings: CompanySettings;
  requestedSubTab?: AdminSubTab;
  onCompanyUpdated: (next: CompanySettings) => void;
  lots: InventoryLot[];
  purchases: PaddyPurchase[];
  batches: ProductionBatch[];
  dryingBatches?: DryingBatch[];
  invoices: SalesInvoice[];
  paddySales?: DirectPaddySale[];
  transfers?: StockTransfer[];
  stockLedger?: StockLedgerEntry[];
  parties?: Party[];
  payments?: PaymentRecord[];
  accounts: Account[];
  onRefresh: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'warn' | 'err') => void;
}

export const AdminReportsModule: React.FC<AdminReportsModuleProps> = ({
  currentUser,
  companySettings,
  requestedSubTab,
  onCompanyUpdated,
  lots,
  purchases,
  batches,
  dryingBatches = [],
  invoices,
  paddySales = [],
  transfers = [],
  stockLedger = [],
  parties = [],
  payments = [],
  accounts,
  onRefresh,
  onNotify,
}) => {
  const { t, lang } = useI18n();
  const isBn = lang === 'bn';

  const [subTab, setSubTab] = useState<AdminSubTab>(requestedSubTab || 'reports');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [companyForm, setCompanyForm] = useState<CompanySettings>(companySettings);
  const [savingCompany, setSavingCompany] = useState(false);
  const [apkStatus, setApkStatus] = useState<{
    available: boolean;
    source: 'server_file' | 'external_url' | 'none';
    download_url: string | null;
    file_size_bytes: number | null;
    updated_at: string | null;
  } | null>(null);
  const [uploadingApk, setUploadingApk] = useState(false);
  const [removingApk, setRemovingApk] = useState(false);

  const canManageSms =
    currentUser.role_code === 'OWNER' ||
    currentUser.role_code === 'MANAGER' ||
    (currentUser.permissions || []).includes('employees.manage');

  const [smsConfig, setSmsConfig] = useState<SmsGatewayPublicConfig>({
    provider: 'NONE',
    enabled: false,
    auto_on_paddy_purchase: true,
    auto_on_paddy_price: true,
    lang_mode: 'bn',
    sender_id: '',
    webhook_url: '',
    message_template: '',
    has_api_key: false,
  });
  const [smsApiKeyInput, setSmsApiKeyInput] = useState('');
  const [clearSmsKey, setClearSmsKey] = useState(false);
  const [smsLogs, setSmsLogs] = useState<SmsLogEntry[]>([]);
  const [loadingSms, setLoadingSms] = useState(false);
  const [savingSms, setSavingSms] = useState(false);
  const [testSmsPhone, setTestSmsPhone] = useState('');
  const [testSmsMessage, setTestSmsMessage] = useState('');
  const [sendingTestSms, setSendingTestSms] = useState(false);
  const [lastTestResult, setLastTestResult] = useState<{ ok: boolean; status: string; providerResponse: string; phone: string } | null>(null);

  useEffect(() => {
    setCompanyForm(companySettings);
  }, [companySettings]);

  useEffect(() => {
    if (requestedSubTab) {
      setSubTab(requestedSubTab);
    }
  }, [requestedSubTab]);

  const loadApkStatus = async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/v1/public/apk-info'));
      if (!res.ok) return;
      const data = await res.json();
      setApkStatus(data);
    } catch {
      // ignore fetch error
    }
  };

  const [dbStatus, setDbStatus] = useState<{
    connected: boolean;
    db_engine: string;
    provider_label: string;
    ssl_enabled: boolean;
    latency_ms: number | null;
    table_count: number | null;
    employee_count: number | null;
    env_configured: boolean;
    error: string | null;
    checked_at: string;
  } | null>(null);
  const [checkingDbStatus, setCheckingDbStatus] = useState(false);

  const loadDbStatus = async (notifyResult = false) => {
    setCheckingDbStatus(true);
    try {
      const data = await apiGet<NonNullable<typeof dbStatus>>('/api/v1/admin/db-status');
      setDbStatus(data);
      if (notifyResult) {
        if (data.connected) {
          onNotify(
            isBn
              ? `${data.provider_label} সফলভাবে সংযুক্ত (${data.latency_ms ?? 0}ms)।`
              : `${data.provider_label} connected (${data.latency_ms ?? 0}ms).`,
            'ok'
          );
        } else {
          onNotify(data.error || (isBn ? 'ডাটাবেস কানেকশন ব্যর্থ হয়েছে।' : 'Database connection failed.'), 'err');
        }
      }
    } catch (err) {
      if (notifyResult) {
        onNotify((err as Error).message || (isBn ? 'ডাটাবেস স্ট্যাটাস যাচাই করা যায়নি।' : 'Could not check database status.'), 'err');
      }
    } finally {
      setCheckingDbStatus(false);
    }
  };

  useEffect(() => {
    if (subTab === 'company') {
      void loadApkStatus();
    } else if (subTab === 'backup' && canManageSms) {
      void loadDbStatus(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const inDateRange = (rawDate: string | undefined | null) => {
    if (!dateFrom && !dateTo) return true;
    const d = (rawDate || '').slice(0, 10);
    if (!d) return true;
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  };

  const reportDataset: ReportDataset = useMemo(
    () => ({
      customers: parties.filter((p) => p.party_type === 'CUSTOMER' || p.party_type === 'BOTH'),
      suppliers: parties.filter((p) => p.party_type === 'SUPPLIER' || p.party_type === 'BOTH'),
      payments: payments.filter((p) => inDateRange(p.created_at)),
      purchases: purchases.filter((p) => inDateRange(p.created_at)),
      invoices: invoices.filter((i) => inDateRange(i.created_at)),
      paddySales: paddySales.filter((s) => inDateRange(s.created_at)),
      lots,
      batches: batches.filter((b) => inDateRange(b.started_at)),
      dryingBatches: dryingBatches.filter((d) => inDateRange(d.created_at)),
      stockLedger: stockLedger.filter((s) => inDateRange(s.created_at)),
      transfers: transfers.filter((tr) => inDateRange(tr.created_at)),
      accounts,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parties, payments, purchases, invoices, paddySales, lots, batches, dryingBatches, stockLedger, transfers, accounts, dateFrom, dateTo]
  );
  const [clearConfirmScope, setClearConfirmScope] = useState<'TRANSACTIONS_ONLY' | 'ALL_DATA' | null>(null);
  const [clearingData, setClearingData] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{ fileName: string; tables: Record<string, unknown[]>; totalRows: number } | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [employeesData, setEmployeesData] = useState<{
    employees: Array<{ id: number; employee_code: string; full_name: string; email: string; phone?: string; role_id: number; role_name: string; role_code: string; is_active: number }>;
    roles: Array<{ id: number; code: string; name: string; description: string }>;
  } | null>(null);
  const [auditData, setAuditData] = useState<{
    audit_logs: AuditLog[];
    sync_logs: Array<{ id: number; client_uuid: string; client_type: string; endpoint: string; status: string; conflict_reason?: string; employee_name: string; synced_at: string }>;
  } | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [selectedAuditIds, setSelectedAuditIds] = useState<number[]>([]);
  const [selectedSyncIds, setSelectedSyncIds] = useState<number[]>([]);
  const [confirmDeleteAuditId, setConfirmDeleteAuditId] = useState<number | null>(null);
  const [confirmDeleteSyncId, setConfirmDeleteSyncId] = useState<number | null>(null);
  const [confirmBulkAudit, setConfirmBulkAudit] = useState<'selected' | 'all' | null>(null);
  const [confirmBulkSync, setConfirmBulkSync] = useState<'selected' | 'all' | null>(null);
  const [deletingLogs, setDeletingLogs] = useState(false);
  const isOwner = currentUser.role_code === 'OWNER';
  const [backups, setBackups] = useState<Array<{ id: number; backup_name: string; file_size_bytes: number; created_by_name: string; created_at: string }>>([]);

  const [empForm, setEmpForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    password: '',
    role_id: 3,
  });
  const [editingEmployee, setEditingEmployee] = useState<{
    id: number;
    employee_code: string;
    full_name: string;
    email: string;
    phone?: string;
    role_id: number;
    role_name: string;
    role_code: string;
    is_active: number;
  } | null>(null);
  const [editEmpForm, setEditEmpForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    role_id: 3,
    is_active: true,
    password: '',
  });
  const [savingEmpEdit, setSavingEmpEdit] = useState(false);

  const loadTabDetails = async (tab: 'employees' | 'audit' | 'backup' | 'messaging') => {
    setSubTab(tab);
    try {
      if (tab === 'employees') {
        const res = await apiGet<typeof employeesData>('/api/v1/employees', 'cache_employees');
        setEmployeesData(res);
      } else if (tab === 'audit') {
        const res = await apiGet<typeof auditData>('/api/v1/audit-logs', 'cache_audit_logs');
        setAuditData(res);
      } else if (tab === 'backup') {
        const res = await apiGet<{ backups: typeof backups }>('/api/v1/backups', 'cache_backups');
        setBackups(res.backups);
      } else if (tab === 'messaging') {
        if (!canManageSms) return;
        setLoadingSms(true);
        try {
          const res = await apiGet<{ settings: SmsGatewayPublicConfig; logs: SmsLogEntry[] }>('/api/v1/sms/settings');
          setSmsConfig(res.settings);
          setSmsLogs(res.logs || []);
        } finally {
          setLoadingSms(false);
        }
      }
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  };

  useEffect(() => {
    if (requestedSubTab === 'messaging' && canManageSms) {
      void loadTabDetails('messaging');
    } else if (requestedSubTab === 'audit' || requestedSubTab === 'employees' || requestedSubTab === 'backup') {
      void loadTabDetails(requestedSubTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedSubTab]);

  const filteredAuditLogs = useMemo(() => {
    if (!auditData) return [];
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditData.audit_logs;
    return auditData.audit_logs.filter(
      (log) =>
        log.action.toLowerCase().includes(q) ||
        log.employee_name.toLowerCase().includes(q) ||
        log.entity_type.toLowerCase().includes(q) ||
        log.entity_id.toLowerCase().includes(q) ||
        (log.after_json || '').toLowerCase().includes(q)
    );
  }, [auditData, auditSearch]);

  const filteredSyncLogs = useMemo(() => {
    if (!auditData) return [];
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditData.sync_logs;
    return auditData.sync_logs.filter(
      (s) =>
        s.endpoint.toLowerCase().includes(q) ||
        s.employee_name.toLowerCase().includes(q) ||
        s.status.toLowerCase().includes(q) ||
        s.client_uuid.toLowerCase().includes(q) ||
        (s.conflict_reason || '').toLowerCase().includes(q)
    );
  }, [auditData, auditSearch]);

  const handleDeleteSingleAuditLog = async (id: number) => {
    if (!isOwner) return;
    setDeletingLogs(true);
    try {
      const token = getStoredToken();
      const res = await fetch(resolveApiUrl(`/api/v1/audit-logs/${id}`), {
        method: 'DELETE',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'X-Client-Type': getClientType(),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete audit log');
      setConfirmDeleteAuditId(null);
      setSelectedAuditIds((prev) => prev.filter((item) => item !== id));
      setAuditData((prev) => {
        if (!prev) return prev;
        const next = { ...prev, audit_logs: prev.audit_logs.filter((l) => l.id !== id) };
        void cacheSet('cache_audit_logs', next);
        return next;
      });
      onNotify(isBn ? 'অডিট লগ এন্ট্রিটি মুছে ফেলা হয়েছে।' : 'Audit log entry deleted.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDeletingLogs(false);
    }
  };

  const handleDeleteSingleSyncLog = async (id: number) => {
    if (!isOwner) return;
    setDeletingLogs(true);
    try {
      const token = getStoredToken();
      const res = await fetch(resolveApiUrl(`/api/v1/sync-logs/${id}`), {
        method: 'DELETE',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'X-Client-Type': getClientType(),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete sync log');
      setConfirmDeleteSyncId(null);
      setSelectedSyncIds((prev) => prev.filter((item) => item !== id));
      setAuditData((prev) => {
        if (!prev) return prev;
        const next = { ...prev, sync_logs: prev.sync_logs.filter((s) => s.id !== id) };
        void cacheSet('cache_audit_logs', next);
        return next;
      });
      onNotify(isBn ? 'সিঙ্ক লগ এন্ট্রিটি মুছে ফেলা হয়েছে।' : 'Sync log entry deleted.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDeletingLogs(false);
    }
  };

  const handleBulkDeleteLogs = async (target: 'audit' | 'sync', mode: 'selected' | 'all') => {
    if (!isOwner) return;
    const ids = target === 'audit' ? selectedAuditIds : selectedSyncIds;
    if (mode === 'selected' && ids.length === 0) return;
    setDeletingLogs(true);
    try {
      const token = getStoredToken();
      const res = await fetch(resolveApiUrl('/api/v1/audit-logs/bulk-delete'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'X-Client-Type': getClientType(),
        },
        body: JSON.stringify({ target, mode, ids: mode === 'selected' ? ids : undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete logs');

      if (target === 'audit') {
        setConfirmBulkAudit(null);
        const removedSet = new Set(ids);
        setSelectedAuditIds([]);
        setAuditData((prev) => {
          if (!prev) return prev;
          const next = {
            ...prev,
            audit_logs: mode === 'all' ? [] : prev.audit_logs.filter((l) => !removedSet.has(l.id)),
          };
          void cacheSet('cache_audit_logs', next);
          return next;
        });
      } else {
        setConfirmBulkSync(null);
        const removedSet = new Set(ids);
        setSelectedSyncIds([]);
        setAuditData((prev) => {
          if (!prev) return prev;
          const next = {
            ...prev,
            sync_logs: mode === 'all' ? [] : prev.sync_logs.filter((s) => !removedSet.has(s.id)),
          };
          void cacheSet('cache_audit_logs', next);
          return next;
        });
      }
      onNotify(
        isBn
          ? `${Number(data.count ?? 0)}টি লগ সফলভাবে মুছে ফেলা হয়েছে।`
          : `Deleted ${Number(data.count ?? 0)} log entry(s).`,
        'ok'
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDeletingLogs(false);
    }
  };

  const handleSaveSmsSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSms) return;
    setSavingSms(true);
    try {
      const res = await fetch(resolveApiUrl('/api/v1/sms/settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('sonagrain_jwt')}`,
          'X-Client-Type': getClientType(),
        },
        body: JSON.stringify({
          ...smsConfig,
          api_key: smsApiKeyInput.trim() || undefined,
          clear_api_key: clearSmsKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save SMS gateway settings');
      setSmsConfig(data.settings);
      setSmsApiKeyInput('');
      setClearSmsKey(false);
      onNotify(
        isBn
          ? 'অটো SMS ও মেসেজিং গেটওয়ে সেটিংস সফলভাবে সংরক্ষিত হয়েছে।'
          : 'Auto-SMS & messaging gateway settings saved.',
        'ok'
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingSms(false);
    }
  };

  const handleSendTestSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSms) return;
    setSendingTestSms(true);
    setLastTestResult(null);
    try {
      const res = await fetch(resolveApiUrl('/api/v1/sms/test'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('sonagrain_jwt')}`,
          'X-Client-Type': getClientType(),
        },
        body: JSON.stringify({
          phone: testSmsPhone.trim(),
          message: testSmsMessage.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Test SMS failed');
      setLastTestResult(data);
      onNotify(
        data.ok
          ? isBn
            ? `${data.phone} নম্বরে টেস্ট SMS পাঠানো হয়েছে।`
            : `Test SMS sent to ${data.phone}.`
          : isBn
          ? `টেস্ট SMS ব্যর্থ হয়েছে: ${data.providerResponse || ''}`
          : `Test SMS failed: ${data.providerResponse || ''}`,
        data.ok ? 'ok' : 'err'
      );
      void loadTabDetails('messaging');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSendingTestSms(false);
    }
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiMutate({
        endpoint: '/api/v1/employees',
        payload: empForm,
        module: 'Employee RBAC',
        summary: `Add ${empForm.full_name}`,
      });
      onNotify(isBn ? 'কর্মচারী অ্যাকাউন্ট তৈরি হয়েছে।' : 'Employee account created.', 'ok');
      setEmpForm({ full_name: '', email: '', phone: '', password: '', role_id: 3 });
      loadTabDetails('employees');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  };

  const openEditEmployee = (emp: {
    id: number;
    employee_code: string;
    full_name: string;
    email: string;
    phone?: string;
    role_id: number;
    role_name: string;
    role_code: string;
    is_active: number;
  }) => {
    setEditingEmployee(emp);
    setEditEmpForm({
      full_name: emp.full_name,
      email: emp.email,
      phone: emp.phone || '',
      role_id: emp.role_id,
      is_active: Boolean(emp.is_active),
      password: '',
    });
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;
    if (editEmpForm.password && editEmpForm.password.length < 6) {
      onNotify(isBn ? 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'New password must be at least 6 characters.', 'err');
      return;
    }
    setSavingEmpEdit(true);
    try {
      await apiMutate({
        endpoint: `/api/v1/employees/${editingEmployee.id}`,
        method: 'PUT',
        payload: {
          full_name: editEmpForm.full_name,
          email: editEmpForm.email,
          phone: editEmpForm.phone,
          role_id: editEmpForm.role_id,
          is_active: editEmpForm.is_active,
          password: editEmpForm.password.trim() || undefined,
        },
        module: 'Employee RBAC',
        summary: `Update ${editEmpForm.full_name}`,
      });
      onNotify(
        isBn
          ? `${editEmpForm.full_name}-এর তথ্য${editEmpForm.password ? ' ও পাসওয়ার্ড' : ''} আপডেট হয়েছে।`
          : `Updated ${editEmpForm.full_name}${editEmpForm.password ? ' and password' : ''}.`,
        'ok'
      );
      setEditingEmployee(null);
      loadTabDetails('employees');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingEmpEdit(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/v1/backups/export'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('sonagrain_jwt')}`,
          'X-Client-Type': getClientType(),
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup failed');
      const blob = new Blob([JSON.stringify(data.snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.backup_name;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(isBn ? `ব্যাকআপ ${data.backup_name} ডাউনলোড ও সংরক্ষিত হয়েছে।` : `Backup ${data.backup_name} downloaded & logged.`, 'ok');
      loadTabDetails('backup');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { tables?: Record<string, unknown[]>; snapshot?: { tables?: Record<string, unknown[]> } };
      const tables = parsed?.tables && typeof parsed.tables === 'object' ? parsed.tables : parsed?.snapshot?.tables;
      if (!tables || typeof tables !== 'object') {
        throw new Error(isBn ? 'সঠিক ব্যাকআপ JSON ফাইল নয়।' : 'Invalid backup JSON format.');
      }
      const totalRows = Object.values(tables).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
      setPendingRestore({ fileName: file.name, tables, totalRows });
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoringBackup(true);
    try {
      const res = await fetch(resolveApiUrl('/api/v1/backups/restore'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('sonagrain_jwt')}`,
          'X-Client-Type': getClientType(),
        },
        body: JSON.stringify({ tables: pendingRestore.tables }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup restore failed');
      await clearOfflineStorage();
      setPendingRestore(null);
      onNotify(
        isBn
          ? `ব্যাকআপ সফলভাবে রিস্টোর হয়েছে (${data.total_rows ?? 0}টি রেকর্ড)।`
          : `Backup restored successfully (${data.total_rows ?? 0} records).`,
        'ok'
      );
      loadTabDetails('backup');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setRestoringBackup(false);
    }
  };

  const handleClearAllData = async () => {
    if (!clearConfirmScope) return;
    setClearingData(true);
    try {
      const res = await fetch(resolveApiUrl('/api/v1/admin/clear-all-data'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('sonagrain_jwt')}`,
          'X-Client-Type': getClientType(),
        },
        body: JSON.stringify({ scope: clearConfirmScope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to clear data');
      await clearOfflineStorage();
      setClearConfirmScope(null);
      setBackups([]);
      setAuditData(null);
      onNotify(
        clearConfirmScope === 'ALL_DATA'
          ? isBn
            ? 'সব ব্যবসায়িক ডেটা, মাস্টার রেকর্ড এবং অফলাইন ক্যাশ পরিষ্কার হয়েছে।'
            : 'All business data, master records, and offline caches cleared.'
          : isBn
          ? 'সব লেনদেন, স্টক লট ও লেজার ব্যালেন্স পরিষ্কার হয়েছে।'
          : 'All transactions, stock lots, and ledger balances cleared.',
        'ok'
      );
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setClearingData(false);
    }
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp|gif|svg\+xml)$/i.test(file.type)) {
      onNotify(
        isBn
          ? 'দয়া করে PNG, JPG, WebP, GIF অথবা SVG ছবি আপলোড করুন।'
          : 'Please upload a PNG, JPG, WebP, GIF, or SVG image.',
        'err'
      );
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onNotify(
        isBn
          ? 'লোগো ফাইলের আকার ৫ মেগাবাইটের কম হতে হবে।'
          : 'Logo file must be smaller than 5 MB.',
        'err'
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) return;
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        const w = img.naturalWidth || maxDim;
        const h = img.naturalHeight || maxDim;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setCompanyForm((prev) => ({ ...prev, logo_data_url: rawDataUrl }));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressedPng = canvas.toDataURL('image/png');
        setCompanyForm((prev) => ({ ...prev, logo_data_url: compressedPng }));
      };
      img.onerror = () => {
        onNotify(
          isBn ? 'লোগো ছবিটি পড়া যায়নি। অন্য ফাইল চেষ্টা করুন।' : 'Could not decode the selected image.',
          'err'
        );
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCompanySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCompany(true);
    try {
      const res = await fetch(resolveApiUrl('/api/v1/company-settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('sonagrain_jwt')}`,
          'X-Client-Type': getClientType(),
        },
        body: JSON.stringify(companyForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update company settings');
      const saved = setActiveCompanySettings(data.company);
      onCompanyUpdated(saved);
      onNotify(
        isBn
          ? 'কোম্পানির নাম, লোগো, ঠিকানা ও প্রিন্ট হেডার সফলভাবে সংরক্ষিত হয়েছে।'
          : 'Company name, logo, address & letterhead settings saved successfully.',
        'ok'
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingCompany(false);
    }
    void loadApkStatus();
  };

  const handleApkFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      onNotify(isBn ? 'অনুগ্রহ করে একটি .apk ফাইল নির্বাচন করুন।' : 'Please select a valid .apk file.', 'err');
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      onNotify(isBn ? 'APK ফাইল ৮০ MB-এর কম হতে হবে।' : 'APK file must be smaller than 80 MB.', 'err');
      return;
    }

    setUploadingApk(true);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch(resolveApiUrl('/api/v1/admin/upload-apk'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          Authorization: `Bearer ${getStoredToken() || ''}`,
          'X-Client-Type': getClientType(),
        },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'APK upload failed');
      onNotify(
        isBn
          ? 'Android APK সফলভাবে আপলোড হয়েছে! এখন লগইন পেজ থেকে সবাই ডাউনলোড করতে পারবে।'
          : 'Android APK uploaded! Users can now download it directly from the Login page.',
        'ok'
      );
      await loadApkStatus();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setUploadingApk(false);
    }
  };

  const handleRemoveHostedApk = async () => {
    setRemovingApk(true);
    try {
      const res = await fetch(resolveApiUrl('/api/v1/admin/upload-apk'), {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${getStoredToken() || ''}`,
          'X-Client-Type': getClientType(),
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove APK');
      onNotify(isBn ? 'সার্ভারে থাকা APK ফাইল মুছে ফেলা হয়েছে।' : 'Hosted APK file removed from server.', 'ok');
      await loadApkStatus();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setRemovingApk(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
        <button
          onClick={() => setSubTab('reports')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'reports' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t('rep.tabReports')}
        </button>
        <button
          onClick={() => setSubTab('company')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'company' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          <span>{isBn ? 'কোম্পানির নাম ও ঠিকানা' : 'Company & Address'}</span>
        </button>
        <button
          onClick={() => void loadTabDetails('messaging')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'messaging' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>{isBn ? 'অটো SMS ও মেসেজিং' : 'Auto SMS & Messaging'}</span>
        </button>
        <button
          onClick={() => loadTabDetails('employees')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'employees' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t('rep.tabEmployees')}
        </button>
        <button
          onClick={() => loadTabDetails('audit')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'audit' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t('rep.tabAudit')}
        </button>
        <button
          onClick={() => loadTabDetails('backup')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'backup' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t('rep.tabBackup')}
        </button>
      </div>

      {subTab === 'reports' && (
        <div className="space-y-4">
          {/* Date Range Filter & Master Excel Export Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                <span>{t('rep.filterDate')}</span>
              </span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
              />
              <span className="text-slate-400">{t('rep.to')}</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
              />
              {(dateFrom || dateTo) && (
                <button
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('rep.clearFilter')}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => exportAllReportsWorkbook(reportDataset, 'en')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{t('rep.masterEn')}</span>
              </button>
              <button
                onClick={() => exportAllReportsWorkbook(reportDataset, 'bn')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{t('rep.masterBn')}</span>
              </button>
            </div>
          </div>

          {/* 10 Bilingual Business Reports */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {([1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const).map((id) => (
              <div
                key={id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <h4 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                    {t(`rep.r${id}Title`)}
                  </h4>
                  <p className="text-xs text-slate-500 mt-1">{t(`rep.r${id}Desc`)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    onClick={() => exportIndividualReport(id, 'pdf', 'en', reportDataset)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    <span>{t('rep.pdfEn')}</span>
                  </button>
                  <button
                    onClick={() => exportIndividualReport(id, 'pdf', 'bn', reportDataset)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium"
                  >
                    <FileText className="w-3.5 h-3.5 text-amber-600" />
                    <span>{t('rep.pdfBn')}</span>
                  </button>
                  <button
                    onClick={() => exportIndividualReport(id, 'excel', 'en', reportDataset)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{t('rep.excelEn')}</span>
                  </button>
                  <button
                    onClick={() => exportIndividualReport(id, 'excel', 'bn', reportDataset)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{t('rep.excelBn')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'company' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleSaveCompanySettings}
            className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-display font-semibold flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-amber-600" />
                  <span>{isBn ? 'মিল / কোম্পানির নাম, ঠিকানা ও প্রিন্ট সেটিংস' : 'Mill / Company Name, Address & Stationery Settings'}</span>
                </h3>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="w-16 h-16 rounded-xl border border-slate-300 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden shrink-0">
                {companyForm.logo_data_url ? (
                  <img
                    src={companyForm.logo_data_url}
                    alt={companyForm.company_name_en || 'Company Logo'}
                    className="w-full h-full object-contain p-1"
                  />
                ) : (
                  <span className="font-display font-bold text-base text-slate-900">
                    {companyForm.short_code || 'SG'}
                  </span>
                )}
              </div>
              <div className="flex-1 min-w-[200px] space-y-1.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {isBn ? 'কোম্পানির লোগো (প্রিন্ট, PDF, লগইন ও সাইডবার)' : 'Company Logo (Reports, Invoices, Login & Sidebar)'}
                </div>
                <p className="text-[11px] text-slate-500">
                  {isBn
                    ? 'PNG, JPG, WebP বা SVG ফাইল আপলোড করুন। আপলোড করলে সব রিপোর্ট ও চালানের উপরে লোগো দেখাবে।'
                    : 'Upload PNG, JPG, WebP, or SVG. Automatically resized for crisp PDF letterheads & QR labels.'}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-medium cursor-pointer hover:opacity-95">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isBn ? (companyForm.logo_data_url ? 'লোগো পরিবর্তন' : 'লোগো আপলোড করুন') : (companyForm.logo_data_url ? 'Change Logo' : 'Upload Logo')}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                      onChange={handleLogoFileChange}
                      className="hidden"
                      disabled={currentUser.role_code !== 'OWNER' && currentUser.role_code !== 'MANAGER'}
                    />
                  </label>
                  {companyForm.logo_data_url && (
                    <button
                      type="button"
                      onClick={() => setCompanyForm((prev) => ({ ...prev, logo_data_url: '' }))}
                      disabled={currentUser.role_code !== 'OWNER' && currentUser.role_code !== 'MANAGER'}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isBn ? 'লোগো মুছুন' : 'Remove'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'কোম্পানির নাম (ইংরেজি) *' : 'Company Name (English) *'}
                </label>
                <input
                  type="text"
                  required
                  value={companyForm.company_name_en}
                  onChange={(e) => setCompanyForm({ ...companyForm, company_name_en: e.target.value })}
                  placeholder="Company name"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'কোম্পানির নাম (বাংলা) *' : 'Company Name (Bangla) *'}
                </label>
                <input
                  type="text"
                  required
                  value={companyForm.company_name_bn}
                  onChange={(e) => setCompanyForm({ ...companyForm, company_name_bn: e.target.value })}
                  placeholder="কোম্পানির নাম"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'সংক্ষিপ্ত কোড / মনোগ্রাম' : 'Short Monogram (2-3 chars)'}
                </label>
                <input
                  type="text"
                  maxLength={4}
                  value={companyForm.short_code}
                  onChange={(e) => setCompanyForm({ ...companyForm, short_code: e.target.value.toUpperCase() })}
                  placeholder="SG"
                  className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'ঠিকানা (ইংরেজি)' : 'Mill / Office Address (English)'}
                </label>
                <textarea
                  rows={2}
                  value={companyForm.address_en}
                  onChange={(e) => setCompanyForm({ ...companyForm, address_en: e.target.value })}
                  placeholder="Plot 14, BSCIC Industrial Estate, Bogura-5800, Bangladesh"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'ঠিকানা (বাংলা)' : 'Mill / Office Address (Bangla)'}
                </label>
                <textarea
                  rows={2}
                  value={companyForm.address_bn}
                  onChange={(e) => setCompanyForm({ ...companyForm, address_bn: e.target.value })}
                  placeholder="প্লট ১৪, বিসিক শিল্প নগরী, বগুড়া-৫৮০০, বাংলাদেশ"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">{isBn ? 'মোবাইল / ফোন' : 'Phone / Mobile'}</label>
                <input
                  type="text"
                  value={companyForm.phone}
                  onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
                  placeholder="+880 1711-000000"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{isBn ? 'ইমেইল' : 'Email'}</label>
                <input
                  type="email"
                  value={companyForm.email}
                  onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                  placeholder="info@company.com"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'BIN / ভ্যাট / ট্রেড লাইসেন্স নং' : 'BIN / VAT / Trade License'}
                </label>
                <input
                  type="text"
                  value={companyForm.tax_id}
                  onChange={(e) => setCompanyForm({ ...companyForm, tax_id: e.target.value })}
                  placeholder="BIN: 001234567-0101"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'স্লোগান / উপশিরোনাম (ইংরেজি)' : 'Header Tagline (English)'}
                </label>
                <input
                  type="text"
                  value={companyForm.tagline_en}
                  onChange={(e) => setCompanyForm({ ...companyForm, tagline_en: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isBn ? 'স্লোগান / উপশিরোনাম (বাংলা)' : 'Header Tagline (Bangla)'}
                </label>
                <input
                  type="text"
                  value={companyForm.tagline_bn}
                  onChange={(e) => setCompanyForm({ ...companyForm, tagline_bn: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {isBn
                  ? 'Android APK এক্সটার্নাল ডাউনলোড লিংক (ঐচ্ছিক — GitHub Release / Google Drive / Play Store)'
                  : 'Android APK External Download URL (Optional — GitHub Release / Drive / Play Store)'}
              </label>
              <input
                type="url"
                value={companyForm.apk_download_url || ''}
                onChange={(e) => setCompanyForm({ ...companyForm, apk_download_url: e.target.value })}
                placeholder="https://github.com/mpsmukulroy10/msr/releases/latest/download/Maya-Special-Rice.apk"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {isBn
                  ? 'ডান পাশের প্যানেল থেকে সরাসরি .apk ফাইল আপলোড করলে বা এখানে লিংক সেভ করলে লগইন পেজে APK ডাউনলোড বাটন সক্রিয় হবে।'
                  : 'Upload an .apk file in the right panel or paste a direct download URL here to enable 1-click APK downloads on the Login screen.'}
              </p>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">
                {currentUser.role_code === 'OWNER' || currentUser.role_code === 'MANAGER'
                  ? isBn
                    ? 'মুদ্রা: বাংলাদেশী টাকা (৳ BDT)'
                    : 'Currency: Bangladeshi Taka (৳ BDT)'
                  : isBn
                  ? 'শুধুমাত্র মিল মালিক বা ম্যানেজার পরিবর্তন করতে পারবেন।'
                  : 'Only Mill Owner or Manager can update company details.'}
              </div>
              <button
                type="submit"
                disabled={savingCompany || (currentUser.role_code !== 'OWNER' && currentUser.role_code !== 'MANAGER')}
                className="flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{savingCompany ? t('common.saving') : isBn ? 'কোম্পানির তথ্য সংরক্ষণ করুন' : 'Save Company Profile'}</span>
              </button>
            </div>
          </form>

          {/* Live Invoice & Challan Header Preview */}
          <div className="space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {isBn ? 'লাইভ চালান ও ভাউচার প্রিভিউ' : 'Live Challan & Voucher Letterhead Preview'}
              </div>

              {/* Bangla Preview */}
              <div className="rounded-lg bg-slate-900 text-white p-4 border-t-4 border-amber-500 space-y-1.5">
                <div className="flex items-center gap-3">
                  {companyForm.logo_data_url ? (
                    <img
                      src={companyForm.logo_data_url}
                      alt={companyForm.company_name_bn || 'Logo'}
                      className="w-9 h-9 rounded-md bg-white object-contain p-0.5 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-md bg-amber-600 flex items-center justify-center font-mono font-bold text-sm shrink-0">
                      {companyForm.short_code || 'SG'}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm truncate">
                      {companyForm.company_name_bn || companyForm.company_name_en}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate">{companyForm.tagline_bn}</div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-800 break-words">
                  {[companyForm.address_bn, companyForm.phone, companyForm.tax_id].filter(Boolean).join(' | ')}
                </div>
              </div>

              {/* English Preview */}
              <div className="rounded-lg bg-slate-900 text-white p-4 border-t-4 border-emerald-500 space-y-1.5">
                <div className="flex items-center gap-3">
                  {companyForm.logo_data_url ? (
                    <img
                      src={companyForm.logo_data_url}
                      alt={companyForm.company_name_en || 'Logo'}
                      className="w-9 h-9 rounded-md bg-white object-contain p-0.5 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-md bg-emerald-600 flex items-center justify-center font-mono font-bold text-sm shrink-0">
                      {companyForm.short_code || 'SG'}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm uppercase truncate">
                      {companyForm.company_name_en || companyForm.company_name_bn}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate">{companyForm.tagline_en}</div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-800 break-words">
                  {[companyForm.address_en, companyForm.phone, companyForm.tax_id].filter(Boolean).join(' | ')}
                </div>
              </div>
            </div>

            {/* Android APK Hosting & Login Page Download Control */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <Smartphone className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{isBn ? 'Android App (.apk) হোস্টিং' : 'Android App (.apk) Hosting'}</span>
                </div>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    apkStatus?.available
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                  }`}
                >
                  {apkStatus?.source === 'server_file'
                    ? isBn
                      ? 'সার্ভারে আপলোডকৃত'
                      : 'Hosted on Server'
                    : apkStatus?.source === 'external_url'
                    ? isBn
                      ? 'লিংক সক্রিয়'
                      : 'URL Linked'
                    : isBn
                    ? 'আপলোড বাকি'
                    : 'Not Uploaded'}
                </span>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {isBn
                  ? 'GitHub Actions বা Android Studio থেকে তৈরি Maya-Special-Rice.apk ফাইলটি এখানে আপলোড করলে লগইন পেজ থেকেই কর্মচারীরা সরাসরি ডাউনলোড করতে পারবে।'
                  : 'Upload the compiled .apk build from GitHub Actions or Android Studio so staff can download it directly from the Login page.'}
              </p>

              {apkStatus?.source === 'server_file' && apkStatus.file_size_bytes && (
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span>Maya-Special-Rice.apk</span>
                  <span>{(apkStatus.file_size_bytes / (1024 * 1024)).toFixed(2)} MB</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingApk
                      ? isBn
                        ? 'আপলোড হচ্ছে...'
                        : 'Uploading...'
                      : apkStatus?.source === 'server_file'
                      ? isBn
                        ? 'নতুন .apk আপলোড'
                        : 'Replace .apk'
                      : isBn
                      ? '.apk ফাইল আপলোড'
                      : 'Upload .apk File'}
                  </span>
                  <input
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    onChange={(e) => void handleApkFileUpload(e)}
                    disabled={uploadingApk || (currentUser.role_code !== 'OWNER' && currentUser.role_code !== 'MANAGER')}
                    className="hidden"
                  />
                </label>

                {apkStatus?.available && apkStatus.download_url && (
                  <a
                    href={apkStatus.download_url.startsWith('/') ? resolveApiUrl(apkStatus.download_url) : apkStatus.download_url}
                    download={apkStatus.source === 'server_file' ? 'Maya-Special-Rice.apk' : undefined}
                    target={apkStatus.source === 'external_url' ? '_blank' : undefined}
                    rel={apkStatus.source === 'external_url' ? 'noopener noreferrer' : undefined}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ডাউনলোড টেস্ট' : 'Test Download'}</span>
                  </a>
                )}

                {apkStatus?.source === 'server_file' && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveHostedApk()}
                    disabled={removingApk || (currentUser.role_code !== 'OWNER' && currentUser.role_code !== 'MANAGER')}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isBn ? 'মুছুন' : 'Remove'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'messaging' && (
        <div className="space-y-6">
          {!canManageSms ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-xs text-slate-500">
              {isBn
                ? 'শুধুমাত্র মিল মালিক বা ম্যানেজার অটো SMS গেটওয়ে সেটিংস দেখতে ও পরিবর্তন করতে পারবেন।'
                : 'Only Mill Owner or Manager can configure Auto-SMS gateway settings.'}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <form
                  onSubmit={handleSaveSmsSettings}
                  className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                    <div>
                      <h3 className="text-sm font-display font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                        <MessageSquare className="w-4 h-4 text-emerald-600" />
                        <span>{isBn ? 'অটো SMS গেটওয়ে ও কাস্টমার মেসেজ সেটিংস' : 'Auto-SMS Gateway & Customer Notification Settings'}</span>
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {isBn
                          ? 'ধান ক্রয় সংরক্ষণের সাথে সাথেই কাস্টমার/সাপ্লায়ারের মোবাইলে অটো রসিদ SMS পাঠাতে বাংলাদেশী SMS গেটওয়ে অথবা HTTPS Webhook যুক্ত করুন।'
                          : 'Connect a Bangladesh SMS gateway or HTTPS Webhook so customers/suppliers automatically receive purchase receipts via SMS.'}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        smsConfig.enabled && smsConfig.provider !== 'NONE'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {smsConfig.enabled && smsConfig.provider !== 'NONE'
                        ? isBn
                          ? `চালু (${smsConfig.provider})`
                          : `Active (${smsConfig.provider})`
                        : isBn
                        ? 'গেটওয়ে বন্ধ'
                        : 'Disabled'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-medium mb-1">{isBn ? 'SMS গেটওয়ে প্রোভাইডার' : 'SMS Gateway Provider'}</label>
                      <select
                        value={smsConfig.provider}
                        onChange={(e) => {
                          const nextProvider = e.target.value as SmsProviderType;
                          setSmsConfig((prev) => ({
                            ...prev,
                            provider: nextProvider,
                            enabled: nextProvider === 'NONE' ? false : prev.enabled,
                          }));
                        }}
                        className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="NONE">{isBn ? 'বন্ধ (শুধু WhatsApp / ফোন SMS ব্যবহার)' : 'Disabled (Use WhatsApp / Phone SMS App)'}</option>
                        <option value="BULKSMSBD">BulkSMSBD (bulksmsbd.net)</option>
                        <option value="SMSNETBD">SMS.net.bd (api.sms.net.bd)</option>
                        <option value="SSLWIRELESS">SSL Wireless (smsplus.sslwireless.com)</option>
                        <option value="WEBHOOK">{isBn ? 'কাস্টম HTTPS Webhook / WhatsApp API' : 'Custom HTTPS Webhook / WhatsApp Bridge'}</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium mb-1">{isBn ? 'অটো মেসেজের ভাষা' : 'Auto Message Language'}</label>
                      <select
                        value={smsConfig.lang_mode}
                        onChange={(e) => setSmsConfig((prev) => ({ ...prev, lang_mode: e.target.value === 'en' ? 'en' : 'bn' }))}
                        className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="bn">{isBn ? 'বাংলা (সাজানো রসিদ বার্তা)' : 'Bangla (Default)'}</option>
                        <option value="en">English</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-medium mb-1">{isBn ? 'Sender ID / Masking / SID' : 'Sender ID / Masking / SID'}</label>
                      <input
                        type="text"
                        value={smsConfig.sender_id}
                        onChange={(e) => setSmsConfig((prev) => ({ ...prev, sender_id: e.target.value }))}
                        placeholder="e.g. 8809617612345 or MILLNAME"
                        className="w-full px-3 py-2.5 min-h-[42px] font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block font-medium">
                          {smsConfig.provider === 'WEBHOOK'
                            ? isBn
                              ? 'Bearer Token / Secret (ঐচ্ছিক)'
                              : 'Bearer Token / Secret (Optional)'
                            : isBn
                            ? 'Gateway API Key / Token'
                            : 'Gateway API Key / Token'}
                        </label>
                        {smsConfig.has_api_key && !clearSmsKey && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            <KeyRound className="w-3 h-3" /> {isBn ? 'কী সংরক্ষিত আছে' : 'Saved'}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={smsApiKeyInput}
                          onChange={(e) => {
                            setSmsApiKeyInput(e.target.value);
                            if (e.target.value) setClearSmsKey(false);
                          }}
                          placeholder={
                            smsConfig.has_api_key && !clearSmsKey
                              ? isBn
                                ? 'পরিবর্তন না করলে খালি রাখুন'
                                : 'Leave blank to keep existing key'
                              : isBn
                              ? 'আপনার API Key লিখুন'
                              : 'Paste your API Key / Token'
                          }
                          className="flex-1 px-3 py-2.5 min-h-[42px] font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        {smsConfig.has_api_key && (
                          <button
                            type="button"
                            onClick={() => {
                              setClearSmsKey((v) => !v);
                              setSmsApiKeyInput('');
                            }}
                            className={`px-2.5 rounded-lg border text-[11px] font-medium ${
                              clearSmsKey
                                ? 'border-red-500 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {clearSmsKey ? (isBn ? 'বাতিল' : 'Undo') : isBn ? 'মুছুন' : 'Clear'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {smsConfig.provider === 'WEBHOOK' && (
                    <div>
                      <label className="block font-medium mb-1">{isBn ? 'HTTPS Webhook URL *' : 'HTTPS Webhook URL *'}</label>
                      <input
                        type="url"
                        required
                        value={smsConfig.webhook_url}
                        onChange={(e) => setSmsConfig((prev) => ({ ...prev, webhook_url: e.target.value }))}
                        placeholder="https://hooks.example.com/send-sms"
                        className="w-full px-3 py-2.5 min-h-[42px] font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <label className="flex items-center gap-2 cursor-pointer select-none font-medium">
                      <input
                        type="checkbox"
                        disabled={smsConfig.provider === 'NONE'}
                        checked={smsConfig.enabled && smsConfig.provider !== 'NONE'}
                        onChange={(e) => setSmsConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500 disabled:opacity-40"
                      />
                      <span>{isBn ? 'অটো SMS গেটওয়ে চালু করুন' : 'Enable Auto-SMS Gateway'}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none font-medium">
                      <input
                        type="checkbox"
                        checked={smsConfig.auto_on_paddy_purchase}
                        onChange={(e) => setSmsConfig((prev) => ({ ...prev, auto_on_paddy_purchase: e.target.checked }))}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      <span>{isBn ? 'ধান ক্রয়ে সাথে সাথে SMS' : 'Auto-send on Paddy Purchase'}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none font-medium">
                      <input
                        type="checkbox"
                        checked={smsConfig.auto_on_paddy_price}
                        onChange={(e) => setSmsConfig((prev) => ({ ...prev, auto_on_paddy_price: e.target.checked }))}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      <span>{isBn ? 'দর নির্ধারণেও SMS' : 'Auto-send on Rate Pricing'}</span>
                    </label>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="block font-medium">
                        {isBn ? 'কাস্টম মেসেজ টেমপ্লেট (ঐচ্ছিক — খালি রাখলে ডিফল্ট রসিদ যাবে)' : 'Custom SMS Template (Optional)'}
                      </label>
                      {smsConfig.message_template && (
                        <button
                          type="button"
                          onClick={() => setSmsConfig((prev) => ({ ...prev, message_template: '' }))}
                          className="text-[11px] text-amber-600 hover:underline"
                        >
                          {isBn ? 'ডিফল্টে ফিরুন' : 'Reset to Default'}
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={3}
                      value={smsConfig.message_template}
                      onChange={(e) => setSmsConfig((prev) => ({ ...prev, message_template: e.target.value }))}
                      placeholder={
                        isBn
                          ? '{company}: প্রিয় {party}, আপনার ধান ক্রয় #{purchase_no} সম্পন্ন। জাত: {variety}, বস্তা: {bags}টি, ওজন: {payment_kg} কেজি, বিল: ৳{total}, জমা: ৳{paid}, বাকি: ৳{due}।'
                          : '{company}: Dear {party}, purchase #{purchase_no} ({variety}, {bags} bags, {payment_kg} kg) Total BDT {total}, Paid {paid}, Due {due}.'
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 leading-relaxed"
                    />
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {['{company}', '{party}', '{purchase_no}', '{variety}', '{bags}', '{received_kg}', '{payment_kg}', '{total}', '{paid}', '{due}', '{date}'].map((tok) => (
                        <button
                          key={tok}
                          type="button"
                          onClick={() =>
                            setSmsConfig((prev) => ({
                              ...prev,
                              message_template: prev.message_template ? `${prev.message_template} ${tok}` : tok,
                            }))
                          }
                          className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-amber-100 dark:hover:bg-amber-900/40 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                        >
                          +{tok}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="submit"
                      disabled={savingSms}
                      className="flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{savingSms ? t('common.saving') : isBn ? 'SMS সেটিংস সংরক্ষণ করুন' : 'Save SMS Settings'}</span>
                    </button>
                  </div>
                </form>

                {/* Right Column: Test SMS Sender & Guidance */}
                <div className="space-y-4">
                  <form
                    onSubmit={handleSendTestSms}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
                  >
                    <h4 className="text-sm font-display font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                      <Send className="w-4 h-4 text-amber-600" />
                      <span>{isBn ? 'টেস্ট SMS পাঠিয়ে যাচাই করুন' : 'Send Test SMS'}</span>
                    </h4>
                    <div>
                      <label className="block font-medium mb-1">{isBn ? 'প্রাপকের মোবাইল নম্বর *' : 'Test Mobile Number *'}</label>
                      <input
                        type="text"
                        required
                        value={testSmsPhone}
                        onChange={(e) => setTestSmsPhone(e.target.value)}
                        placeholder="017XXXXXXXX"
                        className="w-full px-3 py-2 min-h-[40px] font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">{isBn ? 'টেস্ট মেসেজ (ঐচ্ছিক)' : 'Custom Test Message (Optional)'}</label>
                      <textarea
                        rows={2}
                        value={testSmsMessage}
                        onChange={(e) => setTestSmsMessage(e.target.value)}
                        placeholder={isBn ? 'খালি রাখলে ডিফল্ট টেস্ট বার্তা যাবে' : 'Leave blank for default test message'}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={sendingTestSms || !smsConfig.enabled || smsConfig.provider === 'NONE'}
                      className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{sendingTestSms ? (isBn ? 'পাঠানো হচ্ছে...' : 'Sending...') : isBn ? 'টেস্ট SMS পাঠান' : 'Send Test SMS'}</span>
                    </button>
                    {lastTestResult && (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] ${
                          lastTestResult.ok
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300'
                            : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/30 dark:border-red-900 dark:text-red-300'
                        }`}
                      >
                        <div className="font-semibold">
                          {lastTestResult.status} ({lastTestResult.phone})
                        </div>
                        {lastTestResult.providerResponse && (
                          <div className="mt-0.5 break-all font-mono text-[10px]">{lastTestResult.providerResponse}</div>
                        )}
                      </div>
                    )}
                  </form>

                  <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-xl p-4 text-[11px] text-slate-700 dark:text-slate-300 space-y-1.5">
                    <div className="font-semibold text-amber-900 dark:text-amber-300">
                      {isBn ? 'কিভাবে অটো মেসেজ কাজ করে?' : 'How Auto-Messaging Works'}
                    </div>
                    <p>
                      {isBn
                        ? '১. গেটওয়ে সক্রিয় থাকলে: ধান ক্রয় সেভ করার সাথে সাথে সার্ভার থেকে সরাসরি কাস্টমারের মোবাইলে অটো SMS চলে যাবে।'
                        : '1. With Gateway enabled: saving a paddy purchase automatically dispatches an SMS from the server.'}
                    </p>
                    <p>
                      {isBn
                        ? '২. গেটওয়ে ছাড়াও: ক্রয়ের পর পরই স্ক্রিনে WhatsApp ও ফোন SMS বাটন ভেসে উঠবে যাতে ১ ক্লিকেই রসিদ পাঠানো যায়।'
                        : '2. Zero-config mode: right after purchase, 1-click WhatsApp and native Phone SMS buttons appear.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* SMS Delivery Logs */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {isBn ? 'সাম্প্রতিক SMS ও মেসেজ ডেলিভারি লগ' : 'Recent SMS & Messaging Delivery Logs'}
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadTabDetails('messaging')}
                    disabled={loadingSms}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingSms ? 'animate-spin' : ''}`} />
                    <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <th className="text-left px-4 py-2.5 font-medium">{isBn ? 'সময় ও রসিদ' : 'Time & Ref'}</th>
                        <th className="text-left px-4 py-2.5 font-medium">{isBn ? 'কাস্টমার / মোবাইল' : 'Party & Phone'}</th>
                        <th className="text-left px-4 py-2.5 font-medium">{isBn ? 'মাধ্যম' : 'Channel'}</th>
                        <th className="text-left px-4 py-2.5 font-medium">{isBn ? 'অবস্থা' : 'Status'}</th>
                        <th className="text-left px-4 py-2.5 font-medium">{isBn ? 'মেসেজ ও রেসপন্স' : 'Message & Gateway Response'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {smsLogs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                            {isBn ? 'এখনও কোনো SMS বা মেসেজ পাঠানো হয়নি।' : 'No SMS or customer messages dispatched yet.'}
                          </td>
                        </tr>
                      ) : (
                        smsLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <div className="font-mono font-medium text-slate-900 dark:text-white">{log.entity_code}</div>
                              <div className="text-[10px] text-slate-500 font-mono">{String(log.created_at || '').slice(0, 19).replace('T', ' ')}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="font-medium text-slate-800 dark:text-slate-200">{log.party_name || '-'}</div>
                              <div className="text-[11px] font-mono text-slate-500">{log.phone || '—'}</div>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px]">{log.provider}</td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  log.status === 'SENT' || log.status === 'MANUAL_WHATSAPP' || log.status === 'MANUAL_SMS'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : log.status === 'FAILED'
                                    ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                }`}
                              >
                                {log.status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 max-w-md">
                              <div className="text-[11px] text-slate-700 dark:text-slate-300 line-clamp-2">{log.message_body}</div>
                              {log.provider_response && (
                                <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">{log.provider_response}</div>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {subTab === 'employees' && (
        <div className="space-y-4">
          {currentUser.role_code === 'OWNER' && employeesData && (
            <form
              onSubmit={handleAddEmployee}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-medium mb-1">{t('adm.fullName')}</label>
                <input
                  type="text"
                  required
                  value={empForm.full_name}
                  onChange={(e) => setEmpForm({ ...empForm, full_name: e.target.value })}
                  className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('party.email')}</label>
                <input
                  type="email"
                  required
                  value={empForm.email}
                  onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
                  className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('party.phone')}</label>
                <input
                  type="text"
                  value={empForm.phone}
                  onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                  className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('login.password')}</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={empForm.password}
                  onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })}
                  className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('adm.role')}</label>
                <select
                  value={empForm.role_id}
                  onChange={(e) => setEmpForm({ ...empForm, role_id: Number(e.target.value) })}
                  className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {employeesData.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="min-h-[42px] flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg bg-amber-600 text-white text-xs font-medium whitespace-nowrap shrink-0">
                <Plus className="w-3.5 h-3.5" /> {t('adm.addEmployee')}
              </button>
            </form>
          )}

          {employeesData && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs font-semibold">
                <Users className="w-4 h-4 text-slate-500" />
                <span>{t('adm.empAccounts')}</span>
              </div>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {employeesData.employees.map((emp) => (
                  <div key={emp.id} className="p-4 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{emp.full_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{emp.employee_code} · {emp.email}</div>
                      </div>
                      <span className={`font-mono text-[11px] font-medium ${emp.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}>
                        {emp.is_active ? t('common.active') : t('common.inactive')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-slate-600 dark:text-slate-300">{emp.role_name}</span>
                      {currentUser.role_code === 'OWNER' && (
                        <button
                          type="button"
                          onClick={() => openEditEmployee(emp)}
                          className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{isBn ? 'এডিট / পাসওয়ার্ড' : 'Edit / Password'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <th className="text-left px-4 py-3 font-medium">{t('party.code')}</th>
                      <th className="text-left px-4 py-3 font-medium">{t('adm.fullName')}</th>
                      <th className="text-left px-4 py-3 font-medium">{t('party.email')}</th>
                      <th className="text-left px-4 py-3 font-medium">{t('adm.role')}</th>
                      <th className="text-left px-4 py-3 font-medium">{t('common.status')}</th>
                      {currentUser.role_code === 'OWNER' && (
                        <th className="text-right px-4 py-3 font-medium">{t('common.actions')}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {employeesData.employees.map((emp) => (
                      <tr key={emp.id}>
                        <td className="px-4 py-3 font-mono font-medium">{emp.employee_code}</td>
                        <td className="px-4 py-3 font-medium">{emp.full_name}</td>
                        <td className="px-4 py-3 font-mono text-slate-500">{emp.email}</td>
                        <td className="px-4 py-3">{emp.role_name}</td>
                        <td className={`px-4 py-3 font-mono ${emp.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}>
                          {emp.is_active ? t('common.active') : t('common.inactive')}
                        </td>
                        {currentUser.role_code === 'OWNER' && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openEditEmployee(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{isBn ? 'এডিট / পাসওয়ার্ড' : 'Edit / Password'}</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder={isBn ? 'অডিট বা সিঙ্ক লগ খুঁজুন (নাম, অ্যাকশন, UUID)...' : 'Search audit or sync logs (action, staff, UUID)...'}
                className="w-full pl-9 pr-3 py-2 min-h-[40px] text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex items-center gap-2">
              {isOwner && (
                <span className="text-[11px] text-slate-500 hidden sm:inline">
                  {isBn
                    ? 'অ্যাডমিন হিসেবে ভুল অডিট বা কনফ্লিক্ট সিঙ্ক লগ মুছে ঠিক করতে পারবেন'
                    : 'As Admin, select or delete mistaken audit/sync log entries'}
                </span>
              )}
              <button
                type="button"
                onClick={() => void loadTabDetails('audit')}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          {!auditData ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {[1, 2].map((sk) => (
                <div key={sk} className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Audit Trail Panel */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {isOwner && filteredAuditLogs.length > 0 && (
                      <input
                        type="checkbox"
                        checked={
                          filteredAuditLogs.length > 0 &&
                          filteredAuditLogs.every((l) => selectedAuditIds.includes(l.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedAuditIds(filteredAuditLogs.map((l) => l.id));
                          } else {
                            setSelectedAuditIds([]);
                          }
                        }}
                        aria-label={isBn ? 'সব অডিট লগ সিলেক্ট করুন' : 'Select all audit logs'}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                    )}
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{t('adm.auditTrail')}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                      {filteredAuditLogs.length}
                    </span>
                  </div>

                  {isOwner && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {selectedAuditIds.length > 0 && (
                        confirmBulkAudit === 'selected' ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingLogs}
                              onClick={() => void handleBulkDeleteLogs('audit', 'selected')}
                              className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                            >
                              {isBn ? `নিশ্চিত (${selectedAuditIds.length})` : `Confirm (${selectedAuditIds.length})`}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmBulkAudit(null)}
                              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700"
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmBulkAudit('selected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-medium whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{isBn ? `নির্বাচিত মুছুন (${selectedAuditIds.length})` : `Delete (${selectedAuditIds.length})`}</span>
                          </button>
                        )
                      )}

                      {auditData.audit_logs.length > 0 && (
                        confirmBulkAudit === 'all' ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingLogs}
                              onClick={() => void handleBulkDeleteLogs('audit', 'all')}
                              className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                            >
                              {isBn ? 'সব মুছে ফেলুন' : 'Confirm Clear All'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmBulkAudit(null)}
                              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700"
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmBulkAudit('all')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/20 text-slate-600 dark:text-slate-300 hover:text-red-700 whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{isBn ? 'সব মুছুন' : 'Clear All'}</span>
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[500px] overflow-y-auto">
                  {filteredAuditLogs.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      {isBn ? 'কোনো অডিট লগ পাওয়া যায়নি।' : 'No audit logs found.'}
                    </div>
                  ) : (
                    filteredAuditLogs.map((log) => {
                      const isConfirming = confirmDeleteAuditId === log.id;
                      const isChecked = selectedAuditIds.includes(log.id);
                      return (
                        <div key={log.id} className="p-3.5 text-xs space-y-1.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              {isOwner && (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    setSelectedAuditIds((prev) =>
                                      e.target.checked ? [...prev, log.id] : prev.filter((x) => x !== log.id)
                                    );
                                  }}
                                  className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                                />
                              )}
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-slate-900 dark:text-white break-all">{log.action}</span>
                                <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                                  {log.employee_name} · {log.entity_type} ({log.entity_id})
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-[11px] text-slate-500">{log.created_at}</span>
                              {isOwner && (
                                isConfirming ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={deletingLogs}
                                      onClick={() => void handleDeleteSingleAuditLog(log.id)}
                                      className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold disabled:opacity-50"
                                    >
                                      {isBn ? 'মুছুন' : 'Delete'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteAuditId(null)}
                                      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[10px]"
                                    >
                                      {isBn ? 'না' : 'No'}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteAuditId(log.id)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                    title={isBn ? 'এই অডিট লগ মুছুন' : 'Delete this audit log'}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                          {log.after_json && (
                            <pre className="text-[11px] font-mono bg-slate-50 dark:bg-slate-950 p-2 rounded overflow-x-auto text-slate-600 dark:text-slate-400">
                              {log.after_json}
                            </pre>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Sync Logs Panel */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {isOwner && filteredSyncLogs.length > 0 && (
                      <input
                        type="checkbox"
                        checked={
                          filteredSyncLogs.length > 0 &&
                          filteredSyncLogs.every((s) => selectedSyncIds.includes(s.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedSyncIds(filteredSyncLogs.map((s) => s.id));
                          } else {
                            setSelectedSyncIds([]);
                          }
                        }}
                        aria-label={isBn ? 'সব সিঙ্ক লগ সিলেক্ট করুন' : 'Select all sync logs'}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                    )}
                    <span>{t('adm.syncLog')}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                      {filteredSyncLogs.length}
                    </span>
                  </div>

                  {isOwner && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {selectedSyncIds.length > 0 && (
                        confirmBulkSync === 'selected' ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingLogs}
                              onClick={() => void handleBulkDeleteLogs('sync', 'selected')}
                              className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                            >
                              {isBn ? `নিশ্চিত (${selectedSyncIds.length})` : `Confirm (${selectedSyncIds.length})`}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmBulkSync(null)}
                              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700"
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmBulkSync('selected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-medium whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{isBn ? `নির্বাচিত মুছুন (${selectedSyncIds.length})` : `Delete (${selectedSyncIds.length})`}</span>
                          </button>
                        )
                      )}

                      {auditData.sync_logs.length > 0 && (
                        confirmBulkSync === 'all' ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingLogs}
                              onClick={() => void handleBulkDeleteLogs('sync', 'all')}
                              className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
                            >
                              {isBn ? 'সব মুছে ফেলুন' : 'Confirm Clear All'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmBulkSync(null)}
                              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700"
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmBulkSync('all')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/20 text-slate-600 dark:text-slate-300 hover:text-red-700 whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{isBn ? 'সব মুছুন' : 'Clear All'}</span>
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[500px] overflow-y-auto">
                  {filteredSyncLogs.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">{t('adm.noSync')}</div>
                  ) : (
                    filteredSyncLogs.map((s) => {
                      const isConfirming = confirmDeleteSyncId === s.id;
                      const isChecked = selectedSyncIds.includes(s.id);
                      return (
                        <div key={s.id} className="p-3.5 text-xs space-y-1 hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              {isOwner && (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    setSelectedSyncIds((prev) =>
                                      e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)
                                    );
                                  }}
                                  className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                                />
                              )}
                              <div className="min-w-0">
                                <span className="font-mono font-medium break-all">{s.endpoint}</span>
                                <div className="text-slate-500 font-mono text-[11px] mt-0.5">
                                  {s.client_type} · {s.employee_name} · UUID {s.client_uuid.slice(0, 12)}...
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={
                                  s.status === 'CONFLICT' || s.status === 'FAILED'
                                    ? 'text-red-600 dark:text-red-400 font-mono font-semibold'
                                    : 'text-emerald-700 dark:text-emerald-400 font-mono font-semibold'
                                }
                              >
                                {s.status}
                              </span>
                              {isOwner && (
                                isConfirming ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={deletingLogs}
                                      onClick={() => void handleDeleteSingleSyncLog(s.id)}
                                      className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold disabled:opacity-50"
                                    >
                                      {isBn ? 'মুছুন' : 'Delete'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteSyncId(null)}
                                      className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[10px]"
                                    >
                                      {isBn ? 'না' : 'No'}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSyncId(s.id)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                    title={isBn ? 'এই সিঙ্ক লগ মুছুন' : 'Delete this sync log'}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                          {s.conflict_reason && <div className="text-red-600 dark:text-red-400 text-[11px]">{s.conflict_reason}</div>}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'backup' && (
        <div className="space-y-6">
          {canManageSms && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Database className={`w-4 h-4 ${dbStatus?.connected ? 'text-emerald-600' : 'text-amber-600'}`} />
                  <h3 className="text-sm font-display font-semibold">
                    {isBn ? 'ডাটাবেস কানেকশন স্ট্যাটাস' : 'Database Connection Status'}
                  </h3>
                  {dbStatus && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        dbStatus.connected
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                          : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900'
                      }`}
                    >
                      {dbStatus.connected
                        ? isBn
                          ? 'সংযুক্ত (Connected)'
                          : 'Connected'
                        : isBn
                        ? 'সংযুক্ত নয় (Error)'
                        : 'Disconnected'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={checkingDbStatus}
                  onClick={() => void loadDbStatus(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingDbStatus ? 'animate-spin' : ''}`} />
                  {isBn ? 'কানেকশন পরীক্ষা করুন' : 'Test Connection'}
                </button>
              </div>

              {dbStatus ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                    <div className="text-[11px] text-slate-500">{isBn ? 'ডাটাবেস ইঞ্জিন' : 'Engine'}</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{dbStatus.provider_label}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                    <div className="text-[11px] text-slate-500">{isBn ? 'পিং ল্যাটেন্সি' : 'Ping Latency'}</div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                      {dbStatus.latency_ms !== null ? `${dbStatus.latency_ms} ms` : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                    <div className="text-[11px] text-slate-500">{isBn ? 'মোট টেবিল / কর্মী' : 'Tables / Users'}</div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                      {dbStatus.table_count ?? '—'} / {dbStatus.employee_count ?? '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                    <div className="text-[11px] text-slate-500">{isBn ? 'SSL নিরাপত্তা' : 'SSL Security'}</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                      {dbStatus.db_engine === 'postgres'
                        ? dbStatus.ssl_enabled
                          ? isBn
                            ? 'সক্রিয় (Required)'
                            : 'Enabled'
                          : isBn
                          ? 'নিষ্ক্রিয়'
                          : 'Disabled'
                        : '—'}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500">
                  {isBn ? 'ডাটাবেস সংযোগ যাচাই করতে "কানেকশন পরীক্ষা করুন" বাটনে ক্লিক করুন।' : 'Click "Test Connection" to inspect live database connectivity.'}
                </div>
              )}

              {dbStatus?.error && (
                <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {dbStatus.error}
                </div>
              )}

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {isBn ? (
                  <>
                    <strong>Vercel / Cloud Run / Local-এ Neon কানেক্ট করতে:</strong> Environment Variables সেটিংসে{' '}
                    <code className="font-mono font-semibold text-slate-900 dark:text-white">DATABASE_URL</code> নামে আপনার Neon PostgreSQL
                    কানেকশন স্ট্রিংটি যোগ করে সার্ভার রিডিপ্লয়/রিস্টার্ট করুন।{' '}
                    <span className="text-slate-500">(SSL স্বয়ংক্রিয়ভাবে চালু থাকে।)</span>
                  </>
                ) : (
                  <>
                    <strong>Connecting Neon on Vercel / Cloud Run / Local:</strong> Add your Neon connection string as{' '}
                    <code className="font-mono font-semibold text-slate-900 dark:text-white">DATABASE_URL</code> in Environment Variables and
                    redeploy/restart. SSL is enabled automatically for Neon hosts.
                  </>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <DatabaseBackup className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-display font-semibold">{t('adm.backupHistory')}</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleRestoreFileChange}
                  className="hidden"
                />
                {currentUser.role_code === 'OWNER' && (
                  <button
                    type="button"
                    onClick={() => restoreInputRef.current?.click()}
                    disabled={restoringBackup}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ব্যাকআপ রিস্টোর (.json)' : 'Restore Backup (.json)'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-medium whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('adm.downloadBackup')}</span>
                </button>
              </div>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {backups.length === 0 ? (
                <div className="py-6 text-center text-slate-500">{t('adm.noBackups')}</div>
              ) : (
                backups.map((b) => (
                  <div key={b.id} className="py-2.5 flex justify-between">
                    <div>
                      <div className="font-mono font-medium">{b.backup_name}</div>
                      <div className="text-slate-500">
                        {b.created_by_name} · {b.created_at}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {(b.file_size_bytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-red-600" />
              <h3 className="text-sm font-display font-semibold">{t('adm.clearDataTitle')}</h3>
            </div>
            {currentUser.role_code === 'OWNER' ? (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    onClick={() => setClearConfirmScope('TRANSACTIONS_ONLY')}
                    disabled={clearingData}
                    className="px-4 py-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-medium text-left disabled:opacity-50"
                  >
                    <div className="font-semibold">{t('adm.clearTxTitle')}</div>
                  </button>
                  <button
                    onClick={() => setClearConfirmScope('ALL_DATA')}
                    disabled={clearingData}
                    className="px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium text-left disabled:opacity-50"
                  >
                    <div className="font-semibold">{t('adm.clearAllTitle')}</div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-slate-500">{t('adm.ownerOnly')}</div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* Confirm Restore Backup Modal */}
      {pendingRestore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <h4 className="text-sm font-display font-semibold text-amber-700 dark:text-amber-400">
              {isBn ? 'ব্যাকআপ রিস্টোর নিশ্চিত করুন' : 'Confirm Backup Restore'}
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {isBn
                ? `ফাইল "${pendingRestore.fileName}" থেকে মোট ${pendingRestore.totalRows}টি রেকর্ড বর্তমান ডাটাবেসে রিস্টোর করা হবে। এতে বর্তমান ডাটা ব্যাকআপের তথ্য দিয়ে প্রতিস্থাপিত হবে।`
                : `Restore ${pendingRestore.totalRows} records from "${pendingRestore.fileName}"? Current database records will be replaced with the backup snapshot.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                disabled={restoringBackup}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                disabled={restoringBackup}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {restoringBackup ? (isBn ? 'রিস্টোর হচ্ছে...' : 'Restoring...') : isBn ? 'হ্যাঁ, রিস্টোর করুন' : 'Yes, Restore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Clear Data Modal */}
      {clearConfirmScope && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <h4 className="text-sm font-display font-semibold text-red-600 dark:text-red-400">
              {clearConfirmScope === 'ALL_DATA' ? t('adm.confirmClearAll') : t('adm.confirmClearTx')}
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {clearConfirmScope === 'ALL_DATA'
                ? isBn
                  ? 'এটি সকল ধান ক্রয়, স্টক লট, স্টক লেজার, স্থানান্তর, শুকানো/মিলিং ব্যাচ, বিক্রয় চালান, ওয়েব্রিজ লগ, পেমেন্ট, জার্নাল, কাস্টমার/সাপ্লায়ার, গুদাম, পণ্য, একক, ক্যাটাগরি এবং অফলাইন ক্যাশ স্থায়ীভাবে মুছে ফেলবে। কর্মচারী লগইন অক্ষুণ্ণ থাকবে।'
                  : 'This will permanently delete all paddy purchases, inventory lots, stock ledger, transfers, drying/milling batches, sales invoices, weighbridge logs, payments, journals, parties, warehouses, products, units, and categories, plus local browser cache. Employee logins remain intact.'
                : isBn
                ? 'এটি সকল লেনদেন লেজার, স্টক লট, ক্রয়, উৎপাদন ব্যাচ, বিক্রয়, ওয়েব্রিজ লগ মুছবে এবং পার্টি ও অ্যাকাউন্ট ব্যালেন্স ৳০ করবে; তবে আপনার মাস্টার ক্যাটালগ ও কোম্পানির তথ্য অক্ষুণ্ণ থাকবে।'
                : 'This will permanently delete all transactional ledgers, inventory lots, purchases, production batches, sales, weighbridge logs, and reset account/party balances to ৳0 while keeping your master catalogs and company settings.'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setClearConfirmScope(null)}
                disabled={clearingData}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleClearAllData}
                disabled={clearingData}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {clearingData ? t('adm.clearing') : t('adm.yesClear')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Employee & Reset Password Modal */}
      {editingEmployee && employeesData && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <form
            onSubmit={handleUpdateEmployee}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl max-w-md w-full p-5 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  {isBn ? 'কর্মচারী তথ্য ও পাসওয়ার্ড এডিট' : 'Edit Employee & Password'}
                </h4>
                <div className="text-[11px] font-mono text-slate-500">{editingEmployee.employee_code}</div>
              </div>
              <button
                type="button"
                onClick={() => setEditingEmployee(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">{t('adm.fullName')}</label>
                <input
                  type="text"
                  required
                  value={editEmpForm.full_name}
                  onChange={(e) => setEditEmpForm({ ...editEmpForm, full_name: e.target.value })}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">{t('party.email')}</label>
                  <input
                    type="email"
                    required
                    value={editEmpForm.email}
                    onChange={(e) => setEditEmpForm({ ...editEmpForm, email: e.target.value })}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">{t('party.phone')}</label>
                  <input
                    type="text"
                    value={editEmpForm.phone}
                    onChange={(e) => setEditEmpForm({ ...editEmpForm, phone: e.target.value })}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">{t('adm.role')}</label>
                  <select
                    value={editEmpForm.role_id}
                    onChange={(e) => setEditEmpForm({ ...editEmpForm, role_id: Number(e.target.value) })}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {employeesData.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={editEmpForm.is_active}
                      onChange={(e) => setEditEmpForm({ ...editEmpForm, is_active: e.target.checked })}
                      className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                    />
                    <span>{t('common.active')}</span>
                  </label>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">
                  {isBn ? 'নতুন পাসওয়ার্ড (পরিবর্তন করতে চাইলে লিখুন)' : 'New Password (leave blank to keep current)'}
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={editEmpForm.password}
                  onChange={(e) => setEditEmpForm({ ...editEmpForm, password: e.target.value })}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEmployee(null)}
                className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingEmpEdit}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {savingEmpEdit ? t('common.saving') : t('common.saveChanges')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
