import { useEffect, useState } from 'react';
import { Loader2, AlertTriangle, Plus, X, Camera, CheckCircle2, ShieldAlert } from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { memberPortalAPI } from '../../api/memberClient';
import { getAssetUrl } from '../../api/client';

const STATUS_STYLE = {
  reported: 'bg-amber-50 text-amber-800 border-amber-200',
  investigating: 'bg-blue-50 text-blue-800 border-blue-200',
  under_repair: 'bg-purple-50 text-purple-800 border-purple-200',
  resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  dismissed: 'bg-gray-100 text-gray-600 border-gray-200',
};

const ISSUE_TYPES = [
  { value: 'damage', label: 'Property Damage' },
  { value: 'broken', label: 'Broken Furniture / Equipment' },
  { value: 'malfunction', label: 'Electrical / AV Malfunction' },
  { value: 'hazard', label: 'Safety / Water / Structural Hazard' },
  { value: 'vandalism_theft', label: 'Vandalism / Missing Item' },
  { value: 'other', label: 'Other Facility Issue' },
];

export default function MemberPortalFacilityReport() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const load = () => memberPortalAPI.listFacilityIncidents().then((r) => setItems(r.data.data || []));

  useEffect(() => {
    load().catch(() => toast.error('Failed to load reports')).finally(() => setLoading(false));
  }, []);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <ShieldAlert size={22} className="text-rose-600" /> Report Facility / Asset Issue
          </h1>
          <p className="text-gray-500 text-sm mt-1">
            Spot a broken chair, leaking pipe, faulty mic, or damaged church asset? Alert the facilities team immediately (anonymously if preferred).
          </p>
        </div>
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-lg shadow-sm shrink-0"
        >
          <Plus size={15} /> Report Issue
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={28} className="animate-spin text-brand-500" />
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-dashed border-gray-200 rounded-xl text-center py-12 px-4">
          <AlertTriangle size={32} className="mx-auto text-gray-300 mb-2" />
          <p className="text-sm text-gray-600 font-medium">You haven't reported any facility issues yet.</p>
          <p className="text-xs text-gray-400 mt-1">
            Note: Anonymous whistleblower reports are not tied to your profile for your privacy.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((r) => (
            <div key={r.id} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row gap-4">
              {r.photo_url && (
                <img
                  src={getAssetUrl(r.photo_url)}
                  alt={r.title}
                  className="w-full sm:w-28 h-28 object-cover rounded-xl border border-gray-100 shrink-0"
                />
              )}
              <div className="flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-gray-100 text-gray-600 mr-2">
                      {r.issue_type?.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs text-gray-400">{format(new Date(r.created_at), 'MMM d, yyyy')}</span>
                    <h3 className="font-bold text-gray-900 text-sm mt-1">{r.title}</h3>
                    <p className="text-xs text-gray-500 font-medium">Location: {r.facility_location}</p>
                  </div>
                  <span className={`text-[11px] uppercase font-semibold px-2.5 py-0.5 rounded-full border ${STATUS_STYLE[r.status] || 'bg-gray-100 text-gray-600'}`}>
                    {r.status?.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-gray-700">{r.description}</p>
                {r.action_taken && (
                  <div className="mt-2 p-2.5 bg-emerald-50 border border-emerald-100 rounded-lg text-xs text-emerald-900 flex items-start gap-1.5">
                    <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                    <div><strong>Facilities Action:</strong> {r.action_taken}</div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {open && <IncidentModal onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
    </div>
  );
}

function IncidentModal({ onClose, onSaved }) {
  const [form, setForm] = useState({
    title: '',
    facilityLocation: '',
    issueType: 'damage',
    severity: 'medium',
    description: '',
    photoUrl: '',
    isAnonymous: false,
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const handlePhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return toast.error('Image must be under 5MB');
    setUploading(true);
    try {
      const res = await memberPortalAPI.uploadPhoto(file);
      const url = res.data?.url || res.data?.data?.url;
      if (url) {
        setForm((f) => ({ ...f, photoUrl: url }));
        toast.success('Photo attached');
      }
    } catch {
      toast.error('Photo upload failed');
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.facilityLocation.trim() || !form.description.trim()) {
      return toast.error('Location, issue title, and description are required');
    }
    setSaving(true);
    try {
      await memberPortalAPI.submitFacilityIncident(form);
      toast.success('Facility report sent to the maintenance team!');
      onSaved();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit report');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-rose-500 focus:ring-2 focus:ring-rose-100 outline-none';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-4 border-b border-gray-100">
          <h2 className="font-bold text-gray-900">Report Facility / Asset Damage</h2>
          <button onClick={onClose} type="button" className="p-1 text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <div>
            <label htmlFor="inc-title" className="block text-xs font-semibold text-gray-600 mb-1">Issue Title *</label>
            <input
              id="inc-title"
              required
              className={inputCls}
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="e.g. Broken AC vent / Damaged chair in Gallery"
            />
          </div>
          <div>
            <label htmlFor="inc-loc" className="block text-xs font-semibold text-gray-600 mb-1">Location / Corner *</label>
            <input
              id="inc-loc"
              required
              className={inputCls}
              value={form.facilityLocation}
              onChange={(e) => setForm((f) => ({ ...f, facilityLocation: e.target.value }))}
              placeholder="e.g. Children's Church Room 2, Main Hall Left Wing"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="inc-type" className="block text-xs font-semibold text-gray-600 mb-1">Issue Type</label>
              <select
                id="inc-type"
                className={inputCls}
                value={form.issueType}
                onChange={(e) => setForm((f) => ({ ...f, issueType: e.target.value }))}
              >
                {ISSUE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="inc-sev" className="block text-xs font-semibold text-gray-600 mb-1">Urgency</label>
              <select
                id="inc-sev"
                className={inputCls}
                value={form.severity}
                onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value }))}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical Hazard</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="inc-desc" className="block text-xs font-semibold text-gray-600 mb-1">Details *</label>
            <textarea
              id="inc-desc"
              required
              rows={3}
              className={`${inputCls} resize-none`}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Describe the condition or what needs repair..."
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Attach Photo (Optional)</label>
            <div className="flex items-center gap-3">
              <label className="px-3 py-1.5 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer inline-flex items-center gap-1.5">
                <Camera size={14} /> {uploading ? 'Uploading…' : form.photoUrl ? 'Change Photo' : 'Snap / Upload Photo'}
                <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhoto} disabled={uploading} />
              </label>
              {form.photoUrl && (
                <img src={getAssetUrl(form.photoUrl)} alt="Preview" className="w-10 h-10 rounded-lg object-cover border border-gray-200" />
              )}
            </div>
          </div>
          <label htmlFor="inc-anon" className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none pt-1">
            <input
              id="inc-anon"
              type="checkbox"
              checked={form.isAnonymous}
              onChange={(e) => setForm((f) => ({ ...f, isAnonymous: e.target.checked }))}
              className="rounded text-rose-600"
            />
            Submit anonymously as a whistleblower report
          </label>
          <button
            type="submit"
            disabled={saving || uploading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <AlertTriangle size={14} />}
            {saving ? 'Submitting…' : 'Send Facility Report'}
          </button>
        </form>
      </div>
    </div>
  );
}
