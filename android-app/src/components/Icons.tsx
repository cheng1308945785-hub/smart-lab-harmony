import React from 'react';
import type { TabKey } from '../types';

export interface NavTabMeta {
  key: TabKey;
  title: string;
  shortTitle: string;
}

export const NAV_TABS: NavTabMeta[] = [
  { key: 'dashboard', title: '实验室概览', shortTitle: '概览' },
  { key: 'control', title: '远程控制', shortTitle: '控制' },
  { key: 'alarms', title: '阈值与告警', shortTitle: '告警' },
  { key: 'history', title: '趋势与审计', shortTitle: '历史' },
  { key: 'account', title: '账号与设置', shortTitle: '设置' },
];

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <i className="b1" />
      <i className="b2" />
      <i className="b3" />
    </span>
  );
}

export type ChipTone = 'primary' | 'safe' | 'warn' | 'critical' | 'muted' | 'surface';

export function Chip({ children, tone = 'primary' }: { children: React.ReactNode; tone?: ChipTone }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

export type UiIconName =
  | 'camera'
  | 'eye'
  | 'speaker'
  | 'flashlight'
  | 'gear'
  | 'users'
  | 'edit'
  | 'download'
  | 'refresh'
  | 'plus'
  | 'close'
  | 'expand'
  | 'bell'
  | 'display'
  | 'thermometer'
  | 'drop'
  | 'flame'
  | 'waveform'
  | 'shield'
  | 'radio'
  | 'back'
  | 'play'
  | 'stop'
  | 'mic'
  | 'battery'
  | 'chevronRight'
  | 'chevronDown';

export function UiIcon({
  name,
  size = 16,
  className = '',
}: {
  name: UiIconName;
  size?: number;
  className?: string;
}) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: `ui-svg ${className}`.trim(),
    'aria-hidden': true as const,
  };

  switch (name) {
    case 'camera':
      return (
        <svg {...props}>
          <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.9l1.2-1.8A1.5 1.5 0 0 1 10.85 3.5h2.3a1.5 1.5 0 0 1 1.25.7L15.6 6h1.9A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5z" />
          <circle cx="12" cy="12.5" r="3.2" />
        </svg>
      );
    case 'eye':
      return (
        <svg {...props}>
          <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
          <circle cx="12" cy="12" r="2.8" />
        </svg>
      );
    case 'speaker':
      return (
        <svg {...props}>
          <polygon points="4 9.5 8.5 9.5 13 5.5 13 18.5 8.5 14.5 4 14.5" />
          <path d="M16.5 8.8a4.5 4.5 0 0 1 0 6.4" />
          <path d="M19.2 6.2a8 8 0 0 1 0 11.6" />
        </svg>
      );
    case 'flashlight':
      return (
        <svg {...props}>
          <polygon points="13 2.5 5.5 13 11.5 13 10.5 21.5 18.5 11 12.5 11 13 2.5" />
        </svg>
      );
    case 'gear':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case 'users':
      return (
        <svg {...props}>
          <path d="M16 19.5v-1.2a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.3v1.2" />
          <circle cx="10" cy="8.5" r="3.2" />
          <path d="M20 19.5v-1a3.2 3.2 0 0 0-2.4-3.1" />
          <path d="M15.2 5.4a3.2 3.2 0 0 1 0 6.2" />
        </svg>
      );
    case 'edit':
      return (
        <svg {...props}>
          <path d="M12 20h8" />
          <path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8.8 18.2 4.5 19.5l1.3-4.3L16.5 4.5z" />
        </svg>
      );
    case 'download':
      return (
        <svg {...props}>
          <path d="M12 4v11" />
          <polyline points="7.5 11.5 12 16 16.5 11.5" />
          <path d="M4.5 19.5h15" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...props}>
          <path d="M20 11a8 8 0 1 0 2 5.3" />
          <polyline points="20 4.5 20 11 13.5 11" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...props}>
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      );
    case 'close':
      return (
        <svg {...props}>
          <line x1="6" y1="6" x2="18" y2="18" />
          <line x1="18" y1="6" x2="6" y2="18" />
        </svg>
      );
    case 'expand':
      return (
        <svg {...props}>
          <polyline points="15 4 20 4 20 9" />
          <polyline points="9 20 4 20 4 15" />
          <line x1="20" y1="4" x2="14" y2="10" />
          <line x1="4" y1="20" x2="10" y2="14" />
        </svg>
      );
    case 'bell':
      return (
        <svg {...props}>
          <path d="M18 8.75a6 6 0 1 0-12 0c0 5-2 6.5-2 6.5h16s-2-1.5-2-6.5" />
          <path d="M9.8 18.75a2.35 2.35 0 0 0 4.4 0" />
        </svg>
      );
    case 'display':
      return (
        <svg {...props}>
          <rect x="3" y="4.5" width="18" height="12" rx="2" />
          <line x1="8.5" y1="20" x2="15.5" y2="20" />
          <line x1="12" y1="16.5" x2="12" y2="20" />
        </svg>
      );
    case 'thermometer':
      return (
        <svg {...props}>
          <path d="M14 14.76V5a2 2 0 1 0-4 0v9.76a4 4 0 1 0 4 0z" />
        </svg>
      );
    case 'drop':
      return (
        <svg {...props}>
          <path d="M12 3.5C12 3.5 6 10.2 6 14.5a6 6 0 1 0 12 0C18 10.2 12 3.5 12 3.5z" />
        </svg>
      );
    case 'flame':
      return (
        <svg {...props}>
          <path d="M12 3c2.5 2.8 5.5 6 5.5 10a5.5 5.5 0 1 1-11 0c0-2.1.9-4.1 2.2-5.7.2 1.7 1.1 2.7 2.2 3.1C10.5 7.7 11.2 5.2 12 3z" />
        </svg>
      );
    case 'waveform':
      return (
        <svg {...props}>
          <path d="M3 12h3l2.2-6.5L12 18.5l2.8-9L17 12h4" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...props}>
          <path d="M12 3l7 3v5.5c0 4.7-3 8-7 9.5-4-1.5-7-4.8-7-9.5V6l7-3z" />
          <polyline points="9 12 11.2 14.2 15.5 9.8" />
        </svg>
      );
    case 'radio':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="2" />
          <path d="M16.2 7.8a6 6 0 0 1 0 8.4" />
          <path d="M7.8 16.2a6 6 0 0 1 0-8.4" />
          <path d="M19.1 4.9a10 10 0 0 1 0 14.2" />
          <path d="M4.9 19.1a10 10 0 0 1 0-14.2" />
        </svg>
      );
    case 'back':
      return (
        <svg {...props}>
          <polyline points="15 5 8 12 15 19" />
        </svg>
      );
    case 'play':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <polygon points="7 5 19 12 7 19 7 5" />
        </svg>
      );
    case 'stop':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <rect x="6" y="6" width="12" height="12" rx="2.5" />
        </svg>
      );
    case 'mic':
      return (
        <svg {...props}>
          <rect x="9" y="3.5" width="6" height="10" rx="3" />
          <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
          <line x1="12" y1="18" x2="12" y2="21" />
        </svg>
      );
    case 'battery':
      return (
        <svg {...props}>
          <rect x="3" y="7" width="16" height="10" rx="2" />
          <line x1="21" y1="10" x2="21" y2="14" />
        </svg>
      );
    case 'chevronRight':
      return (
        <svg {...props}>
          <polyline points="9 6 15 12 9 18" />
        </svg>
      );
    case 'chevronDown':
      return (
        <svg {...props}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      );
  }
}

