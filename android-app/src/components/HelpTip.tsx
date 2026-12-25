import React from 'react';
import type { ModalRequest } from '../types';

export function HelpTip({
  title,
  body,
  onOpenModal,
  dark = false,
}: {
  title: string;
  body: string;
  onOpenModal?: ModalRequest;
  dark?: boolean;
}) {
  return (
    <button
      type="button"
      className={`help-tip-btn ${dark ? 'help-tip-dark' : ''}`}
      aria-label={`功能说明：${title}`}
      title={title}
      onClick={(event) => {
        event.stopPropagation();
        if (onOpenModal) {
          onOpenModal(
            {
              title,
              message: body,
              confirmText: '我知道了',
              cancelText: '关闭',
              tone: 'primary',
            },
            () => {},
          );
        }
      }}
    >
      ?
    </button>
  );
}

export function ToastBanner({
  toast,
}: {
  toast: { text: string; tone: 'primary' | 'safe' | 'warn' | 'critical' } | null;
}) {
  if (!toast) return null;
  return (
    <div className={`toast-banner toast-${toast.tone}`} role="status" aria-live="polite">
      <span className="toast-dot" />
      <span>{toast.text}</span>
    </div>
  );
}
