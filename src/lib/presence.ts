// Tiện ích tạo danh tính ngẫu nhiên (kiểu Google Docs Anonymous Animals) và chuẩn hóa
// dữ liệu người đang xem tài liệu theo thời gian thực trên Firebase Realtime Database.

export type PresenceRoomType = 'd' | 'skill';

/** Payload lưu tại `presence/{roomType}/{itemId}/{sessionId}` trên RTDB (~100 bytes). */
export interface PresenceEntry {
  name: string;
  avatar: string;
  color: string;
  joinedAt: number;
  isOwner?: boolean;
}

/** Bản ghi người xem sau khi đọc từ RTDB và gắn metadata phía client. */
export interface PresenceViewer extends PresenceEntry {
  sessionId: string;
  isSelf: boolean;
}

/** Danh tính ngẫu nhiên lưu trong sessionStorage để F5 cùng tab không bị đổi nhân vật. */
export interface PresenceIdentity {
  name: string;
  avatar: string;
  color: string;
}

const IDENTITY_STORAGE_KEY = 'docs-web:presence-identity';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_NAME_LEN = 60;

export const PRESENCE_ANIMALS: ReadonlyArray<{ emoji: string; label: string }> = [
  { emoji: '🦊', label: 'Cáo' },
  { emoji: '🐼', label: 'Gấu Trúc' },
  { emoji: '🦉', label: 'Cú Mèo' },
  { emoji: '🐬', label: 'Cá Heo' },
  { emoji: '🦁', label: 'Sư Tử' },
  { emoji: '🐨', label: 'Gấu Túi' },
  { emoji: '🐧', label: 'Cánh Cụt' },
  { emoji: '🐙', label: 'Bạch Tuộc' },
  { emoji: '🦄', label: 'Kỳ Lân' },
  { emoji: '🐝', label: 'Ong Mật' },
  { emoji: '🦋', label: 'Bướm' },
  { emoji: '🐢', label: 'Rùa' },
  { emoji: '🦩', label: 'Hồng Hạc' },
  { emoji: '🦔', label: 'Nhím' },
  { emoji: '🐿️', label: 'Sóc' },
  { emoji: '🦦', label: 'Rái Cá' },
  { emoji: '🦭', label: 'Hải Cẩu' },
  { emoji: '🦒', label: 'Hươu Cao Cổ' },
  { emoji: '🦓', label: 'Ngựa Vằn' },
  { emoji: '🦘', label: 'Chuột Túi' },
  { emoji: '🦜', label: 'Vẹt' },
  { emoji: '🦢', label: 'Thiên Nga' },
  { emoji: '🐳', label: 'Cá Voi' },
  { emoji: '🐺', label: 'Sói' },
];

export const PRESENCE_ADJECTIVES: readonly string[] = [
  'Tò Mò',
  'Nhanh Nhẹn',
  'Thông Thái',
  'Vui Vẻ',
  'Điềm Tĩnh',
  'Sáng Tạo',
  'Kiên Nhẫn',
  'Thân Thiện',
  'Bí Ẩn',
  'Lanh Lợi',
  'Chăm Chỉ',
  'Mơ Mộng',
];

// Bảng màu hài hòa, hiển thị nổi bật trên cả giao diện sáng và tối.
export const PRESENCE_COLORS: readonly string[] = [
  '#e11d48',
  '#ea580c',
  '#d97706',
  '#16a34a',
  '#0d9488',
  '#0284c7',
  '#2563eb',
  '#4f46e5',
  '#7c3aed',
  '#c026d3',
  '#db2777',
  '#059669',
];

function pickRandom<T>(list: readonly T[], rng: () => number = Math.random): T {
  const idx = Math.floor(rng() * list.length) % list.length;
  return list[Math.max(0, idx)];
}

/** Sinh ngẫu nhiên 1 nhân vật ẩn danh (tên + emoji + mã màu hex). */
export function generatePresenceIdentity(rng: () => number = Math.random): PresenceIdentity {
  const animal = pickRandom(PRESENCE_ANIMALS, rng);
  const adjective = pickRandom(PRESENCE_ADJECTIVES, rng);
  const color = pickRandom(PRESENCE_COLORS, rng);
  return {
    name: `${animal.label} ${adjective}`,
    avatar: animal.emoji,
    color,
  };
}

