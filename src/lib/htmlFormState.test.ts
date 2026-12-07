import { describe, it, expect } from 'vitest';
import { applyFormStateToHtml } from './htmlFormState';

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
});
