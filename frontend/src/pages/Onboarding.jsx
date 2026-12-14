import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Circle, Loader2, SkipForward } from 'lucide-react';
import toast from 'react-hot-toast';
import { onboardingAPI } from '../api/services';

export default function Onboarding() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await onboardingAPI.checklist();
      setData(response.data?.data || null);
    } catch {
      toast.error('Could not load your ministry setup checklist');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const acknowledge = async (step, status) => {
    setSaving(step);
    try {
      const response = await onboardingAPI.acknowledge(step, status);
      setData(response.data?.data || null);
      toast.success(status === 'skipped' ? 'You can return to this step later' : 'Setup step completed');
    } catch {
      toast.error('Could not update setup progress');
    } finally {
      setSaving('');
    }
  };

  if (loading) return <div className="p-8 flex items-center gap-2 text-gray-500"><Loader2 className="animate-spin" size={18} /> Loading your setup checklist…</div>;
  if (!data) return <div className="p-8 text-gray-600">Your setup checklist is unavailable. Please refresh the page.</div>;

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">Ministry setup</p>
        <h1 className="mt-1 text-2xl font-bold text-gray-900">Get your ministry ready</h1>
        <p className="mt-2 text-sm text-gray-600">Complete the essentials first. You can return to optional setup later.</p>
      </header>
      <section className="rounded-xl border border-indigo-100 bg-indigo-50 p-5" aria-live="polite">
        <div className="flex items-center justify-between gap-4">
          <div><p className="font-semibold text-indigo-950">Setup progress</p><p className="text-sm text-indigo-800">{data.completed} of {data.total} steps complete</p></div>
          <span className="text-xl font-bold text-indigo-700">{data.percent}%</span>
        </div>
        <div className="mt-3 h-2 rounded-full bg-white"><div className="h-2 rounded-full bg-indigo-600 transition-all" style={{ width: `${data.percent}%` }} /></div>
      </section>
      <ol className="space-y-3">
        {data.steps.map((step, index) => (
          <li key={step.id} className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
            <div className="flex items-start gap-3">
              {step.complete ? <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={21} /> : <Circle className="mt-0.5 shrink-0 text-gray-300" size={21} />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-gray-900">{index + 1}. {step.title}</h2>
                  {!step.required && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">Optional</span>}
                  {step.status === 'skipped' && !step.complete && <span className="text-xs text-gray-500">Skipped for now</span>}
                </div>
                <p className="mt-1 text-sm text-gray-600">{step.description}</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {!step.complete && <Link to={step.href} className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:text-indigo-900">Open step <ArrowRight size={15} /></Link>}
                  {!step.required && !step.complete && <>
                    <button type="button" disabled={saving === step.id} onClick={() => acknowledge(step.id, 'completed')} className="text-sm font-medium text-gray-700 underline disabled:opacity-50">{saving === step.id ? 'Saving…' : 'Mark complete'}</button>
                    {step.status !== 'skipped' && <button type="button" disabled={saving === step.id} onClick={() => acknowledge(step.id, 'skipped')} className="inline-flex items-center gap-1 text-sm text-gray-500 disabled:opacity-50"><SkipForward size={14} /> Skip for now</button>}
                  </>}
                  {step.complete && <span className="text-sm font-medium text-emerald-700">Complete</span>}
                </div>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
