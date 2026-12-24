import React from 'react';
import type { ModalSpec } from '../types';

export function SmartModal({
  spec,
  onCancel,
  onConfirm,
}: {
  spec: ModalSpec;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-backdrop" onClick={onCancel} role="dialog" aria-modal="true">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className={`modal-pill tone-${spec.tone}`} />
        <h2 className="modal-title">{spec.title}</h2>
        <p className="modal-message">{spec.message}</p>
        <div className="modal-actions">
          <button type="button" className="btn-modal-cancel" onClick={onCancel}>
            {spec.cancelText}
          </button>
          <button type="button" className={`btn-modal-confirm tone-${spec.tone}`} onClick={onConfirm}>
            {spec.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
