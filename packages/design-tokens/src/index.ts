export type ThemeMode = 'light' | 'dark';

export const fontFamily = {
  sans: "'IBM Plex Sans', 'Segoe UI', system-ui, -apple-system, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
} as const;

export const fontSize = {
  xs: '11px',
  sm: '12px',
  md: '13px',
  base: '14px',
  lg: '16px',
  xl: '18px',
  xxl: '22px',
} as const;

export const fontWeight = { regular: 400, medium: 500, semibold: 600 } as const;

export const lineHeight = { tight: 1.25, normal: 1.45 } as const;

export const space = {
  0: '0',
  1: '4px',
  2: '8px',
  3: '12px',
  4: '16px',
  5: '20px',
  6: '24px',
  8: '32px',
  10: '40px',
  12: '48px',
} as const;

export const radius = { none: '0', sm: '2px', md: '4px', lg: '6px', pill: '999px' } as const;

export const layout = {
  sidebarWidth: '248px',
  sidebarCollapsedWidth: '60px',
  topbarHeight: '52px',
  contentMaxWidth: '1600px',
  tableRowHeight: '36px',
} as const;

export interface ColorScheme {
  canvas: string;
  surface: string;
  surfaceSubtle: string;
  surfaceHover: string;
  surfaceSelected: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textInverse: string;
  accent: string;
  accentHover: string;
  accentSubtle: string;
  accentOn: string;
  focusRing: string;
  positive: string;
  positiveSubtle: string;
  negative: string;
  negativeSubtle: string;
  warning: string;
  warningSubtle: string;
  info: string;
  infoSubtle: string;
  neutralBadge: string;
  neutralBadgeText: string;
  chromeBg: string;
  chromeBgRaised: string;
  chromeBorder: string;
  chromeText: string;
  chromeTextMuted: string;
  chromeTextActive: string;
  chromeActiveBg: string;
  chromeIndicator: string;
  skeleton: string;
  overlay: string;
}

export const colors: Record<ThemeMode, ColorScheme> = {
  light: {
    canvas: '#F3F4F6',
    surface: '#FFFFFF',
    surfaceSubtle: '#F7F8FA',
    surfaceHover: '#F1F4F7',
    surfaceSelected: '#E8F2EE',
    border: '#DCE0E5',
    borderStrong: '#BFC6CF',
    textPrimary: '#151A21',
    textSecondary: '#46505C',
    textMuted: '#5F6975',
    textInverse: '#FFFFFF',
    accent: '#0E7458',
    accentHover: '#0A5E47',
    accentSubtle: '#E3F1EC',
    accentOn: '#FFFFFF',
    focusRing: '#2A6FDB',
    positive: '#0E7458',
    positiveSubtle: '#E3F1EC',
    negative: '#B42318',
    negativeSubtle: '#FBEAE8',
    warning: '#8F5200',
    warningSubtle: '#FBF0DC',
    info: '#1F5799',
    infoSubtle: '#E6EEF8',
    neutralBadge: '#ECEFF2',
    neutralBadgeText: '#3B4450',
    chromeBg: '#101823',
    chromeBgRaised: '#172231',
    chromeBorder: '#223042',
    chromeText: '#C5CFDB',
    chromeTextMuted: '#8C9AAB',
    chromeTextActive: '#FFFFFF',
    chromeActiveBg: '#1D2B3C',
    chromeIndicator: '#3FBF93',
    skeleton: '#E7EAEE',
    overlay: 'rgba(16, 24, 35, 0.45)',
  },
  dark: {
    canvas: '#0C1219',
    surface: '#131B25',
    surfaceSubtle: '#18222E',
    surfaceHover: '#1C2735',
    surfaceSelected: '#16302A',
    border: '#253242',
    borderStrong: '#344456',
    textPrimary: '#E5EAF0',
    textSecondary: '#AEB9C6',
    textMuted: '#909DAD',
    textInverse: '#0C1219',
    accent: '#3BB78E',
    accentHover: '#55C9A2',
    accentSubtle: '#15302A',
    accentOn: '#06120E',
    focusRing: '#6EA2F0',
    positive: '#4CC39B',
    positiveSubtle: '#15302A',
    negative: '#F2877D',
    negativeSubtle: '#3A1D1D',
    warning: '#E5B055',
    warningSubtle: '#33281A',
    info: '#7FB0EE',
    infoSubtle: '#1A2A40',
    neutralBadge: '#222E3C',
    neutralBadgeText: '#C3CCD7',
    chromeBg: '#080D13',
    chromeBgRaised: '#0F161F',
    chromeBorder: '#1B2633',
    chromeText: '#BAC5D2',
    chromeTextMuted: '#7F8D9E',
    chromeTextActive: '#FFFFFF',
    chromeActiveBg: '#172231',
    chromeIndicator: '#3BB78E',
    skeleton: '#1E2936',
    overlay: 'rgba(0, 0, 0, 0.55)',
  },
};

export const elevation: Record<ThemeMode, { none: string; raised: string; overlay: string }> = {
  light: {
    none: 'none',
    raised: '0 1px 2px rgba(16, 24, 35, 0.06)',
    overlay: '0 8px 24px rgba(16, 24, 35, 0.16), 0 1px 3px rgba(16, 24, 35, 0.08)',
  },
  dark: {
    none: 'none',
    raised: '0 1px 2px rgba(0, 0, 0, 0.4)',
    overlay: '0 8px 24px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4)',
  },
};

export interface ChartPalette {
  categorical: readonly string[];
  positive: string;
  negative: string;
  projected: string;
  realized: string;
  contracted: string;
  consumed: string;
  axis: string;
  grid: string;
  label: string;
  tooltipBg: string;
  tooltipText: string;
}

export const chart: Record<ThemeMode, ChartPalette> = {
  light: {
    categorical: ['#1F4E79', '#13896A', '#C08A2E', '#6C8EAD', '#7A5C99', '#A0522D', '#5E6B78'],
    positive: '#13896A',
    negative: '#B42318',
    projected: '#8FA6BD',
    realized: '#1F4E79',
    contracted: '#8FA6BD',
    consumed: '#13896A',
    axis: '#BFC6CF',
    grid: '#E8EBEF',
    label: '#5F6975',
    tooltipBg: '#151A21',
    tooltipText: '#FFFFFF',
  },
  dark: {
    categorical: ['#6EA2D8', '#3BB78E', '#E0AE57', '#9DB6CE', '#AF92CF', '#D98B62', '#98A4B2'],
    positive: '#4CC39B',
    negative: '#F2877D',
    projected: '#5C7189',
    realized: '#6EA2D8',
    contracted: '#5C7189',
    consumed: '#3BB78E',
    axis: '#344456',
    grid: '#1F2A37',
    label: '#909DAD',
    tooltipBg: '#E5EAF0',
    tooltipText: '#0C1219',
  },
};

export const motion = { fast: '120ms', normal: '180ms', easing: 'cubic-bezier(0.2, 0, 0, 1)' } as const;

export const tokens = { fontFamily, fontSize, fontWeight, lineHeight, space, radius, layout, colors, elevation, chart, motion };
export default tokens;
