import { useEffect, useRef, useState } from 'react';
import type { PresenceViewer } from '../lib/presence';

interface PresenceAvatarsProps {
  /** Toàn bộ người đang xem (gồm cả bản thân) để hiển thị trong danh sách popover */
  viewers: PresenceViewer[];
  /** Những người xem khác (loại trừ phiên hiện tại) */
  others: PresenceViewer[];
  /** Số avatar tối đa hiển thị trực tiếp trước khi gom vào badge +N */
  maxVisible?: number;
}

/**
 * Hiển thị cụm avatar người đang xem tài liệu theo thời gian thực (kiểu Google Docs).
 * Tự động ẩn khi không có người xem nào khác để thanh công cụ luôn gọn gàng.
 */
export default function PresenceAvatars({
  viewers,
  others,
  maxVisible = 4,
}: PresenceAvatarsProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Đóng popover khi bấm ra ngoài hoặc nhấn phím Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (others.length === 0) return null;

  const visible = others.slice(0, maxVisible);
  const overflow = others.length - visible.length;

  // Sắp xếp danh sách trong popover: người khác lên trên, bản thân ở cuối
  const orderedList = [
    ...viewers.filter((v) => !v.isSelf),
    ...viewers.filter((v) => v.isSelf),
  ];

  const summaryLabel =
    others.length === 1
      ? `${others[0].name} đang xem tài liệu này`
      : `${others.length} người khác đang xem tài liệu này`;

  return (
    <div className="presence-wrap" ref={rootRef}>
      <button
        type="button"
        className={`presence-trigger ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={summaryLabel}
        title={summaryLabel}
      >
        <span className="presence-live-dot" aria-hidden="true" />
        <span className="presence-stack">
          {visible.map((viewer) => (
            <span
              key={viewer.sessionId}
              className="presence-avatar"
              style={{ backgroundColor: viewer.color }}
              title={viewer.isOwner ? `${viewer.name} (Chủ sở hữu)` : viewer.name}
            >
              <span className="presence-avatar-emoji" aria-hidden="true">
                {viewer.avatar}
              </span>
            </span>
          ))}
          {overflow > 0 && (
            <span className="presence-avatar presence-avatar-more">
              +{overflow}
            </span>
          )}
        </span>
      </button>

      {open && (
        <div
          className="presence-popover"
          role="dialog"
          aria-label="Danh sách người đang xem"
        >
          <div className="presence-popover-head">
            <span className="presence-live-dot" aria-hidden="true" />
            <span className="presence-popover-title">
              Đang xem ({viewers.length})
            </span>
          </div>
          <ul className="presence-list">
            {orderedList.map((viewer) => (
              <li key={viewer.sessionId} className="presence-list-item">
                <span
                  className="presence-avatar presence-avatar-sm"
                  style={{ backgroundColor: viewer.color }}
                  aria-hidden="true"
                >
                  <span className="presence-avatar-emoji">{viewer.avatar}</span>
                </span>
                <span className="presence-name">{viewer.name}</span>
                {viewer.isOwner && (
                  <span className="presence-role-tag presence-role-owner">
                    Chủ sở hữu
                  </span>
                )}
                {viewer.isSelf && (
                  <span className="presence-role-tag">Bạn</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
