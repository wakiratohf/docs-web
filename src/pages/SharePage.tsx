import { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { get, onValue, ref, update } from 'firebase/database';
import { Download, FileX, Type, ListTree, FoldHorizontal, UnfoldHorizontal, RotateCcw } from 'lucide-react';
import { auth, db } from '../lib/firebase';
import { sharedFolderContentWrites } from '../lib/sharedOwnerWrites';
import { canPublicEditDoc, writePublicDocContent } from '../lib/publicEdit';
import { resetHtmlFormState, resetMarkdownChecklists } from '../lib/htmlFormState';
import { useOwnerFolders } from '../hooks/useOwnerFolders';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useToast } from '../context/ToastContext';
import { useConfirm } from '../context/ConfirmContext';
import type { DocItem } from '../types';
import HtmlContent from '../components/HtmlContent';
import HtmlDocument from '../components/HtmlDocument';
import PdfViewer from '../components/PdfViewer';
import EmbedViewer from '../components/EmbedViewer';
import MarkdownPreview from '../components/MarkdownPreview';
import PublicDocEditor from '../components/PublicDocEditor';
import PublicEditBanner from '../components/PublicEditBanner';
import FullscreenViewer from '../components/FullscreenViewer';
import ThemeToggle from '../components/ThemeToggle';
import Spinner from '../components/Spinner';
import EmptyState from '../components/EmptyState';
import ReadingPreferencesModal from '../components/reading/ReadingPreferencesModal';
import TableOfContents from '../components/reading/TableOfContents';
import PresenceAvatars from '../components/PresenceAvatars';
import { useDocPresence } from '../hooks/useDocPresence';
import { useReadingPreferences } from '../hooks/useReadingPreferences';
import { extractTocFromHtml, extractTocFromMarkdown } from '../lib/toc';
import { downloadDocument } from '../lib/downloadHelpers';
import { formatDate } from '../lib/formatDate';
import {
  saveStoredSharedContent,
  clearStoredSharedContent,
  resolveSharedContent,
} from '../lib/sharedContentStorage';

interface SharedPayload {
  document: DocItem;
  ownerId: string;
}

type ViewState = 'loading' | 'ready' | 'notfound' | 'error';

