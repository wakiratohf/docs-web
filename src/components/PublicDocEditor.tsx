import { useEffect, useRef, useState } from 'react';
import { Check, Eye, Loader2, Pencil } from 'lucide-react';
import type { DocItem } from '../types';
import NoteEditor from './NoteEditor';

/**
 * Trình soạn thảo nhẹ dành cho trang chia sẻ công khai (/share/d/:id và /share/f/:id/:docId)
 * khi tài liệu được bật `allowPublicEdit` (cho phép người khác chỉnh sửa không cần đăng nhập).
 *
 * Dùng cùng mẫu `lastSyncedRef` + `inFlightRef` + debounce 600ms như DocumentEditor để:
 *  - Không nhảy con trỏ khi Firebase dội ngược bản ghi của chính mình.
 *  - Tự cập nhật nếu có người khác hoặc chủ sở hữu vừa sửa từ nơi khác.
 *  - Flush phần thay đổi còn treo khi bấm "Xem trước" hoặc rời trang.
 */
export default function PublicDocEditor({
  doc,
  onSaveContent,
  onDone,
}: {
  doc: DocItem;
  onSaveContent: (newContent: string) => void;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(doc.content);
  const [remoteRev, setRemoteRev] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const timerRef = useRef<number | undefined>(undefined);
  const savedTimerRef = useRef<number | undefined>(undefined);
  const pendingRef = useRef<string | null>(null);
  const lastSyncedRef = useRef({ id: doc.id, content: doc.content });
  const inFlightRef = useRef(new Set<string>());
  const onSaveRef = useRef(onSaveContent);
  onSaveRef.current = onSaveContent;

  const commit = (nextContent: string) => {
    lastSyncedRef.current.content = nextContent;
    inFlightRef.current.add(nextContent);
    onSaveRef.current(nextContent);
  };

  const flush = () => {
    if (pendingRef.current !== null) {
      const next = pendingRef.current;
      pendingRef.current = null;
      commit(next);
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  // Đồng bộ khi đổi tài liệu hoặc khi có thay đổi từ bên ngoài (không phải echo của chính mình).
  useEffect(() => {
    if (doc.id !== lastSyncedRef.current.id) {
      lastSyncedRef.current = { id: doc.id, content: doc.content };
      inFlightRef.current.clear();
      pendingRef.current = null;
      setDraft(doc.content);
      setRemoteRev((r) => r + 1);
      return;
    }
    if (doc.content === lastSyncedRef.current.content) {
      inFlightRef.current.clear();
    } else if (inFlightRef.current.has(doc.content)) {
      inFlightRef.current.delete(doc.content);
    } else {
      inFlightRef.current.clear();
      lastSyncedRef.current.content = doc.content;
      if (pendingRef.current === null) {
        setDraft(doc.content);
        setRemoteRev((r) => r + 1);
      }
    }
  }, [doc.id, doc.content]);

  // Flush phần thay đổi còn treo khi unmount.
  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
      window.clearTimeout(savedTimerRef.current);
      flushRef.current();
    };
  }, []);

  const handleChange = (nextContent: string) => {
    setDraft(nextContent);
    pendingRef.current = nextContent;
    setSaveState('saving');
    window.clearTimeout(timerRef.current);
    window.clearTimeout(savedTimerRef.current);
    timerRef.current = window.setTimeout(() => {
      flushRef.current();
      setSaveState('saved');
      savedTimerRef.current = window.setTimeout(() => setSaveState('idle'), 2000);
    }, 600);
  };

  const handleDone = () => {
    window.clearTimeout(timerRef.current);
    window.clearTimeout(savedTimerRef.current);
    flush();
    onDone();
  };

  return (
    <div className="public-editor">
      <div className="public-editor-bar">
        <span className="public-editor-bar-info">
          <Pencil size={14} aria-hidden="true" />
          <span>Đang chỉnh sửa công khai · Tự động lưu không cần đăng nhập</span>
        </span>
        <div className="public-editor-bar-actions">
          {saveState !== 'idle' && (
            <span
              className={`save-indicator ${saveState === 'saved' ? 'is-saved' : ''}`}
              aria-live="polite"
            >
              {saveState === 'saving' ? (
                <>
                  <Loader2 className="spin" size={14} aria-hidden="true" /> Đang lưu…
                </>
              ) : (
                <>
                  <Check size={14} aria-hidden="true" /> Đã lưu
                </>
              )}
            </span>
          )}
          <button
            type="button"
            className="btn-icon primary"
            onClick={handleDone}
            title="Hoàn tất chỉnh sửa và quay lại xem tài liệu"
          >
            <Eye size={15} aria-hidden="true" /> Xem trước
          </button>
        </div>
      </div>

      {doc.type === 'note' ? (
        <NoteEditor key={remoteRev} value={draft} onChange={handleChange} />
      ) : (
        <textarea
          className="md-textarea"
          aria-label="Nội dung tài liệu"
          value={draft}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={
            doc.type === 'html'
              ? '<h1>Tiêu đề</h1>\n\n<p>Nhập nội dung HTML ở đây…</p>'
              : '# Tiêu đề\n\nNhập nội dung Markdown ở đây…'
          }
        />
      )}
    </div>
  );
}
