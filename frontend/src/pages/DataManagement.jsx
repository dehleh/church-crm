import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, Shield, Trash2, Save, UserRoundX } from 'lucide-react';
import toast from 'react-hot-toast';
import { dataManagementAPI, membersAPI } from '../api/services';
import { useAuth } from '../context/AuthContext';

const PERIODS = [
  { value: '', label: 'Keep until manually changed' },
  { value: '365', label: '1 year' },
  { value: '730', label: '2 years' },
  { value: '1095', label: '3 years' },
  { value: '1825', label: '5 years' },
  { value: '3650', label: '10 years' },
];

export default function DataManagement() {
  const { user } = useAuth();
  const [retention, setRetention] = useState({ inactiveMemberDays: '', inactiveVisitorDays: '', communicationsDays: '' });
  const [eligible, setEligible] = useState({ inactiveMembers: 0, inactiveVisitors: 0, communications: 0 });
  const [requests, setRequests] = useState([]);
  const [members, setMembers] = useState([]);
  const [memberId, setMemberId] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [retentionResponse, requestResponse, memberResponse] = await Promise.all([
        dataManagementAPI.retention(), dataManagementAPI.privacyRequests(), membersAPI.list({ limit: 100 }),
      ]);
      const policy = retentionResponse.data?.data?.policy || {};
      setRetention({
        inactiveMemberDays: policy.inactive_member_days ?? '',
        inactiveVisitorDays: policy.inactive_visitor_days ?? '',
        communicationsDays: policy.communications_days ?? '',
      });
      setEligible(retentionResponse.data?.data?.eligible || {});
      setRequests(requestResponse.data?.data || []);
      const memberRows = memberResponse.data?.data || [];
      setMembers(memberRows);
      if (!memberId && memberRows.length) setMemberId(memberRows[0].id);
    } catch { toast.error('Unable to load church data management'); }
    finally { setLoading(false); }
  }, [memberId]);
  useEffect(() => { load(); }, [load]);

  const saveRetention = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = Object.fromEntries(Object.entries(retention).map(([key, value]) => [key, value === '' ? null : Number(value)]));
      const response = await dataManagementAPI.updateRetention(payload);
      setEligible(response.data?.data?.eligible || {});
      toast.success('Retention policy saved; scheduled cleanup runs daily');
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save retention policy'); }
    finally { setSaving(false); }
  };

  const exportData = async () => {
    setSaving(true);
    try {
      const response = await dataManagementAPI.exportChurch();
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers['content-disposition']?.match(/filename="?([^";]+)"?/)?.[1] || 'church-data-export.json';
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      toast.success('Church data export downloaded');
    } catch { toast.error('Church data export failed'); }
    finally { setSaving(false); }
  };

  const createRequest = async (event) => {
    event.preventDefault();
    if (!memberId || reason.trim().length < 8) return toast.error('Choose a member and explain the request');
    setSaving(true);
    try {
      await dataManagementAPI.requestMemberErasure(memberId, reason.trim());
      setReason('');
      toast.success('A second administrator must review the request');
      await load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not create erasure request'); }
    finally { setSaving(false); }
  };

  const review = async (request, decision) => {
    const note = window.prompt(`Add a review note for this ${decision} decision (at least 5 characters):`);
    if (!note || note.trim().length < 5) return;
    setSaving(true);
    try {
      await dataManagementAPI.reviewPrivacyRequest(request.id, decision, note.trim());
      toast.success(decision === 'approve' ? 'Personal details anonymized' : 'Request rejected');
      await load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not review request'); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="p-8 flex items-center gap-2 text-gray-500"><Loader2 className="animate-spin" size={18} /> Loading data controls…</div>;

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
      <header><p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">Church administration</p><h1 className="mt-1 text-2xl font-bold text-gray-900">Data management</h1><p className="mt-2 text-sm text-gray-600">Export your church records, set retention periods, and review personal-data erasure requests.</p></header>
      <section className="rounded-xl border border-indigo-100 bg-indigo-50 p-5 flex flex-wrap items-center justify-between gap-4">
        <div><h2 className="font-semibold text-indigo-950 flex items-center gap-2"><Download size={17} /> Export church data</h2><p className="mt-1 max-w-2xl text-sm text-indigo-900">Download a tenant-scoped JSON archive. Credentials and password/token fields are excluded. Exports are recorded in the audit log.</p></div>
        <button disabled={saving} onClick={exportData} className="btn-primary inline-flex items-center gap-2"><Download size={15} /> Download JSON</button>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="flex items-start gap-3"><Shield className="mt-0.5 text-indigo-600" size={20} /><div><h2 className="font-semibold text-gray-900">Retention policy</h2><p className="mt-1 text-sm text-gray-600">Inactive member and visitor details are anonymized. Old completed communications are deleted. Financial and audit records remain. A blank period disables that cleanup.</p></div></div>
        <form onSubmit={saveRetention} className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['inactiveMemberDays', 'Inactive members', eligible.inactiveMembers || 0],
            ['inactiveVisitorDays', 'Inactive visitors', eligible.inactiveVisitors || 0],
            ['communicationsDays', 'Completed communications', eligible.communications || 0],
          ].map(([key, label, count]) => <label key={key} className="text-sm font-medium text-gray-700">{label} after
            <select className="input mt-1" value={retention[key]} onChange={(e) => setRetention((current) => ({ ...current, [key]: e.target.value }))}>{PERIODS.map((period) => <option key={period.value} value={period.value}>{period.label}</option>)}</select>
            <span className="mt-1 block text-xs font-normal text-gray-500">{count} record(s) currently eligible</span>
          </label>)}
          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
            <p className="text-xs text-gray-500">Periods must be 90 days to 10 years. Cleanup runs daily and skips queued or scheduled messages.</p>
            <button disabled={saving} className="btn-primary inline-flex items-center gap-2"><Save size={15} /> Save retention policy</button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="flex items-start gap-3"><UserRoundX className="mt-0.5 text-amber-600" size={20} /><div><h2 className="font-semibold text-gray-900">Member personal-data erasure</h2><p className="mt-1 text-sm text-gray-600">Requesting administrator cannot approve their own request. Approval removes direct identifiers while preserving financial and audit references.</p></div></div>
        <form onSubmit={createRequest} className="mt-5 grid gap-3 md:grid-cols-[minmax(180px,0.7fr)_minmax(240px,1.3fr)_auto] md:items-end">
          <label className="text-sm font-medium text-gray-700">Member<select className="input mt-1" value={memberId} onChange={(e) => setMemberId(e.target.value)}><option value="">Choose member</option>{members.map((member) => <option key={member.id} value={member.id}>{member.first_name} {member.last_name} · {member.member_number}</option>)}</select></label>
          <label className="text-sm font-medium text-gray-700">Reason<textarea className="input mt-1" rows={2} minLength={8} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Document the request and its source" /></label>
          <button disabled={saving || !memberId || reason.trim().length < 8} className="btn-primary inline-flex items-center justify-center gap-2"><Trash2 size={15} /> Request erasure</button>
        </form>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <h2 className="font-semibold text-gray-900">Privacy request review</h2>
        <div className="mt-4 space-y-3">{requests.length === 0 ? <p className="text-sm text-gray-500">No privacy requests yet.</p> : requests.map((request) => <article key={request.id} className="rounded-lg border border-gray-100 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium text-gray-900">Member erasure · {request.first_name ? `${request.first_name} ${request.last_name}` : 'Member record unavailable'}</p><p className="mt-1 text-sm text-gray-600">{request.reason}</p><p className="mt-1 text-xs text-gray-500">Requested by {request.requester_first_name} {request.requester_last_name} · {new Date(request.requested_at).toLocaleString()}</p>{request.review_note && <p className="mt-1 text-xs text-gray-500">Review note: {request.review_note}</p>}</div><span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs capitalize text-gray-700">{request.status}</span></div>
          {request.status === 'requested' && request.requested_by !== user?.id && <div className="mt-3 flex gap-2"><button disabled={saving} onClick={() => review(request, 'approve')} className="btn-primary bg-emerald-600 hover:bg-emerald-700">Approve and anonymize</button><button disabled={saving} onClick={() => review(request, 'reject')} className="btn-secondary">Reject</button></div>}
          {request.status === 'requested' && request.requested_by === user?.id && <p className="mt-3 text-xs text-amber-700">A different church administrator must review this request.</p>}
        </article>)}</div>
      </section>
    </div>
  );
}
