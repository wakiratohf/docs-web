import { describe, it, expect } from 'vitest';
import {
  applyFormStateToHtml,
  resetHtmlFormState,
  resetMarkdownChecklists,
} from './htmlFormState';

describe('applyFormStateToHtml', () => {
  it('cập nhật trạng thái checked của checkbox và radio trong tài liệu HTML đầy đủ', () => {
    const raw =
      '<!DOCTYPE html><html><head><title>Form</title></head><body>' +
      '<input type="checkbox" id="c1">' +
      '<input type="radio" name="g" value="a" checked>' +
      '<input type="radio" name="g" value="b">' +
      '</body></html>';

    const next = applyFormStateToHtml(raw, [
      { tag: 'input', type: 'checkbox', id: 'c1', checked: true },
      { tag: 'input', type: 'radio', name: 'g', rawValue: 'a', checked: false },
      { tag: 'input', type: 'radio', name: 'g', rawValue: 'b', checked: true },
    ]);

    expect(next.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(next).toMatch(/id="c1"[^>]*checked=""/);
    expect(next).not.toMatch(/value="a"[^>]*checked/);
    expect(next).toMatch(/value="b"[^>]*checked=""/);
  });

  it('cập nhật value của input text, textarea và option selected của select trong HTML fragment', () => {
    const raw =
      '<form><input type="text" name="user" value="">' +
      '<textarea name="note">Cũ</textarea>' +
      '<select name="role"><option value="1" selected>A</option><option value="2">B</option></select></form>';

    const next = applyFormStateToHtml(raw, [
      { tag: 'input', type: 'text', name: 'user', value: 'Minh' },
      { tag: 'textarea', name: 'note', value: 'Ghi chú mới' },
      { tag: 'select', name: 'role', selectedIndices: [1] },
    ]);

    expect(next).not.toContain('<html>');
    expect(next).toContain('value="Minh"');
    expect(next).toContain('<textarea name="note">Ghi chú mới</textarea>');
    expect(next).not.toMatch(/value="1"[^>]*selected/);
    expect(next).toMatch(/value="2"[^>]*selected=""/);
  });

  it('resetHtmlFormState xóa toàn bộ checkbox, radio, input text, textarea và select đã chọn', () => {
    const raw =
      '<!DOCTYPE html><html><body>' +
      '<input type="checkbox" id="c1" checked>' +
      '<input type="radio" name="g" value="b" checked>' +
      '<input type="text" name="user" value="Minh">' +
      '<input type="hidden" name="token" value="keep">' +
      '<textarea name="note">Đã nhập</textarea>' +
      '<select name="role"><option value="1">A</option><option value="2" selected>B</option></select>' +
      '</body></html>';

    const reset = resetHtmlFormState(raw);
    expect(reset).not.toMatch(/id="c1"[^>]*checked/);
    expect(reset).not.toMatch(/value="b"[^>]*checked/);
    expect(reset).toMatch(/name="user"[^>]*value=""/);
    expect(reset).toMatch(/name="token"[^>]*value="keep"/);
    expect(reset).toContain('<textarea name="note"></textarea>');
    expect(reset).not.toMatch(/value="2"[^>]*selected/);
  });

  it('resetMarkdownChecklists bỏ tick toàn bộ checklist GFM nhưng giữ nguyên nội dung', () => {
    const md = '# Form\n- [x] Mục 1\n- [X] Mục 2\n- [ ] Mục 3\nGhi chú';
    expect(resetMarkdownChecklists(md)).toBe(
      '# Form\n- [ ] Mục 1\n- [ ] Mục 2\n- [ ] Mục 3\nGhi chú',
    );
  });
});
