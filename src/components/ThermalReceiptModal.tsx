import React, { useEffect, useMemo, useState } from 'react';
import { Bluetooth, CheckCircle2, Loader2, Printer, X } from 'lucide-react';
import type { AppLang } from '../i18n/translations';
import {
  getStoredThermalWidth,
  isBluetoothPrintSupported,
  printThermalViaBluetooth,
  printThermalViaIframe,
  setStoredThermalWidth,
  type ThermalPaperWidth,
  type ThermalReceiptData,
} from '../utils/thermalPrinter';

interface ThermalReceiptModalProps {
  open: boolean;
  initialLang: AppLang;
  buildReceipt: (lang: AppLang) => ThermalReceiptData;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'warn' | 'err') => void;
}

export const ThermalReceiptModal: React.FC<ThermalReceiptModalProps> = ({
  open,
  initialLang,
  buildReceipt,
  onClose,
  onNotify,
}) => {
  const [paperWidth, setPaperWidth] = useState<ThermalPaperWidth>(() => getStoredThermalWidth());
  const [receiptLang, setReceiptLang] = useState<AppLang>(initialLang);
  const [printingMode, setPrintingMode] = useState<'iframe' | 'bt' | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ tone: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setReceiptLang(initialLang);
      setStatusMessage(null);
      setPrintingMode(null);
    }
  }, [open, initialLang]);

  const btSupported = useMemo(() => isBluetoothPrintSupported(), []);
  const receipt = useMemo(() => (open ? buildReceipt(receiptLang) : null), [open, buildReceipt, receiptLang]);
  const isBn = receiptLang === 'bn';

  if (!open || !receipt) return null;

  const handleWidthChange = (next: ThermalPaperWidth) => {
    setPaperWidth(next);
    setStoredThermalWidth(next);
  };

  const handleIframePrint = async () => {
    setPrintingMode('iframe');
    setStatusMessage(null);
    try {
      await printThermalViaIframe(receipt, paperWidth);
      const msg = isBn
        ? `${paperWidth} থার্মাল প্রিন্ট ডায়ালগ খোলা হয়েছে।`
        : `${paperWidth} thermal print dialog opened.`;
      setStatusMessage({ tone: 'ok', text: msg });
      onNotify?.(msg, 'ok');
    } catch (err) {
      const msg = (err as Error).message || (isBn ? 'প্রিন্ট করা যায়নি।' : 'Printing failed.');
      setStatusMessage({ tone: 'err', text: msg });
      onNotify?.(msg, 'err');
    } finally {
      setPrintingMode(null);
    }
  };

  const handleBluetoothPrint = async () => {
    setPrintingMode('bt');
    setStatusMessage(null);
    try {
      const printerName = await printThermalViaBluetooth(receipt, paperWidth);
      const msg = isBn
        ? `${printerName}-এ রসিদ পাঠানো হয়েছে।`
        : `Receipt sent to ${printerName}.`;
      setStatusMessage({ tone: 'ok', text: msg });
      onNotify?.(msg, 'ok');
    } catch (err) {
      const raw = (err as Error).message || '';
      const cancelled = raw.toLowerCase().includes('cancel');
      const msg = cancelled
        ? isBn
          ? 'Bluetooth প্রিন্টার নির্বাচন বাতিল করা হয়েছে।'
          : 'Bluetooth printer selection was cancelled.'
        : raw || (isBn ? 'Bluetooth প্রিন্ট ব্যর্থ হয়েছে।' : 'Bluetooth print failed.');
      setStatusMessage({ tone: cancelled ? 'warn' : 'err', text: msg });
      if (!cancelled) onNotify?.(msg, 'err');
    } finally {
      setPrintingMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl w-full max-w-md max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
              {isBn ? 'থার্মাল POS / Bluetooth রসিদ' : 'Thermal POS / Bluetooth Receipt'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Paper width & language controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900">
            {(['58mm', '80mm'] as ThermalPaperWidth[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => handleWidthChange(w)}
                className={`px-3 py-1.5 text-xs font-mono font-semibold transition-colors ${
                  paperWidth === w
                    ? 'bg-slate-900 text-white dark:bg-amber-600'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setReceiptLang('bn')}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                receiptLang === 'bn'
                  ? 'bg-slate-900 text-white dark:bg-amber-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              বাংলা
            </button>
            <button
              type="button"
              onClick={() => setReceiptLang('en')}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                receiptLang === 'en'
                  ? 'bg-slate-900 text-white dark:bg-amber-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              EN
            </button>
          </div>
        </div>

        {/* Live Thermal Slip Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-100 dark:bg-slate-950 p-4 flex justify-center">
          <div
            className={`bg-white text-black shadow-md border border-slate-200 rounded-sm p-3 font-sans leading-snug h-fit ${
              paperWidth === '58mm' ? 'w-[228px] text-[11px]' : 'w-[304px] text-[12px]'
            }`}
          >
            <div className="text-center space-y-0.5">
              <div className={`${paperWidth === '58mm' ? 'text-[14px]' : 'text-[16px]'} font-bold`}>
                {receipt.companyName}
              </div>
              {receipt.companyAddress && <div className="text-[10px] text-neutral-700">{receipt.companyAddress}</div>}
              {receipt.companyPhone && <div className="text-[10px] text-neutral-700">{receipt.companyPhone}</div>}
              {receipt.companyTaxId && <div className="text-[10px] text-neutral-700">{receipt.companyTaxId}</div>}
              <div className="pt-1 font-bold text-[12px]">{receipt.title}</div>
              <div className="font-mono font-semibold text-[11px]">{receipt.docNo}</div>
              <div className="text-[10px] text-neutral-600">{receipt.dateText}</div>
            </div>

            <div className="border-t border-dashed border-black my-2" />

            <div className="space-y-0.5">
              {receipt.meta.map((m, idx) => (
                <div key={idx} className="flex justify-between gap-2">
                  <span className="text-neutral-700">{m.label}:</span>
                  <span className="font-semibold text-right break-words">{m.value}</span>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-black my-2" />

            <div className="space-y-1.5">
              {receipt.items.map((it, idx) => (
                <div key={idx}>
                  <div className="flex justify-between gap-2 font-semibold">
                    <span className="flex-1">{it.name}</span>
                    {it.amount && <span className="whitespace-nowrap">{it.amount}</span>}
                  </div>
                  <div className="text-[10px] text-neutral-700">
                    {it.qty}
                    {it.detail ? ` · ${it.detail}` : ''}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t-[1.5px] border-black my-2" />

            <div className="space-y-0.5">
              {receipt.totals.map((row, idx) => (
                <div
                  key={idx}
                  className={`flex justify-between gap-2 ${row.emphasize ? 'font-bold text-[13px] pt-0.5' : ''}`}
                >
                  <span>{row.label}</span>
                  <span className="font-semibold text-right">{row.value}</span>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-black my-2" />

            {receipt.qrText && (
              <div className="text-center font-mono text-[9px] text-neutral-700 break-all">REF: {receipt.qrText}</div>
            )}
            {receipt.footerNote && <div className="text-center text-[10px] mt-1 text-neutral-700">{receipt.footerNote}</div>}
          </div>
        </div>

        {/* Status Feedback */}
        {statusMessage && (
          <div
            className={`mx-4 mt-3 px-3 py-2 rounded-xl text-xs flex items-center gap-2 ${
              statusMessage.tone === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                : statusMessage.tone === 'warn'
                ? 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
                : 'bg-red-50 text-red-800 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900'
            }`}
          >
            {statusMessage.tone === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {!btSupported && (
          <div className="mx-4 mt-2.5 px-3 py-2 rounded-xl text-[11px] bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
            {isBn
              ? 'সরাসরি Bluetooth প্রিন্টিংয়ের জন্য Android/Desktop Chrome ব্যবহার করুন। অন্যথায় "থার্মাল প্রিন্ট (POS)" দিয়ে প্রিন্ট করুন।'
              : 'Use Chrome/Edge for direct Web Bluetooth ESC/POS printing, or print directly with Thermal Print (POS).'}
          </div>
        )}

        {/* Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-4 border-t border-slate-200 dark:border-slate-800 mt-2">
          <button
            type="button"
            disabled={printingMode !== null}
            onClick={handleIframePrint}
            className="flex items-center justify-center gap-2 min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-50"
          >
            {printingMode === 'iframe' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            {isBn ? `থার্মাল প্রিন্ট (${paperWidth})` : `Thermal Print (${paperWidth})`}
          </button>

          <button
            type="button"
            disabled={printingMode !== null || !btSupported}
            onClick={handleBluetoothPrint}
            className="flex items-center justify-center gap-2 min-h-[44px] rounded-xl border border-blue-300 dark:border-blue-800 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/50 text-blue-800 dark:text-blue-200 text-xs font-semibold disabled:opacity-50"
          >
            {printingMode === 'bt' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Bluetooth className="w-4 h-4" />
            )}
            {isBn ? 'Bluetooth (ESC/POS)' : 'Bluetooth (ESC/POS)'}
          </button>
        </div>
      </div>
    </div>
  );
};
