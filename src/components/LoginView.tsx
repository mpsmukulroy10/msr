import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Download, ExternalLink, Eye, EyeOff, Lock, Mail, Server, Smartphone, User, UserPlus, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  getApiBaseUrl,
  getClientType,
  isNativeAndroid,
  resolveApiUrl,
  setApiBaseUrl,
  setStoredSession,
} from '../services/api';
import { getActiveCompanySettings } from '../utils/companySettings';
import { applyThemePalette, getStoredThemePalette, THEME_PALETTES, type ThemePaletteId } from '../utils/themePalette';
import { SETTLE_EASE } from './MotionPrimitives';
import { PWAInstallButton } from './PWAControls';
import type { CompanySettings, EmployeeUser } from '../types/erp';

interface PublicApkInfo {
  available: boolean;
  source: 'server_file' | 'external_url' | 'none';
  download_url: string | null;
  file_name: string;
  file_size_bytes: number | null;
  updated_at: string | null;
  package_id: string;
  github_actions_url?: string;
}

function isSafeDownloadHref(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (/^\/downloads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return true;
  return /^https?:\/\//i.test(trimmed);
}

interface LoginViewProps {
  onLoginSuccess: (user: EmployeeUser) => void;
  company?: CompanySettings;
}

export const LoginView: React.FC<LoginViewProps> = ({ onLoginSuccess, company }) => {
  const { lang, setLang, t } = useI18n();
  const isBn = lang === 'bn';
  const prefersReduced = useReducedMotion();
  const activeCompany = company || getActiveCompanySettings();
  const companyTitle = isBn ? activeCompany.company_name_bn : activeCompany.company_name_en;
  const companyAddress = isBn ? activeCompany.address_bn : activeCompany.address_en;

  const [setupRequired, setSetupRequired] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'setup'>('login');
  const [fullName, setFullName] = useState('Admin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showServerBox, setShowServerBox] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());
  const [themePalette, setThemePalette] = useState<ThemePaletteId>(() => getStoredThemePalette());
  const [apkInfo, setApkInfo] = useState<PublicApkInfo | null>(null);
  const [showApkGuideModal, setShowApkGuideModal] = useState(false);
  const { isInstallable: isPwaInstallable, isInstalled: isPwaInstalled, isIOS, install: installPwa } = usePWAInstall();

  const handleSelectTheme = (id: ThemePaletteId) => {
    const applied = applyThemePalette(id);
    setThemePalette(applied);
  };

  useEffect(() => {
    let active = true;
    fetch(resolveApiUrl('/api/v1/auth/setup-status'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { setup_required?: boolean } | null) => {
        if (!active || !data) return;
        const needed = Boolean(data.setup_required);
        setSetupRequired(needed);
        if (needed) {
          setAuthMode('setup');
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [serverUrl]);

  useEffect(() => {
    if (isNativeAndroid()) return;
    let active = true;
    fetch(resolveApiUrl('/api/v1/public/apk-info'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicApkInfo | null) => {
        if (!active || !data) return;
        setApkInfo(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [serverUrl]);

  const handleSaveServerUrl = () => {
    const saved = setApiBaseUrl(serverUrl);
    setServerUrl(saved);
    setShowServerBox(false);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (authMode === 'setup') {
      if (password.trim().length < 6) {
        setError(isBn ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError(isBn ? 'পাসওয়ার্ড দুটি মেলেনি।' : 'Passwords do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = authMode === 'setup' ? '/api/v1/auth/setup-admin' : '/api/v1/auth/login';
      const payload =
        authMode === 'setup'
          ? { full_name: fullName.trim() || 'Admin', email, password }
          : { email, password };

      const res = await fetch(resolveApiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Type': getClientType() },
        body: JSON.stringify(payload),
      });
      const rawText = await res.text();
      let data: { error?: string; token?: string; user?: EmployeeUser } = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as { error?: string; token?: string; user?: EmployeeUser };
        } catch {
          throw new Error(
            isBn
              ? `API সার্ভার থেকে সঠিক JSON পাওয়া যায়নি (${res.status})। Node ব্যাকএন্ড (/api/v1/*) চালু আছে কি না যাচাই করুন।`
              : `Backend API returned non-JSON response (HTTP ${res.status}). Ensure the Node server is running and /api routes are configured.`
          );
        }
      }
      if (!res.ok) {
        if (res.status === 403 && authMode === 'setup') {
          setSetupRequired(false);
          setAuthMode('login');
        }
        throw new Error(data.error || `Authentication failed (HTTP ${res.status})`);
      }
      if (!data.token || !data.user) {
        throw new Error('Invalid server response');
      }
      setStoredSession(data.token, data.user);
      onLoginSuccess(data.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const pillars = isBn
    ? [
        { num: '01', title: 'মাল্টি-গোডাউন ও ৪-ওজন অডিট', desc: 'স্কেল, ছাঁট, আর্দ্রতা ও গোডাউন গ্রহণ মিলিয়ে স্বচ্ছ মজুদ নিয়ন্ত্রণ' },
        { num: '02', title: 'সিদ্ধ ও আতপ মিলিং কস্টিং', desc: 'ব্যাচভিত্তিক চাল, খুদ, তুষ ও কুঁড়ার নিখুঁত উৎপাদন হিসাব' },
        { num: '03', title: 'ডাবল-এন্ট্রি হিসাব ও লেজার', desc: 'কাস্টমার, সাপ্লায়ার বকেয়া, অগ্রিম, ক্যাশবুক ও লাভ-ক্ষতি রিপোর্ট' },
      ]
    : [
        { num: '01', title: 'Multi-Godown & 4-Weight Audit', desc: 'Reconcile weighbridge, deduction, moisture, and godown intake seamlessly' },
        { num: '02', title: 'Siddho & Atap Milling Costing', desc: 'Batch-level yield recovery, by-products, and true unit cost per kg' },
        { num: '03', title: 'Double-Entry Accounts & Ledgers', desc: 'Customer and supplier dues, advances, cashbook, and financial statements' },
      ];

  return (
    <div className="min-h-screen bg-[var(--theme-canvas-light)] dark:bg-[var(--theme-canvas-dark)] flex flex-col justify-center items-center px-3.5 py-6 sm:px-6 sm:py-10">
      <motion.div
        initial={prefersReduced ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: SETTLE_EASE }}
        className="w-full max-w-5xl bg-[#FCF9F3] dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_18px_50px_-18px_rgba(38,25,18,0.18)] grid grid-cols-1 lg:grid-cols-12"
      >
        {/* Left Tactile Millstone & Grain Showcase Panel */}
        <div className="relative lg:col-span-5 bg-[var(--theme-hero-bg)] text-[#FAF6EF] p-7 sm:p-9 flex flex-col justify-between overflow-hidden">
          {/* Hand-crafted architectural millstone & grain hull contour motif */}
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -bottom-14 w-80 h-80 text-amber-300/15"
            viewBox="0 0 240 240"
            fill="none"
          >
            <circle cx="120" cy="120" r="108" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 5" />
            <circle cx="120" cy="120" r="82" stroke="currentColor" strokeWidth="1.2" />
            <circle cx="120" cy="120" r="54" stroke="currentColor" strokeWidth="1" />
            <circle cx="120" cy="120" r="24" stroke="currentColor" strokeWidth="1.2" />
            <path d="M120 12V228M12 120H228M44 44L196 196M196 44L44 196" stroke="currentColor" strokeWidth="0.75" opacity="0.65" />
          </svg>

          <div className="relative space-y-6">
            <div className="flex items-center gap-3.5">
              {activeCompany.logo_data_url ? (
                <img
                  src={activeCompany.logo_data_url}
                  alt={companyTitle || 'Company Logo'}
                  className="w-12 h-12 rounded-xl bg-[#FAF6EF] border border-white/20 object-contain p-1 shrink-0"
                />
              ) : (
                <img
                  src="/icon.svg"
                  alt={companyTitle || 'Maya Special Rice'}
                  className="w-12 h-12 rounded-xl border border-white/20 object-cover shrink-0 shadow-sm"
                />
              )}
              <div className="min-w-0">
                <div className="text-lg font-display font-bold tracking-tight text-[#FAF6EF] truncate">
                  {companyTitle || t('app.brandFull')}
                </div>
                {companyAddress && (
                  <div className="text-xs text-[#CFC1AB] truncate">{companyAddress}</div>
                )}
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <h2 className="text-xl sm:text-2xl font-display font-semibold text-[#FAF6EF] leading-snug">
                {isBn
                  ? 'আধুনিক রাইস মিল অপারেশন ও হিসাব ব্যবস্থাপনা'
                  : 'Precision Rice Mill Operations & Accounting'}
              </h2>
              <p className="text-xs text-[#CFC1AB] leading-relaxed">
                {t('app.subtitle')}
              </p>
            </div>
          </div>

          <div className="relative hidden lg:block space-y-4 pt-8 mt-8 border-t border-[var(--theme-hero-border)]">
            {pillars.map((p, idx) => (
              <motion.div
                key={p.num}
                initial={prefersReduced ? false : { opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.34, delay: 0.1 + idx * 0.06, ease: SETTLE_EASE }}
                className="space-y-0.5"
              >
                <div className="text-xs font-semibold flex items-baseline gap-2">
                  <span className="font-mono text-[11px] text-amber-300">{p.num}</span>
                  <span className="text-[#FAF6EF]">{p.title}</span>
                </div>
                <p className="text-[11px] text-[#C4B5A0] leading-relaxed pl-6">{p.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>

        {/* Right Tactile Paper Sign-In Panel */}
        <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
          <div className="max-w-md w-full mx-auto space-y-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
                  {authMode === 'setup'
                    ? isBn
                      ? 'প্রথমবার অ্যাডমিন সেটআপ'
                      : 'First-Time Admin Setup'
                    : isBn
                    ? 'সিস্টেমে লগইন করুন'
                    : 'Sign in to Workspace'}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {authMode === 'setup'
                    ? isBn
                      ? 'নিরাপদ প্রবেশের জন্য আপনার অ্যাডমিন ইমেইল ও পাসওয়ার্ড তৈরি করুন'
                      : 'Create your administrator credentials to initialize the workspace'
                    : isBn
                    ? 'আপনার কর্মচারী ইমেইল ও পাসওয়ার্ড দিয়ে প্রবেশ করুন'
                    : 'Enter your employee email and password to continue'}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <PWAInstallButton />
                {isNativeAndroid() && (
                  <button
                    type="button"
                    onClick={() => setShowServerBox((v) => !v)}
                    className="min-h-[36px] p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title={isBn ? 'সার্ভার সেটিংস' : 'Server URL'}
                  >
                    <Server className="w-4 h-4" />
                  </button>
                )}
                <div
                  className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-950 p-0.5 shrink-0"
                  role="group"
                  aria-label="Language"
                >
                  <button
                    type="button"
                    onClick={() => setLang('en')}
                    className={`relative min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      lang === 'en'
                        ? 'text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'en' && (
                      <motion.span
                        layoutId="loginLangThumb"
                        transition={{ duration: 0.2, ease: SETTLE_EASE }}
                        className="absolute inset-0 rounded-md bg-amber-600 shadow-xs"
                      />
                    )}
                    <span className="relative z-10">EN</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('bn')}
                    className={`relative min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      lang === 'bn'
                        ? 'text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'bn' && (
                      <motion.span
                        layoutId="loginLangThumb"
                        transition={{ duration: 0.2, ease: SETTLE_EASE }}
                        className="absolute inset-0 rounded-md bg-amber-600 shadow-xs"
                      />
                    )}
                    <span className="relative z-10">বাংলা</span>
                  </button>
                </div>
              </div>
            </div>

            {showServerBox && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isBn ? 'সার্ভার ঠিকানা (Server URL)' : 'Server URL'}
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 min-h-[42px] px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleSaveServerUrl}
                    className="min-h-[42px] px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </div>
            )}

            {setupRequired && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('setup');
                      setError('');
                    }}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      authMode === 'setup'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>{isBn ? 'প্রথমবার সেটআপ' : 'First-Time Setup'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setError('');
                    }}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      authMode === 'login'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>{isBn ? 'লগইন করুন' : 'Sign In'}</span>
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {authMode === 'setup' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {isBn ? 'অ্যাডমিনের নাম' : 'Admin Name'}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full min-h-[46px] pl-10 pr-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      placeholder="Admin"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {authMode === 'setup'
                    ? isBn
                      ? 'নতুন অ্যাডমিন ইমেইল'
                      : 'Admin Email'
                    : t('login.email')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full min-h-[46px] pl-10 pr-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    placeholder="email@example.com"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {authMode === 'setup'
                    ? isBn
                      ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)'
                      : 'New Password (min 6 chars)'
                    : t('login.password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={authMode === 'setup' ? 6 : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[46px] pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {authMode === 'setup' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {isBn ? 'পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm Password'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full min-h-[46px] pl-10 pr-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300 font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold shadow-sm disabled:opacity-60"
              >
                <span>
                  {loading
                    ? authMode === 'setup'
                      ? isBn
                        ? 'সেভ হচ্ছে...'
                        : 'Saving...'
                      : t('login.signingIn')
                    : authMode === 'setup'
                    ? isBn
                      ? 'ইমেইল ও পাসওয়ার্ড সেভ করে প্রবেশ করুন'
                      : 'Save & Sign In'
                    : t('login.signIn')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {!isNativeAndroid() && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#111D35] text-amber-300 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {isBn ? 'অ্যান্ড্রয়েড মোবাইল অ্যাপ (.apk)' : 'Android Mobile App (.apk)'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {apkInfo?.available && apkInfo.file_size_bytes
                        ? `${(apkInfo.file_size_bytes / (1024 * 1024)).toFixed(1)} MB · Android APK`
                        : apkInfo?.available
                        ? isBn
                          ? 'সরাসরি ফোনে ইনস্টলের জন্য প্রস্তুত'
                          : 'Ready for direct Android install'
                        : isBn
                        ? 'ফোন থেকে দ্রুত ব্যবহার করতে ডাউনলোড করুন'
                        : 'Download APK or install mobile app'}
                    </div>
                  </div>
                </div>

                {apkInfo?.available && isSafeDownloadHref(apkInfo.download_url) ? (
                  <a
                    href={apkInfo.download_url.startsWith('/') ? resolveApiUrl(apkInfo.download_url) : apkInfo.download_url}
                    download={apkInfo.source === 'server_file' ? apkInfo.file_name || 'Maya-Special-Rice.apk' : undefined}
                    target={apkInfo.source === 'external_url' ? '_blank' : undefined}
                    rel={apkInfo.source === 'external_url' ? 'noopener noreferrer' : undefined}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{isBn ? 'APK ডাউনলোড' : 'Download APK'}</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowApkGuideModal(true)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-[#111D35] hover:bg-slate-800 dark:bg-amber-600 dark:hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition-colors shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{isBn ? 'APK ডাউনলোড' : 'Download APK'}</span>
                  </button>
                )}
              </div>
            )}

            <div className="pt-3.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {isBn ? 'থিম কালার পরিবর্তন করুন' : 'Earth Palette'}
              </span>
              <div className="flex items-center gap-2" role="group" aria-label={isBn ? 'থিম কালার নির্বাচন' : 'Select theme color'}>
                {THEME_PALETTES.map((p) => {
                  const selected = themePalette === p.id;
                  const label = isBn ? p.nameBn : p.nameEn;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectTheme(p.id)}
                      title={label}
                      aria-label={label}
                      aria-pressed={selected}
                      className={`w-5 h-5 rounded-full transition-transform ${
                        selected
                          ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-slate-900 scale-110'
                          : 'opacity-75 hover:opacity-100 hover:scale-105'
                      }`}
                      style={{ backgroundColor: p.swatchHex }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </motion.div>

      {showApkGuideModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#120E0B]/60 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#FCF9F3] dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#111D35] text-amber-300 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white">
                    {isBn ? 'Android APK ডাউনলোড ও ইনস্টল' : 'Download & Install Android App'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {apkInfo?.package_id || 'com.mayaspecialrice.erp'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowApkGuideModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-xs text-slate-700 dark:text-slate-200 space-y-2 leading-relaxed">
              <p className="font-semibold text-amber-900 dark:text-amber-300">
                {isBn
                  ? 'এখনো সার্ভারে .apk ফাইল আপলোড করা হয়নি'
                  : 'No .apk file has been uploaded to this server yet'}
              </p>
              <p>
                {isBn
                  ? '১. GitHub Actions থেকে তৈরি maya-special-rice-debug-apk অথবা Android Studio থেকে তৈরি .apk ফাইল ডাউনলোড করুন।'
                  : '1. Download the compiled .apk build from GitHub Actions or Android Studio.'}
              </p>
              <p>
                {isBn
                  ? '২. অ্যাডমিন হিসেবে লগইন করে অ্যাডমিন ও রিপোর্টস → কোম্পানির নাম ও ঠিকানা → "Android App (.apk) হোস্টিং" থেকে ফাইলটি আপলোড করুন বা ডাউনলোড লিংক দিন।'
                  : '2. Sign in as Admin → Admin & Reports → Company & Address → upload the .apk file or save a download URL.'}
              </p>
              <p>
                {isBn
                  ? '৩. এরপর থেকেই এই লগইন পেজের "APK ডাউনলোড" বাটনে ক্লিক করে সরাসরি .apk ডাউনলোড করা যাবে।'
                  : '3. Once uploaded, this Login page button will immediately download Maya-Special-Rice.apk.'}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              {isPwaInstallable && !isPwaInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    void installPwa();
                    setShowApkGuideModal(false);
                  }}
                  className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <Download className="w-4 h-4" />
                  <span>{isBn ? 'এখনই ফোনে অ্যাপ ইনস্টল করুন (PWA)' : 'Install Mobile App Now (PWA)'}</span>
                </button>
              )}

              {!isPwaInstallable && !isPwaInstalled && (
                <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                  {isIOS
                    ? isBn
                      ? 'টিপস: iPhone/Safari থেকে Share আইকনে ট্যাপ করে "Add to Home Screen" দিলে অ্যাপের মতোই ব্যবহার করা যাবে।'
                      : 'Tip: On iOS Safari, tap Share → "Add to Home Screen" to install immediately.'
                    : isBn
                    ? 'টিপস: Chrome মেনু (⋮) → "Install app" বা "Add to Home screen" চাপলে .apk ছাড়াই সাথে সাথে মোবাইল অ্যাপ ইনস্টল হবে।'
                    : 'Tip: In Chrome menu (⋮) → "Install app" or "Add to Home screen" to install immediately without waiting for an APK.'}
                </div>
              )}

              {isSafeDownloadHref(apkInfo?.github_actions_url) && (
                <a
                  href={apkInfo?.github_actions_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{isBn ? 'GitHub Actions থেকে APK বিল্ড দেখুন' : 'Open GitHub Actions APK Builds'}</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => setShowApkGuideModal(false)}
                className="w-full min-h-[40px] rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
