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
