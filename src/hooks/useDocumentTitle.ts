import { useEffect } from 'react';

const APP_TITLE = 'Docs Web';

/**
 * Cập nhật tiêu đề tab trình duyệt (`document.title`) theo tiêu đề nội dung đang mở
 * (dạng `<title> · Docs Web`) và tự khôi phục về `Docs Web` khi rời trang.
 */
export function useDocumentTitle(title?: string | null) {
  useEffect(() => {
    const clean = title?.trim();
    document.title = clean ? `${clean} · ${APP_TITLE}` : APP_TITLE;
    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);
}
