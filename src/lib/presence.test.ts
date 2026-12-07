import { describe, expect, it } from 'vitest';
import {
  buildPresencePayload,
  createPresenceSessionId,
  generatePresenceIdentity,
  getOrCreatePresenceIdentity,
  parsePresenceSnapshot,
  presenceRoomPath,
} from './presence';

describe('presence helpers', () => {
  it('generatePresenceIdentity trả về tên, emoji và màu hex hợp lệ', () => {
    const id = generatePresenceIdentity(() => 0.25);
    expect(id.name.length).toBeGreaterThan(2);
    expect(id.avatar.length).toBeGreaterThan(0);
    expect(id.color).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it('getOrCreatePresenceIdentity giữ nguyên danh tính trong cùng sessionStorage', () => {
    const map = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    const first = getOrCreatePresenceIdentity(fakeStorage, () => 0.1);
    const second = getOrCreatePresenceIdentity(fakeStorage, () => 0.9);
    expect(second).toEqual(first);
  });

  it('buildPresencePayload ưu tiên displayName, cắt tối đa 60 ký tự và gắn isOwner', () => {
    const identity = { name: 'Cáo Tò Mò', avatar: '🦊', color: '#e11d48' };
    const longName = 'A'.repeat(80);
    const payload = buildPresencePayload(identity, {
      displayName: longName,
      isOwner: true,
      joinedAt: 123456,
    });
    expect(payload.name).toHaveLength(60);
    expect(payload.isOwner).toBe(true);
    expect(payload.joinedAt).toBe(123456);
    expect(payload.avatar).toBe('🦊');
    expect(payload.color).toBe('#e11d48');
  });

  it('buildPresencePayload không gắn isOwner khi không phải chủ sở hữu', () => {
    const identity = { name: 'Gấu Trúc Vui Vẻ', avatar: '🐼', color: '#16a34a' };
    const payload = buildPresencePayload(identity, { joinedAt: 100 });
    expect(payload.name).toBe('Gấu Trúc Vui Vẻ');
    expect('isOwner' in payload).toBe(false);
  });

  it('createPresenceSessionId không chứa ký tự cấm của Firebase key', () => {
    const sid = createPresenceSessionId();
    expect(sid.length).toBeGreaterThan(8);
    expect(sid).not.toMatch(/[.#$[\]/]/);
  });

  it('presenceRoomPath tạo đúng đường dẫn cho doc và skill', () => {
    expect(presenceRoomPath('d', 'doc-1')).toBe('presence/d/doc-1');
    expect(presenceRoomPath('skill', 'sk-2')).toBe('presence/skill/sk-2');
  });

  it('parsePresenceSnapshot lọc bản ghi lỗi, đánh dấu isSelf và sắp xếp theo joinedAt', () => {
    const raw = {
      'sess-b': { name: 'Cú Mèo', avatar: '🦉', color: '#2563eb', joinedAt: 200 },
      'sess-a': {
        name: 'Chủ sở hữu',
        avatar: '🦊',
        color: '#e11d48',
        joinedAt: 100,
        isOwner: true,
      },
      'sess-invalid-color': { name: 'Lỗi', avatar: '🐸', color: 'red', joinedAt: 50 },
      'sess-invalid-null': null,
    };

    const result = parsePresenceSnapshot(raw, 'sess-b');
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      sessionId: 'sess-a',
      name: 'Chủ sở hữu',
      isOwner: true,
      isSelf: false,
    });
    expect(result[1]).toMatchObject({
      sessionId: 'sess-b',
      name: 'Cú Mèo',
      isSelf: true,
    });
  });
});
