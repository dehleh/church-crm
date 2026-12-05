import { describe, it, expect, vi, beforeEach } from 'vitest';
import { triggerActiveAlertPopup, hasAlertPopped } from '../components/ui/ActiveAlertPopup';
import { notificationsAPI } from '../api/services';
import toast from 'react-hot-toast';

vi.mock('react-hot-toast', () => ({
  default: {
    custom: vi.fn(),
    dismiss: vi.fn(),
  },
}));

describe('PWA Active Pop-up Alerts & Staff Push API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('triggers floating active pop-up once per notification ID and deduplicates repeats', () => {
    const first = triggerActiveAlertPopup({
      id: 'notif-101',
      title: 'Budget Submitted',
      message: 'Choir submitted 2026 budget',
      actionUrl: '/budgets',
    });
    const second = triggerActiveAlertPopup({
      id: 'notif-101',
      title: 'Budget Submitted',
      message: 'Choir submitted 2026 budget',
      actionUrl: '/budgets',
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(hasAlertPopped('notif-101')).toBe(true);
    expect(toast.custom).toHaveBeenCalledTimes(1);
    expect(toast.custom).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        id: 'active-popup-notif-101',
        duration: 12000,
        position: 'top-right',
      })
    );
  });

  it('allows repeating non-deduped test pop-ups on demand', () => {
    triggerActiveAlertPopup({ title: 'Test 1', message: 'Body', dedupe: false });
    triggerActiveAlertPopup({ title: 'Test 2', message: 'Body', dedupe: false });
    expect(toast.custom).toHaveBeenCalledTimes(2);
  });

  it('exposes staff Web Push API helpers on notificationsAPI', () => {
    expect(typeof notificationsAPI.getVapidKey).toBe('function');
    expect(typeof notificationsAPI.getPushStatus).toBe('function');
    expect(typeof notificationsAPI.subscribePush).toBe('function');
    expect(typeof notificationsAPI.unsubscribePush).toBe('function');
    expect(typeof notificationsAPI.testPush).toBe('function');
  });
});
