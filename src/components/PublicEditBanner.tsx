import { Check, Loader2, Pencil, RotateCcw } from 'lucide-react';

/**
 * Dải thông báo đặt ngay đầu nội dung trên trang chia sẻ công khai khi tài liệu
 * đang bật `allowPublicEdit`, giúp người đọc/người điền form nhận biết ngay rằng
 * mọi thao tác (chỉnh sửa, tick checklist, tô sáng) sẽ tự động lưu lên server
 * mà không cần đăng nhập, kèm trạng thái "Đang lưu…" / "Đã lưu" trực tiếp.
 */
export default function PublicEditBanner({
  saveState,
  onStartEdit,
  onReset,
}: {
  saveState: 'idle' | 'saving' | 'saved';
  onStartEdit?: () => void;
  onReset?: () => void;
}) {
  return (
    <div className="public-edit-banner" role="note" aria-label="Chế độ lưu thay đổi công khai">
      <div className="public-edit-banner-body">
        <span className="public-edit-dot" aria-hidden="true" />
        <div className="public-edit-banner-text">
          <strong>Tài liệu tự động lưu các thay đổi</strong>
          <span>
            Mọi lựa chọn (checkbox, radio, checklist), dữ liệu điền hoặc tô sáng sẽ được tự động lưu ngay — không cần đăng nhập.
          </span>
        </div>
      </div>
      <div className="public-edit-banner-actions">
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
        {onReset && (
          <button
            type="button"
            className="btn-icon"
            onClick={onReset}
            title="Xóa toàn bộ dữ liệu đã chọn/nhập để trả lời lại từ đầu"
          >
            <RotateCcw size={15} aria-hidden="true" /> Đặt lại
          </button>
        )}
        {onStartEdit && (
          <button
            type="button"
            className="btn-icon primary"
            onClick={onStartEdit}
            title="Mở trình soạn thảo để chỉnh sửa nội dung gốc của tài liệu"
          >
            <Pencil size={15} aria-hidden="true" /> Chỉnh sửa
          </button>
        )}
      </div>
    </div>
  );
}
