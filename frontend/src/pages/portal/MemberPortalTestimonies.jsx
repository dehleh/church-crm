import { useEffect, useState } from 'react';
import { Loader2, Sparkles, Plus, X, CheckCircle2, Clock } from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { memberPortalAPI } from '../../api/memberClient';

const STATUS_META = {
  pending_review: { label: 'In Pastoral Review', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  approved_for_service: { label: 'Approved for Service', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  approved_online: { label: 'Published Online', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  shared_in_service: { label: 'Shared in Service', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  rejected: { label: 'Not Selected', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
};

const CATEGORIES = [
  { value: 'breakthrough', label: 'Breakthrough' },
  { value: 'healing', label: 'Healing & Health' },
  { value: 'provision', label: 'Financial Provision' },
  { value: 'salvation', label: 'Salvation & Restoration' },
  { value: 'deliverance', label: 'Deliverance' },
  { value: 'family', label: 'Family Blessing' },
  { value: 'academic_career', label: 'Academic / Career' },
  { value: 'other', label: 'Other Praise Report' },
];

export default function MemberPortalTestimonies() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const load = () => memberPortalAPI.listTestimonies().then((r) => setItems(r.data.data || []));

  useEffect(() => {
    load().catch(() => toast.error('Failed to load testimonies')).finally(() => setLoading(false));
  }, []);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Sparkles size={22} className="text-amber-500" /> Testimonies & Praise Reports
          </h1>
          <p className="text-gray-500 text-sm mt-1">
            Celebrate what God is doing in our church and share your testimony for pastoral approval.
          </p>
        </div>
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg shadow-sm shrink-0"
        >
          <Plus size={15} /> Share Testimony
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={28} className="animate-spin text-brand-500" />
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-dashed border-gray-200 rounded-xl text-center py-12">
          <Sparkles size={32} className="mx-auto text-gray-300 mb-2" />
          <p className="text-sm text-gray-500">No testimonies shared yet. Be the first to praise God!</p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((t) => {
            const st = STATUS_META[t.status] || { label: t.status, cls: 'bg-gray-100 text-gray-600 border-gray-200' };
            return (
              <div key={t.id} className="bg-white border border-gray-100 rounded-2xl p-5 shadow-xs space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-amber-50 text-amber-700">
                        {t.category?.replace(/_/g, ' ') || 'praise'}
                      </span>
                      {t.is_mine && (
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-brand-50 text-brand-700">
                          My Submission
                        </span>
                      )}
                      <span className="text-xs text-gray-400">
                        {format(new Date(t.testimony_date || t.created_at), 'MMM d, yyyy')}
                      </span>
                    </div>
                    <h3 className="font-bold text-gray-900 text-base mt-1.5">{t.title}</h3>
                  </div>

                  <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1 ${st.cls}`}>
                    {t.status === 'pending_review' ? <Clock size={11} /> : <CheckCircle2 size={11} />}
                    {st.label}
                  </span>
                </div>

                <p className="text-sm text-gray-700 whitespace-pre-line leading-relaxed">{t.content}</p>

                <div className="text-xs text-gray-400 pt-1 flex items-center justify-between">
                  <span>Shared by: <strong className="text-gray-600">{t.submitter_name}</strong></span>
                  {t.scheduled_service_date && (
                    <span className="text-emerald-700 font-medium">
                      Scheduled Service: {format(new Date(t.scheduled_service_date), 'MMM d, yyyy')}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {open && <TestimonyModal onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
    </div>
  );
}

function TestimonyModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ title: '', category: 'breakthrough', content: '', isAnonymous: false });
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.content.trim()) {
      return toast.error('Please add a title and your testimony');
    }
    setSaving(true);
    try {
      await memberPortalAPI.submitTestimony(form);
      toast.success('Testimony submitted for pastoral review!');
      onSaved();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit testimony');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl shadow-xl">
        <div className="flex items-center justify-between p-4 border-b border-gray-100">
          <h2 className="font-bold text-gray-900">Share Your Testimony</h2>
          <button onClick={onClose} type="button" className="p-1 text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <div>
            <label htmlFor="testimony-title" className="block text-xs font-semibold text-gray-600 mb-1">Title *</label>
            <input
              id="testimony-title"
              required
              className={inputCls}
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="e.g. Miraculous Healing & Job Breakthrough"
            />
          </div>
          <div>
            <label htmlFor="testimony-category" className="block text-xs font-semibold text-gray-600 mb-1">Category</label>
            <select
              id="testimony-category"
              className={inputCls}
              value={form.category}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
            >
              {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="testimony-content" className="block text-xs font-semibold text-gray-600 mb-1">Your Praise Report *</label>
            <textarea
              id="testimony-content"
              required
              rows={5}
              maxLength={3000}
              className={`${inputCls} resize-none`}
              value={form.content}
              onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
              placeholder="Share what God did so our church can rejoice with you..."
            />
          </div>
          <label htmlFor="testimony-anon" className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
            <input
              id="testimony-anon"
              type="checkbox"
              checked={form.isAnonymous}
              onChange={(e) => setForm((f) => ({ ...f, isAnonymous: e.target.checked }))}
              className="rounded text-amber-600"
            />
            Share anonymously (hide my name if approved)
          </label>
          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {saving ? 'Submitting…' : 'Submit Testimony'}
          </button>
        </form>
      </div>
    </div>
  );
}
