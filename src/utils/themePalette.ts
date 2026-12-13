export type ThemePaletteId = 'teal' | 'sapphire' | 'emerald' | 'indigo' | 'gold';

export interface ThemePaletteMeta {
  id: ThemePaletteId;
  nameEn: string;
  nameBn: string;
  swatchHex: string;
  darkSurfaceHex: string;
  metaThemeColor: string;
}

export const THEME_PALETTES: ThemePaletteMeta[] = [
  {
    id: 'teal',
    nameEn: 'Agro Teal',
    nameBn: 'অ্যাগ্রো টিল',
    swatchHex: '#0f766e',
    darkSurfaceHex: '#082423',
    metaThemeColor: '#0f766e',
  },
  {
    id: 'sapphire',
    nameEn: 'Royal Sapphire',
    nameBn: 'রয়্যাল নীল',
    swatchHex: '#2563eb',
    darkSurfaceHex: '#0b1630',
    metaThemeColor: '#1d4ed8',
  },
  {
    id: 'emerald',
    nameEn: 'Harvest Emerald',
    nameBn: 'সবুজ ধান্য',
    swatchHex: '#047857',
    darkSurfaceHex: '#06281e',
    metaThemeColor: '#047857',
  },
  {
    id: 'indigo',
    nameEn: 'Executive Indigo',
    nameBn: 'ইন্ডিগো',
    swatchHex: '#4f46e5',
    darkSurfaceHex: '#141538',
    metaThemeColor: '#4338ca',
  },
  {
    id: 'gold',
    nameEn: 'Grain Gold',
    nameBn: 'সোনালি আম্বার',
    swatchHex: '#b45309',
    darkSurfaceHex: '#1c1917',
    metaThemeColor: '#b45309',
  },
];

const STORAGE_KEY = 'msr_theme_palette';
const DARK_STORAGE_KEY = 'msr_dark_mode';
export const DEFAULT_THEME_PALETTE: ThemePaletteId = 'teal';

export function isValidThemePalette(val: unknown): val is ThemePaletteId {
  return THEME_PALETTES.some((p) => p.id === val);
}

export function getStoredThemePalette(): ThemePaletteId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isValidThemePalette(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_THEME_PALETTE;
}

export function applyThemePalette(id: ThemePaletteId): ThemePaletteId {
  const safeId = isValidThemePalette(id) ? id : DEFAULT_THEME_PALETTE;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', safeId);
    const meta = THEME_PALETTES.find((p) => p.id === safeId);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta && meta) {
      themeMeta.setAttribute('content', meta.metaThemeColor);
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, safeId);
  } catch {
    // ignore storage errors
  }
  return safeId;
}

export function getStoredDarkMode(): boolean {
  try {
    return localStorage.getItem(DARK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function storeDarkMode(enabled: boolean): void {
  try {
    localStorage.setItem(DARK_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}