function isValidIdentity(val: unknown): val is PresenceIdentity {
  if (!val || typeof val !== 'object') return false;
  const v = val as Record<string, unknown>;
  return (
    typeof v.name === 'string' &&
    v.name.trim().length > 0 &&
    v.name.length <= MAX_NAME_LEN &&
    typeof v.avatar === 'string' &&
    v.avatar.length > 0 &&
    v.avatar.length <= 16 &&
    typeof v.color === 'string' &&
    HEX_COLOR_RE.test(v.color)
  );
}

/**
 * Đọc danh tính ngẫu nhiên của tab hiện tại từ sessionStorage; nếu chưa có (hoặc lỗi storage)
 * thì tạo mới và lưu lại để F5 cùng tab vẫn giữ nguyên tên & avatar.
 */
export function getOrCreatePresenceIdentity(
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  rng: () => number = Math.random,
): PresenceIdentity {
  const store =
    storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
  if (store) {
    try {
      const raw = store.getItem(IDENTITY_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isValidIdentity(parsed)) return parsed;
      }
    } catch {
      // Bỏ qua lỗi JSON/storage (vd: chế độ ẩn danh chặn storage)
    }
  }

  const created = generatePresenceIdentity(rng);
  if (store) {
    try {
      store.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(created));
    } catch {
      // Bỏ qua nếu không ghi được sessionStorage
    }
  }
  return created;
}

/** Tạo sessionId an toàn cho Firebase Realtime Database key (chỉ gồm chữ, số, gạch ngang). */
export function createPresenceSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Chuẩn hóa payload ghi lên `presence/{roomType}/{itemId}/{sessionId}`. */
export function buildPresencePayload(
  identity: PresenceIdentity,
  options?: { isOwner?: boolean; displayName?: string | null; joinedAt?: number },
): PresenceEntry {
  const rawName = options?.displayName?.trim() || identity.name;
  const safeName = rawName.slice(0, MAX_NAME_LEN);
  const entry: PresenceEntry = {
    name: safeName,
    avatar: identity.avatar,
    color: HEX_COLOR_RE.test(identity.color) ? identity.color : PRESENCE_COLORS[0],
    joinedAt: options?.joinedAt ?? Date.now(),
  };
  if (options?.isOwner) {
    entry.isOwner = true;
  }
  return entry;
}

/** Đường dẫn node phòng presence trên RTDB. */
export function presenceRoomPath(roomType: PresenceRoomType, itemId: string): string {
  return `presence/${roomType}/${itemId}`;
}

/**
 * Chuyển snapshot thô từ RTDB thành danh sách người xem hợp lệ, sắp xếp ổn định theo
 * thứ tự vào phòng (`joinedAt` tăng dần).
 */
export function parsePresenceSnapshot(
  raw: unknown,
  selfSessionId: string,
): PresenceViewer[] {
  if (!raw || typeof raw !== 'object') return [];
  const entries = Object.entries(raw as Record<string, unknown>);
  const viewers: PresenceViewer[] = [];

  for (const [sessionId, value] of entries) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    if (
      typeof v.name !== 'string' ||
      !v.name.trim() ||
      typeof v.avatar !== 'string' ||
      !v.avatar ||
      typeof v.color !== 'string' ||
      !HEX_COLOR_RE.test(v.color) ||
      typeof v.joinedAt !== 'number'
    ) {
      continue;
    }
    viewers.push({
      sessionId,
      name: v.name,
      avatar: v.avatar,
      color: v.color,
      joinedAt: v.joinedAt,
      isOwner: v.isOwner === true ? true : undefined,
      isSelf: sessionId === selfSessionId,
    });
  }

  viewers.sort((a, b) => {
    if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
    return a.sessionId.localeCompare(b.sessionId);
  });

  return viewers;
}
