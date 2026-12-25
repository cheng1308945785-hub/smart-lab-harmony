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
  symbol: Resource;
  activeSymbol: Resource;
}

// HarmonyOS native system symbols (outline + filled pair, pixel-centered across DPIs).
export const NAV_TABS: NavTabItem[] = [
  { key: 'dashboard', title: '实验室概览', shortTitle: '概览',
    symbol: $r('sys.symbol.square_grid_2x2'), activeSymbol: $r('sys.symbol.square_fill_grid_2x2') },
  { key: 'control', title: '远程控制', shortTitle: '控制',
    symbol: $r('sys.symbol.slider_horizontal_2_square'), activeSymbol: $r('sys.symbol.slider_horizontal_2_square_fill') },
  { key: 'alarms', title: '阈值与告警', shortTitle: '告警',
    symbol: $r('sys.symbol.bell'), activeSymbol: $r('sys.symbol.bell_fill') },
  { key: 'history', title: '趋势与审计', shortTitle: '历史',
    symbol: $r('sys.symbol.clock'), activeSymbol: $r('sys.symbol.clock_fill') },
  { key: 'account', title: '账号与设置', shortTitle: '设置',
    symbol: $r('sys.symbol.person'), activeSymbol: $r('sys.symbol.person_fill') }
];

export function sensorName(key: string): string {
  if (key === 'temp') return '温度';
  if (key === 'humi') return '湿度';
  if (key === 'smoke') return '烟雾';
  if (key === 'pir') return '人体红外';
  if (key === 'light') return '光照';
  if (key === 'vib') return '仪器震动';
  if (key === 'noise') return '运行噪音';
  return key;
}

export function qualityLabel(value: string): string {
  if (value === 'ok') return '正常';
  if (value.startsWith('warm')) return '预热中';
  return value || '待接入';
}

export function roleLabel(role: string): string {
  if (role === 'owner') return '拥有者 Owner';
  if (role === 'operator') return '操作员 Operator';
  if (role === 'viewer') return '只读 Viewer';
  return role || '--';
}

export function nodeKindLabel(kind: string | null | undefined): string {
  if (kind === 'hi3861') return '环境盒 Hi3861';
  if (kind === 'phone') return '手机声振节点';
  return '传感节点';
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
