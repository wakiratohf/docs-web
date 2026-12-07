import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { onValue, ref, update } from 'firebase/database';
import { ThemeProvider } from '../context/ThemeContext';
import { ToastProvider } from '../context/ToastContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import SharePage from './SharePage';
import { saveStoredSharedContent, getStoredSharedContent } from '../lib/sharedContentStorage';
import type { DocItem } from '../types';

vi.mock('../lib/firebase', () => ({
  db: {},
  auth: {
    currentUser: null,
    onAuthStateChanged: vi.fn(() => () => {}),
  },
}));

vi.mock('firebase/database', () => ({
  ref: vi.fn((_db: unknown, path = '') => ({ __path: path })),
  onValue: vi.fn(() => () => {}),
  get: vi.fn(() => Promise.resolve({ val: () => null })),
  update: vi.fn(() => Promise.resolve()),
  set: vi.fn(() => Promise.resolve()),
  remove: vi.fn(() => Promise.resolve()),
  onDisconnect: vi.fn(() => ({
    remove: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
  })),
}));

function makeDoc(overrides: Partial<DocItem> = {}): DocItem {
  return {
    id: 'd1',
    type: 'markdown',
    title: 'Tài liệu ban đầu',
    content: 'Nội dung phiên bản 1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    order: 0,
    isShared: true,
    ...overrides,
  };
}

