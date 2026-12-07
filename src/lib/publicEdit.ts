import { ref, update, type Database } from 'firebase/database';
import type { DocItem, DocumentType } from '../types';

/**
 * Các loại tài liệu hỗ trợ chỉnh sửa công khai (không cần đăng nhập).
 * Loại 'pdf' (fileId Drive) và 'embed' (URL nhúng) không cho sửa công khai.
 */
export function isPublicEditableType(type: DocumentType): boolean {
  return type === 'note' || type === 'markdown' || type === 'html';
}

/**
 * Kiểm tra tài liệu có đang bật chế độ cho phép người khác chỉnh sửa không cần đăng nhập.
 */
export function canPublicEditDoc(
  doc: Pick<DocItem, 'allowPublicEdit' | 'type'> | null | undefined,
): boolean {
  return Boolean(doc?.allowPublicEdit && isPublicEditableType(doc.type));
}

/**
 * Tạo mốc `updatedAt` tăng dần để chống lệch đồng hồ máy khách (clock skew):
 * nếu đồng hồ trình duyệt khách chạy chậm hơn `prevUpdatedAt` đang lưu trên server,
 * vẫn đảm bảo mốc mới lớn hơn tối thiểu 1ms để phía chủ sở hữu nhận đồng bộ.
 */
export function nextPublicUpdatedAt(prevUpdatedAt?: string, nowMs = Date.now()): string {
  const prevMs = prevUpdatedAt ? Date.parse(prevUpdatedAt) : Number.NaN;
  const nextMs = !Number.isNaN(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs;
  return new Date(nextMs).toISOString();
}

/**
 * Ghi nội dung do khách (không cần đăng nhập) chỉnh sửa lên bản công khai.
 *
 * - Khi xem link tài liệu lẻ (`/share/d/:id`): ghi chính vào `shared/d/{id}/document`,
 *   đồng thời cập nhật dự phòng sang `shared/f/{folderId}/documents/{id}` (nếu tài liệu
 *   nằm trong folder đang chia sẻ; bỏ qua lỗi nếu folder đó không chia sẻ).
 * - Khi xem trong link folder (`/share/f/:folderId/:docId`): ghi chính vào
 *   `shared/f/{folderId}/documents/{docId}`, đồng thời cập nhật dự phòng sang
 *   `shared/d/{docId}/document` (nếu có bản chia sẻ lẻ) để phía chủ sở hữu tự đồng bộ về.
 */
export async function writePublicDocContent(params: {
  database: Database;
  doc: DocItem;
  content: string;
  now?: string;
  sharedFolderId?: string;
}): Promise<void> {
  const { database, doc, content, sharedFolderId } = params;
  const now = params.now ?? nextPublicUpdatedAt(doc.updatedAt);

  if (sharedFolderId) {
    await update(ref(database), {
      [`shared/f/${sharedFolderId}/documents/${doc.id}/content`]: content,
      [`shared/f/${sharedFolderId}/documents/${doc.id}/updatedAt`]: now,
    });
    if (doc.isShared) {
      update(ref(database), {
        [`shared/d/${doc.id}/document/content`]: content,
        [`shared/d/${doc.id}/document/updatedAt`]: now,
      }).catch(() => {
        // Bỏ qua nếu không có bản shared/d tương ứng
      });
    }
    return;
  }

  await update(ref(database), {
    [`shared/d/${doc.id}/document/content`]: content,
    [`shared/d/${doc.id}/document/updatedAt`]: now,
  });
  if (doc.folderId) {
    update(ref(database), {
      [`shared/f/${doc.folderId}/documents/${doc.id}/content`]: content,
      [`shared/f/${doc.folderId}/documents/${doc.id}/updatedAt`]: now,
    }).catch(() => {
      // Bỏ qua nếu folder chứa tài liệu không chia sẻ
    });
  }
}
