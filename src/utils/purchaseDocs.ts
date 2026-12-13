import type { PaddyPurchaseDocumentType } from '../types/erp';

export interface PendingPurchaseDocument {
  uid: string;
  doc_type: PaddyPurchaseDocumentType;
  title: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  data_url: string;
}

export const PURCHASE_DOC_TYPE_OPTIONS: Array<{
  value: PaddyPurchaseDocumentType;
  labelBn: string;
  labelEn: string;
}> = [
  { value: 'SCALE_SLIP', labelBn: 'স্কেল কপি / ওয়েব্রিজ স্লিপ', labelEn: 'Scale / Weighbridge Slip' },
  { value: 'CHALLAN', labelBn: 'চালান কপি', labelEn: 'Challan Copy' },
  { value: 'MOISTURE_REPORT', labelBn: 'আর্দ্রতা / মান রিপোর্ট', labelEn: 'Moisture / Quality Report' },
  { value: 'TRUCK_PHOTO', labelBn: 'গাড়ি / মালের ছবি', labelEn: 'Truck / Stock Photo' },
  { value: 'OTHER', labelBn: 'অন্যান্য ডকুমেন্ট', labelEn: 'Other Document' },
];

export function getPurchaseDocTypeLabel(type: string | undefined, isBn: boolean): string {
  const found = PURCHASE_DOC_TYPE_OPTIONS.find((opt) => opt.value === type);
  if (!found) return isBn ? 'ডকুমেন্ট' : 'Document';
  return isBn ? found.labelBn : found.labelEn;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function compressImageFile(file: File, maxDim = 1600, quality = 0.78): Promise<{ dataUrl: string; mimeType: string; approxSize: number }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(objectUrl);

        // Keep PNG when file is already small PNG (e.g. crisp receipt scan), else encode high-clarity JPEG
        const usePng = file.type === 'image/png' && file.size <= 350 * 1024;
        const mimeType = usePng ? 'image/png' : 'image/jpeg';
        const dataUrl = usePng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality);
        const base64Part = dataUrl.split(',')[1] || '';
        const approxSize = Math.round((base64Part.length * 3) / 4);
        resolve({ dataUrl, mimeType, approxSize });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Unable to decode image ${file.name}`));
    };
    img.src = objectUrl;
  });
}

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const MAX_DATA_URL_CHARS = 4_800_000;

export async function readAndCompressPurchaseFiles(
  files: FileList | File[],
  defaultType: PaddyPurchaseDocumentType = 'SCALE_SLIP',
  isBn = true
): Promise<{ docs: PendingPurchaseDocument[]; warnings: string[] }> {
  const fileArray = Array.from(files || []);
  const docs: PendingPurchaseDocument[] = [];
  const warnings: string[] = [];

  for (const file of fileArray) {
    const rawMime = (file.type || '').toLowerCase();
    const isPdf = rawMime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage = ALLOWED_IMAGE_MIME.has(rawMime) || rawMime.startsWith('image/');

    if (!isPdf && !isImage) {
      warnings.push(
        isBn
          ? `"${file.name}" সমর্থিত ফাইল নয় (শুধু ছবি বা PDF দিন)।`
          : `"${file.name}" is not supported (upload image or PDF only).`
      );
      continue;
    }

    try {
      let dataUrl = '';
      let mimeType = isPdf ? 'application/pdf' : rawMime || 'image/jpeg';
      let fileSize = file.size;

      if (isPdf) {
        if (file.size > 3.5 * 1024 * 1024) {
          warnings.push(
            isBn
              ? `"${file.name}" PDF ৩.৫ MB-এর বেশি হওয়ায় বাদ দেওয়া হয়েছে।`
              : `"${file.name}" PDF exceeds 3.5 MB limit and was skipped.`
          );
          continue;
        }
        dataUrl = await readFileAsDataUrl(file);
      } else if (rawMime === 'image/gif') {
        dataUrl = await readFileAsDataUrl(file);
      } else {
        const compressed = await compressImageFile(file);
        dataUrl = compressed.dataUrl;
        mimeType = compressed.mimeType;
        fileSize = compressed.approxSize;
      }

      if (dataUrl.length > MAX_DATA_URL_CHARS) {
        warnings.push(
          isBn
            ? `"${file.name}" ফাইল সাইজ সীমার চেয়ে বড় হওয়ায় বাদ দেওয়া হয়েছে।`
            : `"${file.name}" exceeds maximum allowed file size.`
        );
        continue;
      }

      const baseTitle = file.name.replace(/\.[^/.]+$/, '').slice(0, 100);
      docs.push({
        uid: crypto.randomUUID(),
        doc_type: defaultType,
        title: baseTitle || getPurchaseDocTypeLabel(defaultType, isBn),
        file_name: file.name,
        mime_type: mimeType,
        file_size: fileSize,
        data_url: dataUrl,
      });
    } catch {
      warnings.push(
        isBn ? `"${file.name}" প্রসেস করা যায়নি।` : `Could not process "${file.name}".`
      );
    }
  }

  return { docs, warnings };
}
