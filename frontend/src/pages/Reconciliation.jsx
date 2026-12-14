import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, CheckCircle2, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { financeAPI } from '../api/services';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/currency';

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') { field += '"'; i += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  if (rows.length < 2) throw new Error('The CSV needs a header and at least one statement row');
  const headers = rows[0].map((cell, i) => cell.replace(/^\uFEFF/, '').trim() || `Column ${i + 1}`);
  return rows.slice(1).map((values) => Object.fromEntries(headers.map((header, i) => [header, values[i] || ''])));
}

const parseMoney = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return 0;
  const negative = /^\(.*\)$/.test(raw);
  const amount = Number(raw.replace(/[(),\s$₦£€]/g, ''));
  return Number.isFinite(amount) ? (negative ? -Math.abs(amount) : amount) : NaN;
};
const dateValue = (value) => {
  const raw = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};
const autoField = (headers, patterns) => headers.find((header) => patterns.some((pattern) => pattern.test(header))) || '';

export default function Reconciliation() {
  const { user } = useAuth();
  const currency = user?.currency || 'NGN';
  const [accounts, setAccounts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [selected, setSelected] = useState(null);
  const [details, setDetails] = useState(null);
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState([]);
  const [mapping, setMapping] = useState({ date: '', description: '', reference: '', amount: '', debit: '', credit: '' });
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(false);
  const headers = useMemo(() => Object.keys(rawRows[0] || {}), [rawRows]);

  const load = useCallback(async () => {
    try {
      const [accountResponse, batchResponse] = await Promise.all([financeAPI.accounts(), financeAPI.reconciliationBatches()]);
      setAccounts(accountResponse.data?.data || []);
      setBatches(batchResponse.data?.data || []);
      if (!accountId && accountResponse.data?.data?.length) setAccountId(accountResponse.data.data[0].id);
    } catch { toast.error('Unable to load finance reconciliation'); }
  }, [accountId]);
  useEffect(() => { load(); }, [load]);

  const openBatch = async (id) => {
    setBusy(true);
    try {
      const response = await financeAPI.reconciliationBatch(id);
      setSelected(id);
      setDetails(response.data?.data || null);
    } catch { toast.error('Unable to load statement details'); }
    finally { setBusy(false); }
  };

  const chooseFile = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) return toast.error('Choose a CSV statement file');
    if (file.size > 5 * 1024 * 1024) return toast.error('Statement files must be 5 MB or smaller');
    try {
      const rows = parseCsv(await file.text());
      if (rows.length > 5000) return toast.error('Import up to 5,000 statement rows at a time');
      const cols = Object.keys(rows[0]);
      setRawRows(rows);
      setFileName(file.name);
      setMapping({
        date: autoField(cols, [/date/i]),
        description: autoField(cols, [/description/i, /memo/i, /narration/i, /details/i]),
        reference: autoField(cols, [/reference/i, /ref\b/i, /transaction.?id/i]),
        amount: autoField(cols, [/amount/i]),
        debit: autoField(cols, [/debit/i, /withdrawal/i]),
        credit: autoField(cols, [/credit/i, /deposit/i]),
      });
    } catch (err) { toast.error(err.message || 'Could not read this CSV file'); }
  };

  const importStatement = async () => {
    if (!accountId) return toast.error('Choose the finance account for this statement');
    if (!mapping.date || (!mapping.amount && !(mapping.debit && mapping.credit))) return toast.error('Map a date and amount, or both debit and credit columns');
    const rows = rawRows.map((source) => {
      const debit = mapping.debit ? parseMoney(source[mapping.debit]) : 0;
      const credit = mapping.credit ? parseMoney(source[mapping.credit]) : 0;
      const amount = mapping.debit && mapping.credit ? credit - debit : parseMoney(source[mapping.amount]);
      return {
        transactionDate: dateValue(source[mapping.date]),
        description: mapping.description ? source[mapping.description] : '',
        reference: mapping.reference ? source[mapping.reference] : '',
        amount,
      };
    });
    if (rows.some((row) => !row.transactionDate || !Number.isFinite(row.amount) || row.amount === 0)) return toast.error('Fix invalid dates or zero amounts in the statement before importing');
    setBusy(true);
    try {
      const response = await financeAPI.importStatement({ accountId, fileName, rows });
      toast.success(`${response.data?.data?.rowCount || rows.length} statement rows imported`);
      setRawRows([]); setFileName('');
      await load();
      await openBatch(response.data.data.id);
    } catch (err) { toast.error(err.response?.data?.message || 'Statement import failed'); }
    finally { setBusy(false); }
  };

  const refreshDetails = async () => { if (selected) await openBatch(selected); await load(); };
  const markIgnored = async (entry) => {
    const reason = window.prompt('Why should this statement row be ignored?');
    if (!reason) return;
    setBusy(true);
    try { await financeAPI.ignoreStatementEntry(entry.id, reason); toast.success('Row marked ignored'); await refreshDetails(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not ignore row'); }
    finally { setBusy(false); }
  };

  const complete = async () => {
    setBusy(true);
    try { await financeAPI.completeReconciliation(selected); toast.success('Statement reconciled'); await refreshDetails(); }
    catch (err) { toast.error(err.response?.data?.message || 'Complete all rows before reconciling'); }
    finally { setBusy(false); }
  };

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex items-start gap-3">
        <Link to="/finance" className="mt-1 rounded-lg p-2 text-gray-500 hover:bg-gray-100" aria-label="Back to finance"><ArrowLeft size={18} /></Link>
        <div><p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">Finance</p><h1 className="text-2xl font-bold text-gray-900">Giving reconciliation</h1><p className="mt-1 text-sm text-gray-600">Import a bank statement, match deposits and withdrawals to recorded transactions, and keep an auditable closeout.</p></div>
      </div>

      {!selected && <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
        <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-4">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2"><Upload size={17} /> Import bank CSV</h2>
          <label className="block text-sm font-medium text-gray-700">Finance account
            <select className="input mt-1" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Select account</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select>
          </label>
          <label className="block rounded-lg border-2 border-dashed border-gray-200 p-5 text-center text-sm text-gray-600 hover:border-indigo-300 cursor-pointer">
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => chooseFile(e.target.files?.[0])} />
            <FileSpreadsheet className="mx-auto mb-2 text-indigo-600" size={25} />{fileName || 'Choose a CSV statement file'}<span className="block text-xs text-gray-400 mt-1">Maximum 5 MB and 5,000 rows</span>
          </label>
          {headers.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
            {[
              ['date', 'Date column', true], ['description', 'Description column', false], ['reference', 'Reference column', false],
              ['amount', 'Signed amount column', false], ['debit', 'Debit column (optional)', false], ['credit', 'Credit column (optional)', false],
            ].map(([key, label, required]) => <label key={key} className="text-sm font-medium text-gray-700">{label}{required && ' *'}
              <select className="input mt-1" value={mapping[key]} onChange={(e) => setMapping((m) => ({ ...m, [key]: e.target.value }))}><option value="">{key === 'amount' ? 'Choose if no debit/credit pair' : 'Not mapped'}</option>{headers.map((header) => <option key={header} value={header}>{header}</option>)}</select>
            </label>)}
          </div>}
          {rawRows.length > 0 && <div className="space-y-3"><p className="text-sm text-gray-600">Previewing {Math.min(5, rawRows.length)} of {rawRows.length} rows. Review the column mappings before importing.</p><button disabled={busy} onClick={importStatement} className="btn-primary inline-flex items-center gap-2">{busy ? <Loader2 className="animate-spin" size={15} /> : <Upload size={15} />} Import statement</button></div>}
        </section>
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="font-semibold text-gray-900">Previous statements</h2>
          <div className="mt-3 divide-y divide-gray-100">{batches.length === 0 ? <p className="py-6 text-sm text-gray-500">No statements imported yet.</p> : batches.map((batch) => <button key={batch.id} onClick={() => openBatch(batch.id)} className="w-full py-3 text-left hover:bg-gray-50 px-2 rounded-lg">
            <span className="flex justify-between gap-3"><strong className="text-sm text-gray-900 truncate">{batch.source_file_name}</strong><span className={`text-xs rounded-full px-2 py-0.5 ${batch.status === 'reconciled' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{batch.status}</span></span>
            <span className="mt-1 block text-xs text-gray-500">{batch.account_name} · {batch.matched_count}/{batch.entries_count} matched</span>
          </button>)}</div>
        </section>
      </div>}

      {selected && details && <section className="rounded-xl border border-gray-200 bg-white overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div><button onClick={() => { setSelected(null); setDetails(null); }} className="text-sm text-indigo-700 hover:underline">← All statements</button><h2 className="mt-2 text-lg font-semibold text-gray-900">{details.batch.source_file_name}</h2><p className="text-sm text-gray-500">{details.batch.account_name} · {details.entries.filter((entry) => entry.status === 'matched').length} matched · {details.entries.filter((entry) => entry.status === 'unmatched').length} unmatched</p></div>
          {details.batch.status === 'open' && <button disabled={busy || details.entries.some((entry) => entry.status === 'unmatched')} onClick={complete} className="btn-primary inline-flex items-center gap-2"><CheckCircle2 size={15} /> Reconcile statement</button>}
        </div>
        <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="p-3 text-left">Date / bank details</th><th className="p-3 text-right">Amount</th><th className="p-3 text-left">Suggested transaction</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead><tbody className="divide-y divide-gray-100">
          {details.entries.map((entry) => <tr key={entry.id} className="align-top"><td className="p-3"><strong>{String(entry.transaction_date).slice(0, 10)}</strong><p className="max-w-xs text-gray-600">{entry.description || '—'}</p>{entry.reference && <small className="text-gray-400">Ref: {entry.reference}</small>}</td><td className="p-3 text-right font-semibold">{formatCurrency(Math.abs(Number(entry.amount)), currency)} <span className="text-xs text-gray-500">{Number(entry.amount) > 0 ? 'credit' : 'debit'}</span></td><td className="p-3 min-w-64">
            {entry.status === 'matched' ? <span>{entry.matched_reference || entry.matched_description || 'Matched transaction'}<small className="block text-gray-500">{String(entry.matched_date).slice(0, 10)} · {formatCurrency(Number(entry.matched_amount), currency)}</small></span> : entry.suggestions?.length ? <div className="space-y-2">{entry.suggestions.slice(0, 3).map((candidate) => <button key={candidate.id} disabled={busy || details.batch.status !== 'open'} onClick={async () => { setBusy(true); try { await financeAPI.matchStatementEntry(entry.id, candidate.id); toast.success('Transaction matched'); await refreshDetails(); } catch (err) { toast.error(err.response?.data?.message || 'Could not match transaction'); } finally { setBusy(false); } }} className="block w-full rounded-lg border border-gray-200 p-2 text-left hover:border-indigo-300 disabled:opacity-50"><strong>{candidate.reference || candidate.description || 'Transaction'}</strong><small className="block text-gray-500">{String(candidate.transaction_date).slice(0, 10)} · {formatCurrency(Number(candidate.amount), currency)}</small></button>)}</div> : <span className="text-gray-400">No exact suggestions</span>}
            {entry.status === 'ignored' && <span className="text-gray-600">Ignored: {entry.match_note}</span>}
          </td><td className="p-3 text-center"><span className={`rounded-full px-2 py-1 text-xs ${entry.status === 'matched' ? 'bg-emerald-50 text-emerald-700' : entry.status === 'ignored' ? 'bg-gray-100 text-gray-600' : 'bg-amber-50 text-amber-700'}`}>{entry.status}</span></td><td className="p-3 text-center">{entry.status === 'unmatched' && details.batch.status === 'open' && <button disabled={busy} onClick={() => markIgnored(entry)} className="inline-flex items-center gap-1 text-xs text-gray-600 hover:text-gray-900"><X size={14} /> Ignore</button>}{entry.status === 'matched' && <Check className="mx-auto text-emerald-600" size={17} />}</td></tr>)}
        </tbody></table></div>
      </section>}
      {busy && !details && <div className="flex items-center gap-2 text-gray-500"><Loader2 className="animate-spin" size={16} /> Loading…</div>}
    </div>
  );
}
