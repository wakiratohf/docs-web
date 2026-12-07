/**
 * Đồng bộ trạng thái form (checkbox, radio, input text/number/date, textarea, select)
 * từ iframe `HtmlDocument` ngược về chuỗi HTML gốc của tài liệu.
 *
 * Mục tiêu: khi người dùng tick checkbox / chọn radio / nhập liệu trong một tài liệu
 * HTML đang mở sửa công khai (hoặc ở Preview của chủ sở hữu), các thuộc tính
 * `checked`, `value`, `selected` và nội dung `<textarea>` được cập nhật trực tiếp
 * vào mã HTML gốc để lưu lên Firebase mà KHÔNG chèn các script phụ trợ của app vào.
 */

export interface HtmlFormControlState {
  tag: 'input' | 'textarea' | 'select';
  type?: string;
  id?: string;
  name?: string;
  rawValue?: string;
  checked?: boolean;
  value?: string;
  selectedIndices?: number[];
}

function applySingleControl(el: Element, ctrl: HtmlFormControlState): void {
  const tag = el.tagName.toLowerCase();
  if (tag !== ctrl.tag) return;

  if (tag === 'input') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      if (ctrl.checked) {
        el.setAttribute('checked', '');
      } else {
        el.removeAttribute('checked');
      }
    } else if (
      type !== 'file' &&
      type !== 'password' &&
      type !== 'button' &&
      type !== 'submit' &&
      type !== 'reset' &&
      type !== 'image' &&
      typeof ctrl.value === 'string'
    ) {
      el.setAttribute('value', ctrl.value);
    }
    return;
  }

  if (tag === 'textarea') {
    if (typeof ctrl.value === 'string') {
      el.textContent = ctrl.value;
    }
    return;
  }

  if (tag === 'select' && Array.isArray(ctrl.selectedIndices)) {
    const selectedSet = new Set(ctrl.selectedIndices);
    const options = el.querySelectorAll('option');
    options.forEach((opt, idx) => {
      if (selectedSet.has(idx)) {
        opt.setAttribute('selected', '');
      } else {
        opt.removeAttribute('selected');
      }
    });
  }
}

/**
 * Áp trạng thái các phần tử form từ iframe vào chuỗi HTML gốc.
 * Giữ nguyên `<!DOCTYPE html>` (nếu có) đối với tài liệu HTML đầy đủ,
 * và giữ dạng fragment đối với đoạn HTML ngắn không có thẻ `<html>`/`<head>`/`<body>`.
 */
export function applyFormStateToHtml(
  rawHtml: string,
  controls: readonly HtmlFormControlState[],
): string {
  if (!rawHtml || controls.length === 0) return rawHtml;

  const isFullDocument = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]/i.test(rawHtml);
  const doctypeMatch = rawHtml.match(/^\s*(<!doctype[^>]*>)/i);

  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml, 'text/html');
  const els = Array.from(parsed.querySelectorAll('input, textarea, select'));
  if (els.length === 0) return rawHtml;

  const sameShape =
    els.length === controls.length &&
    els.every((el, idx) => el.tagName.toLowerCase() === controls[idx].tag);

  if (sameShape) {
    els.forEach((el, idx) => applySingleControl(el, controls[idx]));
  } else {
    // Dự phòng khi JS trong trang HTML có sinh thêm/ẩn bớt input động: khớp theo id hoặc name+value
    for (const ctrl of controls) {
      let target: Element | undefined;
      if (ctrl.id) {
        target = els.find((el) => el.getAttribute('id') === ctrl.id);
      }
      if (!target && ctrl.name && ctrl.tag === 'input') {
        const isChoice = ctrl.type === 'radio' || ctrl.type === 'checkbox';
        if (isChoice && ctrl.rawValue !== undefined) {
          target = els.find(
            (el) =>
              el.tagName.toLowerCase() === 'input' &&
              el.getAttribute('name') === ctrl.name &&
              (el.getAttribute('value') ?? 'on') === ctrl.rawValue,
          );
        } else {
          target = els.find(
            (el) =>
              el.tagName.toLowerCase() === 'input' &&
              el.getAttribute('name') === ctrl.name,
          );
        }
      }
      if (target) applySingleControl(target, ctrl);
    }
  }

  if (isFullDocument) {
    const serialized = parsed.documentElement.outerHTML;
    return doctypeMatch ? `${doctypeMatch[1]}\n${serialized}` : serialized;
  }

  return parsed.body.innerHTML;
}

/**
 * Xóa toàn bộ dữ liệu người dùng đã chọn/nhập trong tài liệu HTML:
 * - Bỏ `checked` trên mọi checkbox & radio.
 * - Đặt rỗng `value` trên các input nhập liệu (text, number, email, date…).
 * - Xóa nội dung `<textarea>`.
 * - Bỏ `selected` trên mọi `<option>` của `<select>`.
 */
export function resetHtmlFormState(rawHtml: string): string {
  if (!rawHtml) return rawHtml;

  const isFullDocument = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]/i.test(rawHtml);
  const doctypeMatch = rawHtml.match(/^\s*(<!doctype[^>]*>)/i);

  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml, 'text/html');
  const els = parsed.querySelectorAll('input, textarea, select');
  if (els.length === 0) return rawHtml;

  els.forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        el.removeAttribute('checked');
      } else if (
        type !== 'hidden' &&
        type !== 'file' &&
        type !== 'password' &&
        type !== 'button' &&
        type !== 'submit' &&
        type !== 'reset' &&
        type !== 'image'
      ) {
        el.setAttribute('value', '');
      }
      return;
    }
    if (tag === 'textarea') {
      el.textContent = '';
      return;
    }
    if (tag === 'select') {
      el.querySelectorAll('option').forEach((opt) => opt.removeAttribute('selected'));
    }
  });

  if (isFullDocument) {
    const serialized = parsed.documentElement.outerHTML;
    return doctypeMatch ? `${doctypeMatch[1]}\n${serialized}` : serialized;
  }
  return parsed.body.innerHTML;
}

/**
 * Bỏ đánh dấu toàn bộ checklist GFM (`- [x]` / `- [X]` → `- [ ]`) trong Markdown.
 */
export function resetMarkdownChecklists(markdown: string): string {
  return markdown.replace(/^(\s*[-*+]\s+)\[[xX]\]/gm, '$1[ ]');
}
