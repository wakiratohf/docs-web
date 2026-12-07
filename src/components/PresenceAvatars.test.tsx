import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import PresenceAvatars from './PresenceAvatars';
import type { PresenceViewer } from '../lib/presence';

function makeViewer(overrides: Partial<PresenceViewer> = {}): PresenceViewer {
  return {
    sessionId: 's1',
    name: 'Cáo Tò Mò',
    avatar: '🦊',
    color: '#e11d48',
    joinedAt: 100,
    isSelf: false,
    ...overrides,
  };
}

describe('PresenceAvatars', () => {
  afterEach(() => {
    cleanup();
  });

  it('ẩn hoàn toàn khi không có người xem nào khác', () => {
    const self = makeViewer({ sessionId: 'me', isSelf: true });
    const { container } = render(<PresenceAvatars viewers={[self]} others={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('hiển thị avatar người xem khác và mở popover liệt kê chi tiết khi bấm vào', () => {
    const self = makeViewer({ sessionId: 'me', name: 'Gấu Trúc Vui Vẻ', avatar: '🐼', isSelf: true });
    const other = makeViewer({
      sessionId: 'guest-1',
      name: 'Cáo Tò Mò',
      avatar: '🦊',
      isOwner: true,
      isSelf: false,
    });

    render(<PresenceAvatars viewers={[self, other]} others={[other]} />);

    const trigger = screen.getByRole('button', { name: /Cáo Tò Mò đang xem/i });
    expect(trigger).toBeTruthy();

    fireEvent.click(trigger);

    expect(screen.getByRole('dialog', { name: 'Danh sách người đang xem' })).toBeTruthy();
    expect(screen.getByText('Đang xem (2)')).toBeTruthy();
    expect(screen.getByText('Cáo Tò Mò')).toBeTruthy();
    expect(screen.getByText('Chủ sở hữu')).toBeTruthy();
    expect(screen.getByText('Gấu Trúc Vui Vẻ')).toBeTruthy();
    expect(screen.getByText('Bạn')).toBeTruthy();
  });

  it('gom các người xem vượt quá maxVisible vào badge +N', () => {
    const others = [
      makeViewer({ sessionId: 'g1', name: 'Khách 1' }),
      makeViewer({ sessionId: 'g2', name: 'Khách 2' }),
      makeViewer({ sessionId: 'g3', name: 'Khách 3' }),
    ];
    render(<PresenceAvatars viewers={others} others={others} maxVisible={2} />);
    expect(screen.getByText('+1')).toBeTruthy();
  });
});