/**
 * Clean 24x24 outline/filled paired SVG icons matching HarmonyOS SymbolGlyph style.
 */
export function NavIcon({ tab, active }: { tab: TabKey; active: boolean }) {
  const strokeWidth = active ? 0 : 1.85;
  switch (tab) {
    case 'dashboard':
      return active ? (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="currentColor" aria-hidden="true">
          <rect x="3" y="3" width="8" height="8" rx="2.2" />
          <rect x="13" y="3" width="8" height="8" rx="2.2" />
          <rect x="3" y="13" width="8" height="8" rx="2.2" />
          <rect x="13" y="13" width="8" height="8" rx="2.2" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="none" stroke="currentColor" strokeWidth={strokeWidth} aria-hidden="true">
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
        </svg>
      );
    case 'control':
      return active ? (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="currentColor" aria-hidden="true">
          <path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm1.5 6.5a1 1 0 0 0 0 2h4.18a2.25 2.25 0 0 0 4.14 0h2.68a1 1 0 1 0 0-2h-2.68a2.25 2.25 0 0 0-4.14 0H6.5zm0 5a1 1 0 0 0 0 2h2.18a2.25 2.25 0 0 0 4.14 0h4.68a1 1 0 1 0 0-2h-4.68a2.25 2.25 0 0 0-4.14 0H6.5z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
          <line x1="7" y1="9.5" x2="10.5" y2="9.5" />
          <circle cx="12.75" cy="9.5" r="2" />
          <line x1="14.75" y1="9.5" x2="17" y2="9.5" />
          <line x1="7" y1="14.5" x2="8.75" y2="14.5" />
          <circle cx="10.75" cy="14.5" r="2" />
          <line x1="12.75" y1="14.5" x2="17" y2="14.5" />
        </svg>
      );
    case 'alarms':
      return active ? (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="currentColor" aria-hidden="true">
          <path d="M12 2.75a6.25 6.25 0 0 0-6.25 6.25v3.3c0 .84-.3 1.66-.85 2.3l-.92 1.07A1.25 1.25 0 0 0 4.93 17.75h14.14a1.25 1.25 0 0 0 .95-2.08l-.92-1.07a3.5 3.5 0 0 1-.85-2.3V9A6.25 6.25 0 0 0 12 2.75zm-2.4 16.5a2.5 2.5 0 0 0 4.8 0H9.6z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8.75a6 6 0 1 0-12 0c0 5-2 6.5-2 6.5h16s-2-1.5-2-6.5" />
          <path d="M9.8 18.75a2.35 2.35 0 0 0 4.4 0" />
        </svg>
      );
    case 'history':
      return active ? (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="currentColor" aria-hidden="true">
          <path d="M12 2.75a9.25 9.25 0 1 0 0 18.5 9.25 9.25 0 0 0 0-18.5zm.9 4.5v4.3l2.95 1.75a.9.9 0 1 1-.92 1.55l-3.4-2.02a.9.9 0 0 1-.43-.77V7.25a.9.9 0 0 1 1.8 0z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <polyline points="12 7.5 12 12 15.2 13.8" />
        </svg>
      );
    case 'account':
      return active ? (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="8" r="4.25" />
          <path d="M4.5 19.75c0-3.3 3.36-5.5 7.5-5.5s7.5 2.2 7.5 5.5a1.25 1.25 0 0 1-1.25 1.25H5.75A1.25 1.25 0 0 1 4.5 19.75z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="nav-svg" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="3.75" />
          <path d="M5 19.5c.6-3.1 3.3-5 7-5s6.4 1.9 7 5" />
        </svg>
      );
  }
}
