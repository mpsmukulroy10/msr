export type ThemePaletteId = 'hearth' | 'teal' | 'emerald' | 'gold' | 'indigo' | 'sapphire';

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
    id: 'hearth',
    nameEn: 'Terracotta Hearth',
    nameBn: 'টেরাকোটা মাটি',
    swatchHex: '#b45309',
    darkSurfaceHex: '#1b1410',
    metaThemeColor: '#9a3412',
  },
  {
    id: 'emerald',
    nameEn: 'Paddy Moss',
    nameBn: 'সবুজ ধান্য',
    swatchHex: '#2f6f4e',
    darkSurfaceHex: '#101d16',
    metaThemeColor: '#2f6f4e',
  },
  {
    id: 'teal',
    nameEn: 'River Clay Teal',
    nameBn: 'নদী-মাটি টিল',
    swatchHex: '#0f766e',
    darkSurfaceHex: '#0e1d1c',
    metaThemeColor: '#0f766e',
  },
  {
    id: 'gold',
    nameEn: 'Harvest Ochre',
    nameBn: 'সোনালি শস্য',
    swatchHex: '#a16207',
    darkSurfaceHex: '#1a150e',
    metaThemeColor: '#a16207',
  },
  {
    id: 'indigo',
    nameEn: 'Dusk Indigo',
    nameBn: 'সন্ধ্যা ইন্ডিগো',
    swatchHex: '#4338ca',
    darkSurfaceHex: '#141428',
    metaThemeColor: '#4338ca',
  },
];

const STORAGE_KEY = 'msr_theme_palette_v2';
const DARK_STORAGE_KEY = 'msr_dark_mode';
export const DEFAULT_THEME_PALETTE: ThemePaletteId = 'hearth';

export function isValidThemePalette(val: unknown): val is ThemePaletteId {
  return val === 'sapphire' || THEME_PALETTES.some((p) => p.id === val);
}

export function getStoredThemePalette(): ThemePaletteId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isValidThemePalette(raw)) return raw === 'sapphire' ? 'indigo' : raw;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_THEME_PALETTE;
}

export function applyThemePalette(id: ThemePaletteId): ThemePaletteId {
  const normalized: ThemePaletteId = id === 'sapphire' ? 'indigo' : id;
  const safeId = isValidThemePalette(normalized) ? normalized : DEFAULT_THEME_PALETTE;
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
