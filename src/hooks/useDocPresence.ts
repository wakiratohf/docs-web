import { useEffect, useMemo, useRef, useState } from 'react';
import { onDisconnect, onValue, ref, remove, set } from 'firebase/database';
import { db } from '../lib/firebase';
import {
  buildPresencePayload,
  createPresenceSessionId,
  getOrCreatePresenceIdentity,
  parsePresenceSnapshot,
  presenceRoomPath,
  type PresenceRoomType,
  type PresenceViewer,
} from '../lib/presence';

export interface UseDocPresenceOptions {
  /** Loại phòng: 'd' (tài liệu) hoặc 'skill' */
  roomType: PresenceRoomType;
  /** ID tài liệu hoặc skill đang xem */
  itemId: string | undefined;
  /** Chỉ kết nối khi tài liệu đang bật chia sẻ / đã sẵn sàng hiển thị */
  enabled: boolean;
  /** Phiên hiện tại có phải chủ sở hữu tài liệu không */
  isOwner?: boolean;
  /** Tên hiển thị ưu tiên (vd: tên Google của chủ sở hữu); để trống sẽ dùng tên ngẫu nhiên */
  displayName?: string | null;
}

export interface UseDocPresenceResult {
  /** Toàn bộ người đang xem (gồm cả bản thân), sắp xếp theo thời gian vào */
  viewers: PresenceViewer[];
  /** Những người xem khác (loại trừ phiên hiện tại) */
  others: PresenceViewer[];
  /** Bản ghi của chính phiên hiện tại (nếu đã đồng bộ) */
  self: PresenceViewer | null;
}

/**
 * Theo dõi và công bố trạng thái đang xem tài liệu theo thời gian thực qua Firebase RTDB.
 * Sử dụng `.info/connected` + `onDisconnect().remove()` để tự động xóa người xem ngay cả
 * khi họ đóng tab đột ngột hoặc mất kết nối mạng.
 */
export function useDocPresence({
  roomType,
  itemId,
  enabled,
  isOwner = false,
  displayName,
}: UseDocPresenceOptions): UseDocPresenceResult {
  // Mỗi lần mount hook dùng 1 sessionId cố định để phân biệt giữa các tab trên cùng 1 máy.
  const sessionIdRef = useRef<string | null>(null);
  if (!sessionIdRef.current) {
    sessionIdRef.current = createPresenceSessionId();
  }
  const sessionId = sessionIdRef.current;

  const [viewers, setViewers] = useState<PresenceViewer[]>([]);

  useEffect(() => {
    if (!db || !enabled || !itemId) {
      setViewers([]);
      return;
    }

    const identity = getOrCreatePresenceIdentity();
    const joinedAt = Date.now();
    const roomRef = ref(db, presenceRoomPath(roomType, itemId));
    const sessionRef = ref(db, `${presenceRoomPath(roomType, itemId)}/${sessionId}`);
    const connectedRef = ref(db, '.info/connected');

    let cancelled = false;

    const payload = buildPresencePayload(identity, {
      isOwner,
      displayName,
      joinedAt,
    });

    // Đăng ký onDisconnect TRƯỚC khi ghi để tránh sót node nếu rớt mạng đúng lúc vừa set().
    const unsubConnected = onValue(connectedRef, (snap) => {
      if (cancelled || snap.val() !== true) return;
      onDisconnect(sessionRef)
        .remove()
        .then(() => {
          if (cancelled) return;
          return set(sessionRef, payload);
        })
        .catch(() => {
          // Bỏ qua lỗi mạng/quyền tạm thời (vd: database rules chưa được deploy)
        });
    });

    const unsubRoom = onValue(
      roomRef,
      (snap) => {
        if (cancelled) return;
        setViewers(parsePresenceSnapshot(snap.val(), sessionId));
      },
      () => {
        // Không làm ảnh hưởng trải nghiệm đọc tài liệu nếu không đọc được presence
        if (!cancelled) setViewers([]);
      },
    );

    return () => {
      cancelled = true;
      unsubConnected();
      unsubRoom();
      // Hủy lệnh onDisconnect và chủ động xóa ngay session khi rời trang / đổi tài liệu
      onDisconnect(sessionRef).cancel().catch(() => {});
      remove(sessionRef).catch(() => {});
    };
  }, [roomType, itemId, enabled, isOwner, displayName, sessionId]);

  const others = useMemo(() => viewers.filter((v) => !v.isSelf), [viewers]);
  const self = useMemo(() => viewers.find((v) => v.isSelf) ?? null, [viewers]);

  return { viewers, others, self };
}
