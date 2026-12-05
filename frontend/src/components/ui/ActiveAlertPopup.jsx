import toast from 'react-hot-toast';
import { BellRing, ArrowRight, X } from 'lucide-react';
import { playNotificationChime, showLocalSystemPopup } from '../../utils/pushNotifications';

const SEEN_STORAGE_KEY = 'churchos_popped_alert_ids';

function getPoppedSet() {
  try {
    const raw = sessionStorage.getItem(SEEN_STORAGE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markAlertPopped(dedupeId) {
  if (!dedupeId) return;
  try {
    const set = getPoppedSet();
    set.add(String(dedupeId));
    // Cap stored keys to prevent unbounded sessionStorage growth
    const arr = Array.from(set).slice(-100);
    sessionStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota issues
  }
}

export function hasAlertPopped(dedupeId) {
  if (!dedupeId) return false;
  return getPoppedSet().has(String(dedupeId));
}

/**
 * Trigger an unmissable floating on-screen alert card + chime + OS notification pop-up.
 */
export function triggerActiveAlertPopup({
  id,
  title,
  message,
  actionUrl = '/',
  tag,
  onOpen,
  fireSystemNotification = true,
  dedupe = true,
}) {
  const dedupeKey = id || tag;
  if (dedupe && dedupeKey && hasAlertPopped(dedupeKey)) {
    return false;
  }
  if (dedupe && dedupeKey) {
    markAlertPopped(dedupeKey);
  }

  playNotificationChime();

  if (fireSystemNotification && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    showLocalSystemPopup({
      title,
      body: message,
      url: actionUrl,
      tag: tag || `churchos-active-${dedupeKey || Date.now()}`,
    });
  }

  toast.custom(
    (t) => (
      <div
        className={`max-w-md w-full bg-slate-900 text-white shadow-2xl rounded-2xl pointer-events-auto border border-indigo-400/40 ring-2 ring-indigo-500/30 p-4 transition-all ${
          t.visible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-amber-400 to-orange-400 text-slate-950 flex items-center justify-center flex-shrink-0 shadow-md">
            <BellRing size={20} className="animate-bounce" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                Live ChurchOS Alert
              </span>
              <button
                type="button"
                onClick={() => toast.dismiss(t.id)}
                className="text-slate-400 hover:text-white p-0.5 rounded"
                aria-label="Dismiss alert"
              >
                <X size={14} />
              </button>
            </div>
            <p className="text-sm font-bold text-white mt-0.5 leading-snug">{title}</p>
            {message && (
              <p className="text-xs text-slate-200 mt-1 leading-relaxed line-clamp-3">{message}</p>
            )}
            <div className="mt-3 flex items-center gap-2">
              {onOpen && (
                <button
                  type="button"
                  onClick={() => {
                    toast.dismiss(t.id);
                    onOpen();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold transition-colors"
                >
                  <span>Open & Review</span>
                  <ArrowRight size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={() => toast.dismiss(t.id)}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-medium transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      </div>
    ),
    {
      id: dedupeKey ? `active-popup-${dedupeKey}` : undefined,
      duration: 12000,
      position: 'top-right',
    }
  );

  return true;
}
