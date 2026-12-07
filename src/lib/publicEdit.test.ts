import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, update } from 'firebase/database';
import {
  canPublicEditDoc,
  isPublicEditableType,
  nextPublicUpdatedAt,
  writePublicDocContent,
} from './publicEdit';
import type { DocItem } from '../types';

vi.mock('firebase/database', () => ({
  ref: vi.fn((_db: unknown, path = '') => ({ __path: path })),
  update: vi.fn(() => Promise.resolve()),
}));

function makeDoc(overrides: Partial<DocItem> = {}): DocItem {
  return {
    id: 'd1',
    type: 'markdown',
    title: 'Doc',
    content: 'Old',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    order: 0,
    isShared: true,
    allowPublicEdit: true,
    ...overrides,
  };
}

describe('publicEdit helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ref).mockImplementation((_db: unknown, path = '') => ({ __path: path }) as never);
    vi.mocked(update).mockImplementation(() => Promise.resolve());
  });

  it('isPublicEditableType chỉ cho phép note, markdown, html', () => {
    expect(isPublicEditableType('note')).toBe(true);
    expect(isPublicEditableType('markdown')).toBe(true);
    expect(isPublicEditableType('html')).toBe(true);
    expect(isPublicEditableType('pdf')).toBe(false);
    expect(isPublicEditableType('embed')).toBe(false);
  });

  it('canPublicEditDoc trả true chỉ khi bật allowPublicEdit và đúng loại hỗ trợ', () => {
    expect(canPublicEditDoc(makeDoc({ allowPublicEdit: true, type: 'markdown' }))).toBe(true);
    expect(canPublicEditDoc(makeDoc({ allowPublicEdit: true, type: 'pdf' }))).toBe(false);
    expect(canPublicEditDoc(makeDoc({ allowPublicEdit: false, type: 'markdown' }))).toBe(false);
    expect(canPublicEditDoc(null)).toBe(false);
  });

  it('writePublicDocContent trên link tài liệu lẻ ghi shared/d và đồng bộ dự phòng sang shared/f nếu có folderId', async () => {
    const db = {} as never;
    const now = '2026-03-01T00:00:00.000Z';
    await writePublicDocContent({
      database: db,
      doc: makeDoc({ id: 'd1', folderId: 'f1' }),
      content: 'New content',
      now,
    });

    expect(update).toHaveBeenCalledTimes(2);
    expect(vi.mocked(update).mock.calls[0][1]).toEqual({
      'shared/d/d1/document/content': 'New content',
      'shared/d/d1/document/updatedAt': now,
    });
    expect(vi.mocked(update).mock.calls[1][1]).toEqual({
      'shared/f/f1/documents/d1/content': 'New content',
      'shared/f/f1/documents/d1/updatedAt': now,
    });
  });

  it('writePublicDocContent trong link folder ghi shared/f và đồng bộ dự phòng sang shared/d', async () => {
    const db = {} as never;
    const now = '2026-03-01T00:00:00.000Z';
    await writePublicDocContent({
      database: db,
      doc: makeDoc({ id: 'd1', folderId: 'f1', isShared: true }),
      content: 'Folder edit',
      now,
      sharedFolderId: 'f1',
    });

    expect(update).toHaveBeenCalledTimes(2);
    expect(vi.mocked(update).mock.calls[0][1]).toEqual({
      'shared/f/f1/documents/d1/content': 'Folder edit',
      'shared/f/f1/documents/d1/updatedAt': now,
    });
    expect(vi.mocked(update).mock.calls[1][1]).toEqual({
      'shared/d/d1/document/content': 'Folder edit',
      'shared/d/d1/document/updatedAt': now,
    });
  });

  it('nextPublicUpdatedAt đảm bảo mốc mới luôn lớn hơn prevUpdatedAt kể cả khi đồng hồ khách chạy chậm', () => {
    const prev = '2026-05-01T10:00:00.000Z';
    const slowClock = Date.parse('2026-05-01T09:50:00.000Z');
    const next = nextPublicUpdatedAt(prev, slowClock);
    expect(Date.parse(next)).toBe(Date.parse(prev) + 1);
  });
});
