import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { useDocumentTitle } from './useDocumentTitle';

describe('useDocumentTitle', () => {
  afterEach(() => {
    cleanup();
    document.title = 'Docs Web';
  });

  it('gắn tiêu đề nội dung vào document.title và khôi phục khi unmount', () => {
    const { rerender, unmount } = renderHook(
      ({ title }: { title?: string | null }) => useDocumentTitle(title),
      { initialProps: { title: 'Báo cáo tuần' as string | null | undefined } },
    );

    expect(document.title).toBe('Báo cáo tuần · Docs Web');

    rerender({ title: '  ' });
    expect(document.title).toBe('Docs Web');

    rerender({ title: 'Biểu mẫu khảo sát' });
    expect(document.title).toBe('Biểu mẫu khảo sát · Docs Web');

    unmount();
    expect(document.title).toBe('Docs Web');
  });
});