export default function SharePage() {
  const { id } = useParams();
  const [state, setState] = useState<ViewState>('loading');
  const [doc, setDoc] = useState<DocItem | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [currentUid, setCurrentUid] = useState<string | null>(auth?.currentUser?.uid ?? null);
  const [hasLocalHighlights, setHasLocalHighlights] = useState(false);
  const originalContentRef = useRef<string>('');
  const currentUidRef = useRef<string | null>(currentUid);
  currentUidRef.current = currentUid;
  // Lưu snapshot gần nhất từ Firebase để đồng bộ lại nếu trạng thái đăng nhập đổi sau đó
  const latestPayloadRef = useRef<SharedPayload | null | undefined>(undefined);
  const getOwnerFolders = useOwnerFolders();
  const { toastError, toastSuccess } = useToast();
  const confirm = useConfirm();

  const applyServerPayload = useCallback(
    (val: SharedPayload | null, uid: string | null) => {
      if (!id) return;
      if (!val || !val.document) {
        setDoc(null);
        setOwnerId(null);
        setHasLocalHighlights(false);
        setState('notfound');
        return;
      }
      setOwnerId(val.ownerId);
      originalContentRef.current = val.document.content;

      const isUserOwner = Boolean(uid && uid === val.ownerId);

      if (isUserOwner || canPublicEditDoc(val.document)) {
        // Chủ sở hữu hoặc tài liệu đang cho sửa công khai: xóa cache local để ưu tiên 100% bản server
        clearStoredSharedContent(id);
        setHasLocalHighlights(false);
        setDoc(val.document);
      } else {
        // Người xem thông thường: khôi phục highlight cá nhân nếu bản gốc server chưa đổi;
        // nếu file vừa bị ghi đè/sửa trên server thì tự động lấy nội dung mới nhất.
        const resolved = resolveSharedContent(id, val.document.content);
        setHasLocalHighlights(resolved.hasLocalHighlights);
        setDoc({ ...val.document, content: resolved.content });
      }
      setState('ready');
    },
    [id],
  );

  // Lắng nghe trạng thái đăng nhập để xác định chính xác người xem có phải chủ sở hữu không
  useEffect(() => {
    if (!auth) return;
    return auth.onAuthStateChanged((user) => {
      const nextUid = user?.uid ?? null;
      currentUidRef.current = nextUid;
      setCurrentUid(nextUid);
      if (latestPayloadRef.current !== undefined) {
        applyServerPayload(latestPayloadRef.current, nextUid);
      }
    });
  }, [applyServerPayload]);

  const isOwner = Boolean(currentUid && ownerId && currentUid === ownerId);
  const canPublicEdit = canPublicEditDoc(doc);
  useDocumentTitle(doc?.title);
  const [editing, setEditing] = useState(false);
  const [formResetRev, setFormResetRev] = useState(0);
  // Trạng thái lưu tức thì khi người xem tick checklist / tô sáng ngay ở chế độ đọc
  const [quickSaveState, setQuickSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const quickSaveTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => window.clearTimeout(quickSaveTimerRef.current);
  }, []);

  const markSavedSoon = useCallback(() => {
    setQuickSaveState('saved');
    window.clearTimeout(quickSaveTimerRef.current);
    quickSaveTimerRef.current = window.setTimeout(() => setQuickSaveState('idle'), 2500);
  }, []);

  // Tự thoát chế độ chỉnh sửa nếu không còn là chủ sở hữu hoặc chủ sở hữu vừa tắt quyền sửa công khai.
  useEffect(() => {
    if ((!canPublicEdit || !isOwner) && editing) setEditing(false);
  }, [canPublicEdit, isOwner, editing]);

  // Bộ tùy chỉnh đọc công thái học (Font, Giấy ngà, Cỡ chữ, Giãn dòng, Chiều rộng)
  const { prefs, updatePrefs, resetPrefs, containerAttributes } = useReadingPreferences();
  const [showPrefs, setShowPrefs] = useState(false);
  const [showToc, setShowToc] = useState(false);

  // Lắng nghe realtime (onValue) trên shared/d/{id}: mỗi khi chủ sở hữu ghi đè file
  // hoặc chỉnh sửa nội dung, trang người xem tự động cập nhật ngầm mà không reload trang.
  useEffect(() => {
    latestPayloadRef.current = undefined;
    if (!db || !id) {
      setState('error');
      return;
    }
    setState('loading');
    const sharedRef = ref(db, `shared/d/${id}`);
    const unsub = onValue(
      sharedRef,
      (snap) => {
        const val = snap.val() as SharedPayload | null;
        latestPayloadRef.current = val;
        applyServerPayload(val, currentUidRef.current);
      },
      () => {
        setState('error');
      },
    );
    return () => {
      unsub();
    };
  }, [id, applyServerPayload]);

  // Xử lý cập nhật nội dung khi highlight (Kết hợp Firebase nếu là Chủ sở hữu & LocalStorage nếu là Người đọc)
  const handleContentChange = useCallback(
    (newContent: string) => {
      if (!doc || !id) return;

      // Cập nhật state UI ngay lập tức
      setDoc((prev) => (prev ? { ...prev, content: newContent } : null));

      // 1. Nếu là CHỦ SỞ HỮU: Lưu trực tiếp lên Firebase Database (multi-path update đồng bộ)
      if (isOwner && db && currentUid) {
        const database = db;
        const now = new Date().toISOString();
        const updatedDoc: DocItem = {
          ...doc,
          content: newContent,
          updatedAt: now,
        };
        originalContentRef.current = newContent;
        clearStoredSharedContent(id);
        setHasLocalHighlights(false);
        setQuickSaveState('saving');
        window.clearTimeout(quickSaveTimerRef.current);
        void (async () => {
          const writes: Record<string, unknown> = {
            [`users/${currentUid}/documents/${id}/content`]: newContent,
            [`users/${currentUid}/documents/${id}/updatedAt`]: now,
            [`shared/d/${id}`]: {
              document: updatedDoc,
              ownerId: currentUid,
            },
          };
          // Đồng bộ MỌI folder đang chia sẻ chứa tài liệu (folder trực tiếp + tổ tiên).
          const folders = await getOwnerFolders(database, currentUid);
          let fallbackFolderIds: string[] = [];
          if (folders === null && doc.folderId) {
            // Không đọc được cây folder ⇒ dự phòng: chỉ đồng bộ folder trực tiếp nếu đang chia sẻ.
            try {
              const folderOwnerSnap = await get(
                ref(database, `shared/f/${doc.folderId}/ownerId`),
              );
              if (folderOwnerSnap.val() === currentUid) fallbackFolderIds = [doc.folderId];
            } catch {
              // Bỏ qua nếu không kiểm tra được folder chia sẻ
            }
          }
          Object.assign(
            writes,
            sharedFolderContentWrites(folders, doc.folderId, id, newContent, now, fallbackFolderIds),
          );
          await update(ref(database), writes);
          markSavedSoon();
        })().catch(() => {
          setQuickSaveState('idle');
          toastError('Lưu thất bại — kiểm tra kết nối mạng.');
        });
      } else if (canPublicEditDoc(doc) && db) {
        // 2. Tài liệu bật chế độ cho phép người khác sửa (không cần đăng nhập): lưu thẳng lên Firebase
        originalContentRef.current = newContent;
        clearStoredSharedContent(id);
        setHasLocalHighlights(false);
        setQuickSaveState('saving');
        window.clearTimeout(quickSaveTimerRef.current);
        void writePublicDocContent({
          database: db,
          doc,
          content: newContent,
        })
          .then(markSavedSoon)
          .catch(() => {
            setQuickSaveState('idle');
            toastError('Lưu thất bại — kiểm tra kết nối mạng.');
          });
      } else {
        // 3. Nếu là NGƯỜI ĐỌC THƯỜNG (chỉ đọc): Lưu vào localStorage của trình duyệt người xem
        if (newContent === originalContentRef.current) {
          clearStoredSharedContent(id);
          setHasLocalHighlights(false);
        } else {
          saveStoredSharedContent(id, newContent, originalContentRef.current);
          setHasLocalHighlights(true);
        }
      }
    },
    [doc, id, isOwner, currentUid, getOwnerFolders, toastError, markSavedSoon],
  );

  // Đặt lại về bản gốc của tác giả (chỉ áp dụng cho người đọc có highlight cá nhân)
  const handleResetToOriginal = () => {
    if (!id || !doc) return;
    clearStoredSharedContent(id);
    setHasLocalHighlights(false);
    setDoc({ ...doc, content: originalContentRef.current });
  };

  // Đặt lại dữ liệu đã nhập trong form HTML hoặc checklist Markdown (có hộp thoại xác nhận)
  const handleResetFormData = useCallback(async () => {
    if (!doc) return;
    const ok = await confirm({
      title: 'Đặt lại dữ liệu đã nhập?',
      message:
        'Toàn bộ lựa chọn (checkbox, radio, checklist, nội dung đã điền) sẽ bị xóa để trả lời lại từ đầu và tự động lưu ngay.',
      confirmText: 'Đặt lại',
      cancelText: 'Hủy',
      danger: true,
    });
    if (!ok) return;

    const nextContent =
      doc.type === 'html'
        ? resetHtmlFormState(doc.content)
        : doc.type === 'markdown'
          ? resetMarkdownChecklists(doc.content)
          : doc.content;

    if (nextContent !== doc.content) {
      handleContentChange(nextContent);
    }
    setFormResetRev((r) => r + 1);
    toastSuccess('Đã đặt lại dữ liệu đã nhập.');
  }, [doc, confirm, handleContentChange, toastSuccess]);

  // Mục lục động tự trích xuất từ tiêu đề bài viết
  const tocItems = useMemo(() => {
    if (!doc || !doc.content) return [];
    if (doc.type === 'markdown') return extractTocFromMarkdown(doc.content);
    if (doc.type === 'note' || doc.type === 'html') return extractTocFromHtml(doc.content);
    return [];
  }, [doc]);

  // Theo dõi những người đang cùng xem tài liệu này theo thời gian thực
  const presence = useDocPresence({
    roomType: 'd',
    itemId: doc?.id,
    enabled: state === 'ready' && Boolean(doc),
    isOwner,
    displayName: isOwner ? auth?.currentUser?.displayName : undefined,
  });

  return (
    <div
      className="container share-view"
      data-reading-theme={prefs.theme !== 'app' ? prefs.theme : undefined}
    >
      <header className="share-header">
        {state === 'ready' && doc ? (
          <div className="share-header-info">
            <h1 className="share-title">{doc.title || '(không tiêu đề)'}</h1>
            <p className="share-doc-dates muted">
              {doc.author && (
                <span className="doc-date" title="Tác giả">
                  ✍ {doc.author}
                </span>
              )}
              <span className="doc-date" title="Thời gian cập nhật gần nhất">
                Sửa: {formatDate(doc.updatedAt)}
              </span>
              <span className="doc-date" title="Thời gian tạo">
                Tạo: {formatDate(doc.createdAt)}
              </span>
            </p>
          </div>
        ) : (
          <Link to="/" className="brand">
            📄 Docs Web
          </Link>
        )}

        <div className="share-header-actions" style={{ position: 'relative' }}>
          {/* Cụm avatar người đang cùng xem realtime */}
          <PresenceAvatars viewers={presence.viewers} others={presence.others} />

          {/* Nút bật/tắt mục lục TOC nếu bài viết có heading */}
          {tocItems.length > 0 && (
            <button
              type="button"
              className={`btn-icon btn-square ${showToc ? 'is-active' : ''}`}
              onClick={() => setShowToc((v) => !v)}
              title="Mục lục bài viết"
              aria-label="Mục lục bài viết"
            >
              <ListTree size={16} aria-hidden="true" />
            </button>
          )}

          {/* Nút bật/tắt nhanh độ rộng: Toàn màn hình (Full width) vs Thu hẹp vừa đọc (720px) */}
          <button
            type="button"
            className="btn-icon btn-square"
            onClick={() =>
              updatePrefs({ width: prefs.width === 'full' ? 'standard' : 'full' })
            }
            title={
              prefs.width === 'full'
                ? 'Thu hẹp vừa đọc (720px)'
                : 'Giãn toàn màn hình (Full width 100%)'
            }
            aria-label="Đổi chiều rộng đọc"
          >
            {prefs.width === 'full' ? (
              <FoldHorizontal size={16} aria-hidden="true" />
            ) : (
              <UnfoldHorizontal size={16} aria-hidden="true" />
            )}
          </button>

          {/* Nút mở Popover Tùy chỉnh đọc (Aa) */}
          <button
            type="button"
            className={`btn-icon btn-square ${showPrefs ? 'is-active' : ''}`}
            onClick={() => setShowPrefs((v) => !v)}
            title="Tùy chỉnh trải nghiệm đọc (Phông chữ, Giấy ngà, Cỡ chữ)"
            aria-label="Tùy chỉnh đọc"
          >
            <Type size={16} aria-hidden="true" />
          </button>

          {/* Popover tùy chỉnh đọc */}
          <ReadingPreferencesModal
            open={showPrefs}
            prefs={prefs}
            onUpdate={updatePrefs}
            onReset={resetPrefs}
            onClose={() => setShowPrefs(false)}
          />

          {/* Nút đặt lại bản gốc nếu người đọc thông thường có tô sáng cá nhân */}
          {!isOwner && !canPublicEdit && hasLocalHighlights && (
            <button
              type="button"
              className="btn-icon"
              onClick={handleResetToOriginal}
              title="Xóa các điểm tô sáng cá nhân và quay về bản gốc của tác giả"
              aria-label="Đặt lại bản gốc"
              style={{ fontSize: 13, gap: 4 }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Bản gốc</span>
            </button>
          )}

          {state === 'ready' && doc && doc.type !== 'pdf' && doc.type !== 'embed' && (
            <button
              type="button"
              className="share-download-btn btn-icon"
              onClick={() => downloadDocument(doc)}
              title="Tải tài liệu này về máy"
            >
              <Download size={16} aria-hidden="true" /> Tải về
            </button>
          )}

          <ThemeToggle />
          {isOwner ? (
            <span
              className="badge"
              style={{
                backgroundColor: 'rgba(34, 197, 94, 0.15)',
                color: '#16a34a',
                border: '1px solid rgba(34, 197, 94, 0.3)',
              }}
              title={
                canPublicEdit
                  ? 'Bạn là chủ sở hữu · Tài liệu đang mở cho người khác chỉnh sửa và tự động lưu'
                  : 'Bạn là chủ sở hữu, mọi tô sáng sẽ được tự động lưu và đồng bộ lên server'
              }
            >
              {canPublicEdit ? 'Chủ sở hữu · Đang mở sửa công khai' : 'Chủ sở hữu · Đồng bộ tự động'}
            </span>
          ) : canPublicEdit ? (
            <span
              className="badge badge-public-edit"
              title="Mọi thay đổi bạn nhập sẽ tự động lưu lên server mà không cần đăng nhập"
            >
              Công khai · Cho phép sửa
            </span>
          ) : (
            <span className="badge badge-shared">Chia sẻ công khai · chỉ đọc</span>
          )}
        </div>
      </header>

      {state === 'loading' && <Spinner />}
      {state === 'error' && (
        <p className="warn">Không tải được tài liệu (cấu hình Firebase hoặc mạng).</p>
      )}
      {state === 'notfound' && (
        <EmptyState
          icon={<FileX size={40} aria-hidden="true" />}
          title="Tài liệu không khả dụng"
          description="Tài liệu không tồn tại hoặc chủ sở hữu đã ngừng chia sẻ."
        />
      )}

      {state === 'ready' && doc && (
        <article className="share-doc reading-doc-container" {...containerAttributes}>
          {/* Mục lục động (hiển thị khi bấm nút mục lục hoặc mặc định trên bài dài) */}
          {showToc && tocItems.length > 0 && (
            <TableOfContents items={tocItems} onClose={() => setShowToc(false)} />
          )}

          {canPublicEdit && !editing && (
            <PublicEditBanner
              saveState={quickSaveState}
              onStartEdit={isOwner ? () => setEditing(true) : undefined}
              onReset={
                doc.type === 'html' || doc.type === 'markdown'
                  ? () => void handleResetFormData()
                  : undefined
              }
            />
          )}

          {editing && isOwner && canPublicEdit ? (
            <PublicDocEditor
              key={doc.id}
              doc={doc}
              onSaveContent={handleContentChange}
              onDone={() => setEditing(false)}
            />
          ) : (
            <FullscreenViewer label="Xem toàn màn hình">
              {doc.type === 'pdf' ? (
                <PdfViewer fileId={doc.content} />
              ) : doc.type === 'embed' ? (
                <EmbedViewer value={doc.content} />
              ) : doc.type === 'note' ? (
                <HtmlContent
                  value={doc.content}
                  onContentChange={handleContentChange}
                />
              ) : doc.type === 'html' ? (
                <HtmlDocument
                  key={formResetRev}
                  value={doc.content}
                  onContentChange={isOwner || canPublicEdit ? handleContentChange : undefined}
                />
              ) : (
                <MarkdownPreview
                  content={doc.content}
                  onContentChange={handleContentChange}
                />
              )}
            </FullscreenViewer>
          )}
        </article>
      )}
    </div>
  );
}