function renderSharePage(docId = 'd1') {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <ConfirmProvider>
          <MemoryRouter initialEntries={[`/share/d/${docId}`]}>
            <Routes>
              <Route path="/share/d/:id" element={<SharePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

function emitSharedDoc(payload: { document: DocItem; ownerId: string } | null) {
  const calls = vi.mocked(onValue).mock.calls;
  const sharedCalls = calls.filter((c) => {
    const target = c[0] as unknown as { __path?: string };
    return typeof target?.__path === 'string' && target.__path.startsWith('shared/d/');
  });
  const latestCall = sharedCalls[sharedCalls.length - 1];
  const callback = latestCall[1];
  act(() => {
    callback({ val: () => payload } as never);
  });
}

describe('SharePage — tự động cập nhật ngầm khi file thay đổi / ghi đè', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(ref).mockImplementation((_db: unknown, path = '') => ({ __path: path }) as never);
    vi.mocked(onValue).mockImplementation(() => () => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('cập nhật ngay nội dung & tiêu đề mà không reload trang khi chủ sở hữu ghi đè file', () => {
    renderSharePage('d1');

    // Lần đầu mở trang: hiển thị phiên bản 1
    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        title: 'Báo cáo tuần',
        content: 'Nội dung phiên bản 1',
      }),
    });

    expect(screen.getByText('Báo cáo tuần')).toBeTruthy();
    expect(screen.getByText('Nội dung phiên bản 1')).toBeTruthy();

    // Chủ sở hữu ghi đè file sang HTML hoặc nội dung Markdown mới ⇒ tự động cập nhật ngầm
    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        title: 'Báo cáo tuần (đã cập nhật)',
        content: 'Nội dung mới sau khi ghi đè phiên bản 2',
        updatedAt: '2026-02-01T00:00:00.000Z',
      }),
    });

    expect(screen.getByText('Báo cáo tuần (đã cập nhật)')).toBeTruthy();
    expect(screen.getByText('Nội dung mới sau khi ghi đè phiên bản 2')).toBeTruthy();
    expect(screen.queryByText('Nội dung phiên bản 1')).toBeNull();
  });

  it('xóa highlight cục bộ cũ để hiện bản mới khi tác giả ghi đè nội dung, nhưng giữ highlight nếu chỉ đổi tiêu đề', () => {
    // Người xem đã có highlight cục bộ trên phiên bản 1
    saveStoredSharedContent('d1', 'Nội dung **đã tô** bản 1', 'Nội dung gốc bản 1');

    renderSharePage('d1');

    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        title: 'Tiêu đề cũ',
        content: 'Nội dung gốc bản 1',
      }),
    });

    // Giữ bản highlight cá nhân và hiện nút "Bản gốc"
    expect(screen.getByText('đã tô')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Đặt lại bản gốc' })).toBeTruthy();

    // Tác giả chỉ sửa tiêu đề, KHÔNG sửa nội dung ⇒ đổi tiêu đề nhưng vẫn giữ highlight cá nhân
    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        title: 'Tiêu đề mới',
        content: 'Nội dung gốc bản 1',
      }),
    });
    expect(screen.getByText('Tiêu đề mới')).toBeTruthy();
    expect(screen.getByText('đã tô')).toBeTruthy();

    // Tác giả ghi đè nội dung mới ⇒ tự xóa cache cũ và hiển thị ngay nội dung mới
    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        title: 'Tiêu đề mới',
        content: 'Nội dung hoàn toàn mới bản 2',
      }),
    });

    expect(screen.getByText('Nội dung hoàn toàn mới bản 2')).toBeTruthy();
    expect(screen.queryByText('đã tô')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Đặt lại bản gốc' })).toBeNull();
    expect(getStoredSharedContent('d1')).toBeNull();
  });

  it('chuyển sang trạng thái không khả dụng ngay lập tức nếu chủ sở hữu ngừng chia sẻ hoặc xóa file', () => {
    renderSharePage('d1');

    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({ content: 'Đang công khai' }),
    });
    expect(screen.getByText('Đang công khai')).toBeTruthy();

    // Tắt chia sẻ (snapshot về null)
    emitSharedDoc(null);
    expect(screen.getByText('Tài liệu không khả dụng')).toBeTruthy();
  });

  it('khi bật allowPublicEdit: người xem nặc danh KHÔNG thấy nút Chỉnh sửa, nhưng tick checklist vẫn lưu thẳng lên Firebase', () => {
    renderSharePage('d1');

    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        type: 'markdown',
        content: '- [ ] Mục 1\n- [ ] Mục 2',
        allowPublicEdit: true,
      }),
    });

    expect(screen.getByText('Công khai · Cho phép sửa')).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Chế độ lưu thay đổi công khai' })).toBeTruthy();
    expect(screen.getByText('Tài liệu tự động lưu các thay đổi')).toBeTruthy();
    // Ẩn nút Chỉnh sửa với người mở nặc danh
    expect(screen.queryByRole('button', { name: /Chỉnh sửa/ })).toBeNull();

    // Tick checkbox ở chế độ xem vẫn lưu thẳng lên Firebase (không dùng localStorage)
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);

    expect(update).toHaveBeenCalled();
    const writes = vi.mocked(update).mock.calls[0][1] as Record<string, unknown>;
    expect(writes['shared/d/d1/document/content']).toContain('- [x] Mục 1');
    expect(typeof writes['shared/d/d1/document/updatedAt']).toBe('string');
    expect(getStoredSharedContent('d1')).toBeNull();
  });

  it('ẩn banner lưu thay đổi công khai nếu chủ sở hữu tắt allowPublicEdit', () => {
    renderSharePage('d1');

    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        type: 'markdown',
        content: 'Bản mở sửa',
        allowPublicEdit: true,
      }),
    });

    expect(screen.getByRole('note', { name: 'Chế độ lưu thay đổi công khai' })).toBeTruthy();

    // Chủ sở hữu tắt quyền sửa công khai
    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        type: 'markdown',
        content: 'Bản mở sửa',
        allowPublicEdit: false,
      }),
    });

    expect(screen.queryByRole('note', { name: 'Chế độ lưu thay đổi công khai' })).toBeNull();
    expect(screen.getByText('Chia sẻ công khai · chỉ đọc')).toBeTruthy();
  });

  it('bấm "Đặt lại" mở dialog xác nhận; Hủy không ghi, đồng ý sẽ reset form HTML và lưu Firebase', async () => {
    renderSharePage('d1');

    emitSharedDoc({
      ownerId: 'owner-1',
      document: makeDoc({
        type: 'html',
        content:
          '<form><input type="checkbox" id="c1" checked><input type="radio" name="r" value="1" checked></form>',
        allowPublicEdit: true,
      }),
    });

    // Bấm Đặt lại → hiện dialog xác nhận, bấm Hủy → không ghi Firebase
    fireEvent.click(screen.getByRole('button', { name: /Đặt lại/ }));
    expect(screen.getByText('Đặt lại dữ liệu đã nhập?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    await act(async () => {});
    expect(update).not.toHaveBeenCalled();

    // Bấm Đặt lại lần nữa và xác nhận → reset checkbox/radio và ghi lên Firebase
    fireEvent.click(screen.getByRole('button', { name: /Đặt lại/ }));
    const dialog = screen.getByRole('dialog');
    const confirmBtn = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Đặt lại',
    )!;
    fireEvent.click(confirmBtn);
    await act(async () => {});

    expect(update).toHaveBeenCalled();
    const writes = vi.mocked(update).mock.calls[0][1] as Record<string, unknown>;
    const savedHtml = writes['shared/d/d1/document/content'] as string;
    expect(savedHtml).not.toContain('checked');
  });
});
