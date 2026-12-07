import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ConfirmProvider } from '../context/ConfirmContext';
import NoteEditor from './NoteEditor';

describe('NoteEditor — bảo mật sanitize HTML khi nạp nội dung', () => {
  afterEach(() => cleanup());

  it('loại bỏ script / onerror XSS nhưng giữ thẻ mark highlight khi mount', () => {
    const { container } = render(
      <ConfirmProvider>
        <NoteEditor
          value='<p>An toàn <mark class="hl-yellow">nổi bật</mark></p><img src=x onerror="alert(1)"><script>window.__xss=1</script>'
          onChange={vi.fn()}
        />
      </ConfirmProvider>,
    );

    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(editable).toBeTruthy();
    expect(editable.innerHTML).toContain('<mark class="hl-yellow">nổi bật</mark>');
    expect(editable.innerHTML).not.toContain('onerror');
    expect(editable.innerHTML).not.toContain('<script');
  });
});
