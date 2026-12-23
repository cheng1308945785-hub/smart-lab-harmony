export class LabTheme {
  readonly canvas: string = '#F4F6FA';
  readonly surface: string = '#FFFFFF';
  readonly line: string = '#E5EBF3';
  readonly muted: string = '#F1F5F9';
  readonly primary: string = '#0066FF';
  readonly tint: string = '#EBF3FF';
  readonly safe: string = '#059669';
  readonly safeTint: string = '#ECFDF5';
  readonly warn: string = '#D97706';
  readonly warnTint: string = '#FFFBEB';
  readonly critical: string = '#E11D48';
  readonly criticalTint: string = '#FFF1F2';
  readonly ink: string = '#0F172A';
  readonly secondary: string = '#475569';
  readonly quiet: string = '#94A3B8';
  readonly shadow: ShadowOptions = { radius: 20, color: '#0F172A0D', offsetX: 0, offsetY: 6 };
  readonly card: number = 20;
  readonly inner: number = 14;
  readonly pill: number = 99;
}

export const THEME: LabTheme = new LabTheme();

export interface NavTabItem {
  key: string;
  title: string;
  shortTitle: string;
  path: string;
}

// Line icons on a 24 × 24 vp canvas.
export const NAV_TABS: NavTabItem[] = [
  { key: 'dashboard', title: '实验室概览', shortTitle: '概览',
    path: 'M3 4H10V12H3Z M14 4H21V9H14Z M3 16H10V21H3Z M14 13H21V21H14Z' },
  { key: 'control', title: '远程控制', shortTitle: '控制',
    path: 'M3 7H6 M12 7H21 M3 17H12 M18 17H21 M6 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0 M12 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0' },
  { key: 'alarms', title: '阈值与告警', shortTitle: '告警',
    path: 'M4 17Q6 14 6 10Q6 4 12 4Q18 4 18 10Q18 14 20 17Z M10 20Q12 23 14 20 M12 2V4' },
  { key: 'history', title: '趋势与审计', shortTitle: '历史',
    path: 'M3 3V21H22 M6 15L11 10L15 13L21 5' },
  { key: 'account', title: '账号与设置', shortTitle: '设置',
    path: 'M8 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0 M4 21Q4 14 12 14Q20 14 20 21Z' }
];

export function sensorName(key: string): string {
  if (key === 'temp') return '温度';
  if (key === 'humi') return '湿度';
  if (key === 'smoke') return '烟雾';
  if (key === 'pir') return '人体红外';
  if (key === 'light') return '光照';
  return key;
}

export function qualityLabel(value: string): string {
  if (value === 'ok') return '正常';
  if (value.startsWith('warm')) return '预热中';
  return value || '待接入';
}

@Builder
export function Chip(label: string, ink: string, fill: string) {
  Text(label).fontSize(12).fontWeight(FontWeight.Medium).fontColor(ink)
    .padding({ left: 10, right: 10, top: 5, bottom: 5 }).backgroundColor(fill).borderRadius(THEME.pill)
}

@Builder
export function BrandMark() {
  Row({ space: 3 }) {
    ForEach([12, 23, 17], (size: number) => {
      Row().width(4).height(size).borderRadius(2).backgroundColor(THEME.surface)
    })
  }.justifyContent(FlexAlign.Center).width(40).height(40).borderRadius(13).backgroundColor(THEME.primary)
}
