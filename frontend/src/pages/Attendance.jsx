import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Search, Check, Users, Save, Loader2, CalendarDays,
  ShieldCheck, Baby, Bell, Printer, KeyRound, AlertTriangle, Plus, Phone, UserCheck, X,
  Calculator, Globe, Minus, Sparkles, RotateCcw, CheckCircle2, BarChart3, Building2, Clock, Info,
  TrendingUp, RefreshCw, Copy, QrCode
} from 'lucide-react';
import { eventsAPI, membersAPI, childCheckInAPI } from '../api/services';
import { useAuth } from '../context/AuthContext';
import Modal from '../components/ui/Modal';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';

function EventPicker() {
  const navigate = useNavigate();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('all'); // 'all' | 'sunday_service' | 'midweek' | 'special'
  const [searchQuery, setSearchQuery] = useState('');
  const [creatingQuick, setCreatingQuick] = useState(false);
  const [syncingWeek, setSyncingWeek] = useState(false);

  const fetchEvents = useCallback(async ({ autoSync = false } = {}) => {
    setLoading(true);
    try {
      const res = await eventsAPI.list({ limit: 60 });
      const rows = res.data.data || [];
      setEvents(rows);

      // Auto-create this week's Sunday & Midweek sessions cleanly if none exist yet in this week
      if (autoSync) {
        const now = new Date();
        const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay(), 0, 0, 0, 0);
        const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6, 23, 59, 59, 999);
        const hasThisWeekWeekly = rows.some((ev) => {
          if (!ev.start_datetime) return false;
          const dt = new Date(ev.start_datetime);
          return dt >= weekStart && dt <= weekEnd && (ev.event_type === 'sunday_service' || ev.event_type === 'midweek');
        });
        if (!hasThisWeekWeekly) {
          const syncRes = await eventsAPI.ensureWeeklyServices().catch(() => null);
          if (syncRes?.data?.createdCount > 0) {
            const refreshed = await eventsAPI.list({ limit: 60 });
            setEvents(refreshed.data.data || []);
          }
        }
      }
    } catch {
      toast.error('Failed to load attendance services');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEvents({ autoSync: true });
  }, [fetchEvents]);

  const handleSyncWeekly = async () => {
    setSyncingWeek(true);
    try {
      const res = await eventsAPI.ensureWeeklyServices();
      toast.success(res.data?.message || 'Weekly services synced');
      await fetchEvents({ autoSync: false });
    } catch {
      toast.error('Could not sync weekly services');
    } finally {
      setSyncingWeek(false);
    }
  };

  const handleQuickCreate = async (type) => {
    const isSunday = type === 'sunday_service';
    const now = new Date();
    const title = isSunday
      ? `Sunday Celebration Service — ${format(now, 'MMM d, yyyy')}`
      : `Midweek Service & Bible Study — ${format(now, 'MMM d, yyyy')}`;
    setCreatingQuick(true);
    try {
      const res = await eventsAPI.create({
        title,
        eventType: type,
        startDatetime: now.toISOString(),
        location: 'Main Auditorium',
        description: `Regular weekly ${isSunday ? 'Sunday celebration' : 'midweek'} service session.`,
        reminderEnabled: false,
      });
      toast.success(`${isSunday ? 'Sunday' : 'Midweek'} service session ready for check-in!`);
      navigate(`/events/${res.data.data.id}/attendance`);
    } catch {
      toast.error('Failed to create quick service session');
    } finally {
      setCreatingQuick(false);
    }
  };

  const classifyEvent = (ev) => {
    if (ev.event_type === 'sunday_service' || ev.title?.toLowerCase().includes('sunday')) return 'sunday_service';
    if (ev.event_type === 'midweek' || ev.title?.toLowerCase().includes('midweek') || ev.title?.toLowerCase().includes('wednesday')) return 'midweek';
    return 'special';
  };

  const filteredEvents = events.filter((ev) => {
    const kind = classifyEvent(ev);
    if (filterType !== 'all' && kind !== filterType) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        ev.title?.toLowerCase().includes(q) ||
        ev.branch_name?.toLowerCase().includes(q) ||
        ev.location?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Compute summary KPIs from recorded services
  const getPresentCount = (ev) => Number(ev.actual_attendance || ev.attendance_count || 0);
  const getOnlineCount = (ev) => Number(ev.attendance_breakdown?.online || 0);
  const recordedEvents = events.filter((ev) => getPresentCount(ev) > 0);
  const latestRecorded = recordedEvents[0] || events[0] || null;
  const sundayRecorded = recordedEvents.filter((ev) => classifyEvent(ev) === 'sunday_service');
  const midweekRecorded = recordedEvents.filter((ev) => classifyEvent(ev) === 'midweek');
  const avgSunday = sundayRecorded.length
    ? Math.round(sundayRecorded.reduce((s, e) => s + getPresentCount(e), 0) / sundayRecorded.length)
    : 0;
  const avgMidweek = midweekRecorded.length
    ? Math.round(midweekRecorded.reduce((s, e) => s + getPresentCount(e), 0) / midweekRecorded.length)
    : 0;
  const avgOnline = recordedEvents.length
    ? Math.round(recordedEvents.reduce((s, e) => s + getOnlineCount(e), 0) / recordedEvents.length)
    : 0;

  const trendSeries = recordedEvents.slice(0, 8).reverse();
  const maxTrendVal = Math.max(1, ...trendSeries.map((e) => getPresentCount(e)));

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      {/* Page Header & Quick Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="page-title mb-1">Attendance & Weekly Service Register</h1>
          <p className="text-gray-500 text-sm">
            Record rapid usher headcounts, member roster check-ins, and KidCheck tags across weekly services and special events.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSyncWeekly}
            disabled={syncingWeek}
            className="btn-secondary text-xs py-2 px-3"
            title="Ensure this week's Sunday & Midweek services appear automatically from church settings"
          >
            <RefreshCw size={13} className={syncingWeek ? 'animate-spin' : ''} />
            <span>{syncingWeek ? 'Syncing…' : 'Sync This Week'}</span>
          </button>
          <button
            onClick={() => handleQuickCreate('sunday_service')}
            disabled={creatingQuick}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 shadow-sm transition-colors"
          >
            {creatingQuick ? <Loader2 size={13} className="animate-spin" /> : <Plus size={14} />}
            Sunday Service
          </button>
          <button
            onClick={() => handleQuickCreate('midweek')}
            disabled={creatingQuick}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 shadow-sm transition-colors"
          >
            {creatingQuick ? <Loader2 size={13} className="animate-spin" /> : <Plus size={14} />}
            Midweek Service
          </button>
          <button
            onClick={() => navigate('/events')}
            className="btn-secondary text-xs py-2 px-3"
          >
            <CalendarDays size={13} /> Special Event
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-4 border-l-4 border-l-emerald-500">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Latest Service</span>
            <Calculator size={15} className="text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold font-display text-gray-900 mt-1.5">
            {latestRecorded ? getPresentCount(latestRecorded).toLocaleString() : '0'}
          </p>
          <p className="text-xs text-gray-400 mt-1 truncate">
            {latestRecorded ? latestRecorded.title : 'No recorded services yet'}
          </p>
        </div>

        <div className="card p-4 border-l-4 border-l-blue-500">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Sunday Average</span>
            <Users size={15} className="text-blue-600" />
          </div>
          <p className="text-2xl font-extrabold font-display text-gray-900 mt-1.5">
            {avgSunday.toLocaleString()}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            Across {sundayRecorded.length} recorded Sunday{sundayRecorded.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="card p-4 border-l-4 border-l-purple-500">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Midweek Average</span>
            <TrendingUp size={15} className="text-purple-600" />
          </div>
          <p className="text-2xl font-extrabold font-display text-gray-900 mt-1.5">
            {avgMidweek.toLocaleString()}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            Across {midweekRecorded.length} recorded Midweek{midweekRecorded.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="card p-4 border-l-4 border-l-cyan-500">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Avg Online Reach</span>
            <Globe size={15} className="text-cyan-600" />
          </div>
          <p className="text-2xl font-extrabold font-display text-gray-900 mt-1.5">
            {avgOnline.toLocaleString()}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {events.length} total service session{events.length === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {/* Compact Attendance Trend Bar Strip */}
      {trendSeries.length >= 2 && (
        <div className="card p-4 sm:p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <BarChart3 size={16} className="text-brand-600" />
                Recent Service Attendance Trend
              </h3>
              <p className="text-xs text-gray-400">Last {trendSeries.length} recorded services (click any bar to open)</p>
            </div>
            <div className="hidden sm:flex items-center gap-3 text-[11px] text-gray-500">
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-blue-500 inline-block" /> Sunday</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-purple-500 inline-block" /> Midweek</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-slate-500 inline-block" /> Special</span>
            </div>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2.5 items-end h-32 pt-4">
            {trendSeries.map((ev) => {
              const cnt = getPresentCount(ev);
              const pct = Math.max(12, Math.round((cnt / maxTrendVal) * 100));
              const kind = classifyEvent(ev);
              const barColor = kind === 'sunday_service' ? 'bg-blue-500 hover:bg-blue-600' : kind === 'midweek' ? 'bg-purple-500 hover:bg-purple-600' : 'bg-slate-500 hover:bg-slate-600';
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => navigate(`/events/${ev.id}/attendance?tab=headcount`)}
                  className="flex flex-col items-center h-full justify-end group"
                  title={`${ev.title}: ${cnt.toLocaleString()}`}
                >
                  <span className="text-[11px] font-bold text-gray-700 mb-1">{cnt.toLocaleString()}</span>
                  <div className="w-full max-w-[40px] flex-1 flex items-end">
                    <div
                      style={{ height: `${pct}%` }}
                      className={`w-full rounded-t-md transition-all ${barColor}`}
                    />
                  </div>
                  <span className="text-[10px] text-gray-400 mt-1.5 truncate max-w-full">
                    {ev.start_datetime ? format(parseISO(ev.start_datetime), 'MMM d') : '—'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Weekly Attendance Register Table */}
      <div className="table-wrapper">
        <div className="px-4 py-3 border-b border-gray-100 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: `All (${events.length})` },
              { id: 'sunday_service', label: `Sunday (${events.filter((e) => classifyEvent(e) === 'sunday_service').length})` },
              { id: 'midweek', label: `Midweek (${events.filter((e) => classifyEvent(e) === 'midweek').length})` },
              { id: 'special', label: `Special Events (${events.filter((e) => classifyEvent(e) === 'special').length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilterType(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  filterType === tab.id
                    ? 'bg-brand-600 text-white'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px] sm:w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              className="input pl-8 py-1.5 h-9 text-xs"
              placeholder="Search service or branch…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-14"><Loader2 size={26} className="animate-spin text-brand-500" /></div>
        ) : filteredEvents.length === 0 ? (
          <div className="text-center py-14 px-4">
            <CalendarDays size={38} className="mx-auto text-gray-300 mb-3" />
            <p className="text-gray-700 font-semibold text-sm">No service sessions match this filter</p>
            <p className="text-gray-400 text-xs mt-1">
              Click <strong>Sync This Week</strong> or add today&apos;s Sunday / Midweek service above to start taking attendance.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Service Session</th>
                  <th>Type</th>
                  <th>Date & Time</th>
                  <th>Demographics (M / W / C / G)</th>
                  <th>Online</th>
                  <th>Total Present</th>
                  <th className="sticky right-0 z-20 bg-gray-50 text-right shadow-[-8px_0_12px_-10px_rgba(15,23,42,0.35)]">Record / Check-In</th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.map((ev) => {
                  const kind = classifyEvent(ev);
                  const headcount = getPresentCount(ev);
                  const bd = ev.attendance_breakdown && typeof ev.attendance_breakdown === 'object' ? ev.attendance_breakdown : null;
                  const online = bd ? Number(bd.online || 0) : 0;
                  const hasBreakdown = bd && (Number(bd.men) > 0 || Number(bd.women) > 0 || Number(bd.children) > 0 || Number(bd.visitors) > 0);
                  return (
                    <tr key={ev.id}>
                      <td>
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                            kind === 'sunday_service' ? 'bg-blue-50 text-blue-600' : kind === 'midweek' ? 'bg-purple-50 text-purple-600' : 'bg-gray-100 text-gray-600'
                          }`}>
                            <CalendarDays size={15} />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-gray-900 text-sm truncate max-w-[260px]">{ev.title}</p>
                            <p className="text-[11px] text-gray-400 truncate">
                              {ev.branch_name || 'Main Church'}{ev.location ? ` · ${ev.location}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${
                          kind === 'sunday_service' ? 'badge-blue' : kind === 'midweek' ? 'badge-purple' : 'badge-gray'
                        }`}>
                          {kind === 'sunday_service' ? 'Sunday' : kind === 'midweek' ? 'Midweek' : 'Event'}
                        </span>
                      </td>
                      <td className="text-xs text-gray-600 whitespace-nowrap">
                        {ev.start_datetime ? format(parseISO(ev.start_datetime), 'EEE, MMM d, yyyy · h:mm a') : 'Scheduled'}
                      </td>
                      <td>
                        {hasBreakdown ? (
                          <div className="flex items-center gap-1 text-[11px] font-medium">
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">{bd.men || 0}M</span>
                            <span className="px-1.5 py-0.5 rounded bg-pink-50 text-pink-700">{bd.women || 0}W</span>
                            <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700">{bd.children || 0}C</span>
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">{bd.visitors || 0}G</span>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="text-xs font-medium text-cyan-700">
                        {online > 0 ? online.toLocaleString() : '—'}
                      </td>
                      <td>
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${
                          headcount > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-gray-100 text-gray-500'
                        }`}>
                          {headcount > 0 ? `${headcount.toLocaleString()} Present` : 'Pending'}
                        </span>
                      </td>
                      <td className="sticky right-0 z-10 bg-white shadow-[-8px_0_12px_-10px_rgba(15,23,42,0.25)]">
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            onClick={() => navigate(`/events/${ev.id}/attendance?tab=headcount`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
                          >
                            <Calculator size={12} /> Headcount
                          </button>
                          <button
                            onClick={() => navigate(`/events/${ev.id}/attendance?tab=general`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 transition-colors"
                          >
                            <Users size={12} className="text-blue-600" /> Roster
                          </button>
                          <button
                            onClick={() => navigate(`/events/${ev.id}/attendance?tab=children`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 transition-colors"
                          >
                            <Baby size={12} /> KidCheck
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AttendancePage() {
  const { eventId } = useParams();
  if (!eventId) return <EventPicker />;
  return <AttendanceRecorder eventId={eventId} />;
}

function AttendanceRecorder({ eventId }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(
    urlTab === 'children' ? 'children' : urlTab === 'general' ? 'general' : 'headcount'
  );
  const [event, setEvent] = useState(null);

  useEffect(() => {
    if (urlTab === 'children' || urlTab === 'general' || urlTab === 'headcount') {
      setActiveTab(urlTab);
    }
  }, [urlTab]);

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  // Usher Headcount State
  const [headcountForm, setHeadcountForm] = useState({
    men: 0,
    women: 0,
    children: 0,
    visitors: 0,
    online: 0,
    notes: '',
    countedBy: '',
    countingTiming: 'during_offering',
    sections: [
      { name: 'Main Sanctuary', count: 0 },
      { name: 'Balcony / Gallery', count: 0 },
      { name: 'Overflow Canopy / Hall B', count: 0 },
      { name: 'Children Wing', count: 0 },
    ]
  });
  const [showSections, setShowSections] = useState(false);
  const [savingHeadcount, setSavingHeadcount] = useState(false);

  // Sync headcount form when event is loaded
  useEffect(() => {
    if (event?.attendance_breakdown && typeof event.attendance_breakdown === 'object') {
      const bd = event.attendance_breakdown;
      setHeadcountForm(prev => ({
        ...prev,
        men: Number(bd.men || 0),
        women: Number(bd.women || 0),
        children: Number(bd.children || 0),
        visitors: Number(bd.visitors || 0),
        online: Number(bd.online || 0),
        notes: bd.notes || '',
        countedBy: bd.counted_by || (user?.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : ''),
        countingTiming: bd.counting_timing || prev.countingTiming,
        sections: Array.isArray(bd.sections) && bd.sections.length > 0 ? bd.sections : prev.sections,
      }));
      if (Array.isArray(bd.sections) && bd.sections.some(s => Number(s.count) > 0)) {
        setShowSections(true);
      }
    } else if (user && !headcountForm.countedBy) {
      setHeadcountForm(prev => ({
        ...prev,
        countedBy: `${user.first_name || ''} ${user.last_name || ''}`.trim()
      }));
    }
  }, [event, user]);

  const handleStepCount = (field, delta) => {
    setHeadcountForm(prev => ({
      ...prev,
      [field]: Math.max(0, (Number(prev[field]) || 0) + delta)
    }));
  };

  const handleDirectCountChange = (field, val) => {
    const num = Math.max(0, parseInt(val) || 0);
    setHeadcountForm(prev => ({
      ...prev,
      [field]: isNaN(num) ? 0 : num
    }));
  };

  const handleSectionCountChange = (idx, val) => {
    const num = Math.max(0, parseInt(val) || 0);
    setHeadcountForm(prev => {
      const nextSections = [...prev.sections];
      nextSections[idx] = { ...nextSections[idx], count: isNaN(num) ? 0 : num };
      return { ...prev, sections: nextSections };
    });
  };

  const totalInPerson = (Number(headcountForm.men) || 0) +
    (Number(headcountForm.women) || 0) +
    (Number(headcountForm.children) || 0) +
    (Number(headcountForm.visitors) || 0);
  const totalOverall = totalInPerson + (Number(headcountForm.online) || 0);

  const handleSaveHeadcount = async () => {
    setSavingHeadcount(true);
    try {
      const res = await eventsAPI.saveHeadcount(eventId, {
        ...headcountForm,
        totalInPerson,
        totalOverall
      });
      toast.success(res.data?.message || 'Headcount tally saved successfully!');
      if (res.data?.data) {
        setEvent(res.data.data);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save headcount tally');
    } finally {
      setSavingHeadcount(false);
    }
  };

  const handleResetHeadcount = () => {
    if (!window.confirm('Reset all headcount tallies for this service to zero?')) return;
    setHeadcountForm(prev => ({
      ...prev,
      men: 0,
      women: 0,
      children: 0,
      visitors: 0,
      online: 0,
      notes: '',
      sections: prev.sections.map(s => ({ ...s, count: 0 }))
    }));
  };

  // General Attendance State
  const [members, setMembers] = useState([]);
  const [checked, setChecked] = useState(new Set());
  const [existing, setExisting] = useState(new Set());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Child Check-In State
  const [childrenList, setChildrenList] = useState([]);
  const [loadingChildren, setLoadingChildren] = useState(false);
  const [childSearch, setChildSearch] = useState('');
  const [classroomFilter, setClassroomFilter] = useState('all');
  const [showCheckInModal, setShowCheckInModal] = useState(false);
  const [showTagModal, setShowTagModal] = useState(false);
  const [activeClaimTag, setActiveClaimTag] = useState(null);

  // Child Check-in Form
  const [childForm, setChildForm] = useState({
    childName: '',
    classroom: 'Toddlers',
    parentName: '',
    parentPhone: '',
    allergiesMedical: '',
    notes: '',
  });
  const [submittingChild, setSubmittingChild] = useState(false);

  // Fast Family Lookup State
  const [familyLookupQuery, setFamilyLookupQuery] = useState('');
  const [familySearchResults, setFamilySearchResults] = useState([]);
  const [searchingFamily, setSearchingFamily] = useState(false);
  const [selectedFamily, setSelectedFamily] = useState(null);
  const [selectedChildIds, setSelectedChildIds] = useState(new Set());
  const [checkInMode, setCheckInMode] = useState('family'); // 'family' | 'manual'

  // Checkout Modal State
  const [checkoutTarget, setCheckoutTarget] = useState(null);
  const [securityCodeInput, setSecurityCodeInput] = useState('');
  const [pickupPersonName, setPickupPersonName] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);

  // Paging Parent State
  const [pageTarget, setPageTarget] = useState(null);
  const [pageReason, setPageReason] = useState('Please attend to your child at the children wing.');
  const [paging, setPaging] = useState(false);

  const fetchGeneralData = useCallback(async () => {
    setLoading(true);
    try {
      const [membersRes, attendanceRes, evRes] = await Promise.all([
        membersAPI.list({ limit: 500, status: 'active' }),
        eventsAPI.getAttendance(eventId),
        eventsAPI.get(eventId).catch(() => eventsAPI.list({ limit: 100 })),
      ]);
      const ev = evRes.data?.data && !Array.isArray(evRes.data.data)
        ? evRes.data.data
        : (evRes.data?.data || []).find(e => e.id === eventId);
      setEvent(ev);
      setMembers(membersRes.data?.data || []);
      const existingIds = new Set((attendanceRes.data?.data || []).map(a => a.member_id).filter(Boolean));
      setExisting(existingIds);
      setChecked(new Set(existingIds));
    } catch {
      toast.error('Failed to load attendance data');
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  const fetchChildren = useCallback(async () => {
    setLoadingChildren(true);
    try {
      const res = await childCheckInAPI.list({ eventId, status: 'all' });
      setChildrenList(res.data.data || []);
    } catch {
      toast.error('Failed to load child check-in list');
    } finally {
      setLoadingChildren(false);
    }
  }, [eventId]);

  useEffect(() => {
    fetchGeneralData();
    fetchChildren();
  }, [fetchGeneralData, fetchChildren]);

  // General Attendance Handlers
  const filteredMembers = members.filter(m => {
    if (!search) return true;
    const q = search.toLowerCase();
    return `${m.first_name} ${m.last_name}`.toLowerCase().includes(q)
      || (m.member_number || '').toLowerCase().includes(q)
      || (m.phone || '').includes(q);
  });

  const toggle = (id) => {
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(id)) { if (!existing.has(id)) next.delete(id); }
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => setChecked(new Set(filteredMembers.map(m => m.id)));
  const clearAll = () => setChecked(new Set(existing));

  const handleSaveGeneral = async () => {
    const newIds = [...checked].filter(id => !existing.has(id));
    if (newIds.length === 0) return toast('No new check-ins to record', { icon: 'ℹ️' });
    setSaving(true);
    try {
      await eventsAPI.recordAttendance(eventId, { memberIds: newIds, checkInMethod: 'manual' });
      toast.success(`${newIds.length} attendance record(s) saved!`);
      fetchGeneralData();
    } catch {
      toast.error('Failed to save attendance');
    } finally {
      setSaving(false);
    }
  };

  // Child Check-In Handlers
  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    if (!childForm.childName.trim() || !childForm.parentName.trim() || !childForm.parentPhone.trim()) {
      return toast.error('Child name, parent name, and parent phone are required');
    }

    setSubmittingChild(true);
    try {
      const res = await childCheckInAPI.checkIn({
        eventId,
        ...childForm,
      });
      toast.success(res.data.message || 'Child checked in securely!');
      setActiveClaimTag(res.data.data);
      setShowCheckInModal(false);
      setShowTagModal(true);
      setChildForm({
        childName: '',
        classroom: 'Toddlers',
        parentName: '',
        parentPhone: '',
        allergiesMedical: '',
        notes: '',
      });
      fetchChildren();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to check in child');
    } finally {
      setSubmittingChild(false);
    }
  };

  const handleSearchFamily = async (e) => {
    if (e) e.preventDefault();
    if (!familyLookupQuery.trim()) return toast.error('Enter parent phone or name to lookup');
    setSearchingFamily(true);
    try {
      const res = await childCheckInAPI.familyLookup({ search: familyLookupQuery.trim(), eventId });
      const families = res.data.data || [];
      setFamilySearchResults(families);
      if (families.length === 0) {
        toast('No matching family found. You can enter details manually below.', { icon: 'ℹ️' });
      } else if (families.length === 1) {
        handleSelectFamily(families[0]);
      }
    } catch {
      toast.error('Failed to lookup family');
    } finally {
      setSearchingFamily(false);
    }
  };

  const handleSelectFamily = (fam) => {
    setSelectedFamily(fam);
    // Auto-select children who are not yet checked in
    const unChecked = new Set((fam.children || []).filter(c => !c.isCheckedIn).map(c => c.id));
    setSelectedChildIds(unChecked);
  };

  const toggleSelectChild = (childId) => {
    setSelectedChildIds(prev => {
      const next = new Set(prev);
      if (next.has(childId)) next.delete(childId);
      else next.add(childId);
      return next;
    });
  };

  const handleBulkCheckInFamily = async () => {
    if (!selectedFamily || selectedChildIds.size === 0) {
      return toast.error('Please select at least one child to check in');
    }
    const childrenToCheckIn = selectedFamily.children.filter(c => selectedChildIds.has(c.id));
    setSubmittingChild(true);
    try {
      let lastCreatedTag = null;
      for (const ch of childrenToCheckIn) {
        const res = await childCheckInAPI.checkIn({
          eventId,
          childName: ch.name,
          childMemberId: ch.id,
          classroom: ch.suggestedClassroom || 'Children',
          parentName: selectedFamily.parent.name,
          parentPhone: selectedFamily.parent.phone,
          parentMemberId: selectedFamily.parent.id,
          allergiesMedical: ch.allergiesMedical,
        });
        lastCreatedTag = res.data.data;
      }
      toast.success(`${childrenToCheckIn.length} child(ren) checked in securely! Security codes sent via SMS/WhatsApp.`);
      setActiveClaimTag(lastCreatedTag);
      setShowCheckInModal(false);
      setShowTagModal(true);
      setSelectedFamily(null);
      setFamilySearchResults([]);
      setFamilyLookupQuery('');
      fetchChildren();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to check in children');
    } finally {
      setSubmittingChild(false);
    }
  };

  const handleCheckoutSubmit = async (e) => {
    e.preventDefault();
    if (!securityCodeInput.trim()) {
      return toast.error('Please enter the security claim code');
    }

    setCheckingOut(true);
    try {
      const res = await childCheckInAPI.checkOut(checkoutTarget.id, {
        securityCode: securityCodeInput.trim(),
        pickupPersonName: pickupPersonName.trim() || checkoutTarget.parent_name,
      });
      toast.success(res.data.message || 'Child successfully checked out!');
      setCheckoutTarget(null);
      setSecurityCodeInput('');
      setPickupPersonName('');
      fetchChildren();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Checkout verification failed');
    } finally {
      setCheckingOut(false);
    }
  };

  const handlePageParentSubmit = async (e) => {
    e.preventDefault();
    setPaging(true);
    try {
      const res = await childCheckInAPI.pageParent(pageTarget.id, { reason: pageReason });
      toast.success(res.data.message || 'Parent paged successfully via SMS and WhatsApp');
      setPageTarget(null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to page parent');
    } finally {
      setPaging(false);
    }
  };

  const filteredChildren = childrenList.filter(c => {
    const matchClass = classroomFilter === 'all' || c.classroom === classroomFilter;
    if (!matchClass) return false;
    if (!childSearch) return true;
    const q = childSearch.toLowerCase();
    return c.child_name.toLowerCase().includes(q)
      || c.parent_name.toLowerCase().includes(q)
      || c.security_code.toLowerCase().includes(q)
      || c.parent_phone.includes(q);
  });

  const checkedInChildren = childrenList.filter(c => c.status === 'checked_in');
  const checkedOutChildren = childrenList.filter(c => c.status === 'checked_out');

  const getInitials = (fn, ln) => `${fn?.[0] || ''}${ln?.[0] || ''}`.toUpperCase();

  if (loading) return <div className="flex items-center justify-center min-h-96"><Loader2 size={28} className="animate-spin text-brand-500" /></div>;

  const newCount = [...checked].filter(id => !existing.has(id)).length;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      {/* Top Breadcrumb & Title */}
      <div>
        <button onClick={() => navigate('/attendance')} className="flex items-center gap-2 text-sm text-gray-500 hover:text-brand-600 mb-3 transition-colors">
          <ArrowLeft size={16} /> Back to Attendance Register
        </button>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="page-title">{event?.title || 'Event Attendance'}</h1>
            <p className="text-gray-500 text-sm mt-0.5">
              {event?.start_datetime ? format(parseISO(event.start_datetime), 'EEEE, MMMM d, yyyy · h:mm a') : 'Service Session'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user?.churchSlug && (
              <button
                type="button"
                onClick={() => {
                  const url = `${window.location.origin}/connect/${user.churchSlug}/events/${eventId}/check-in`;
                  navigator.clipboard?.writeText(url);
                  toast.success('Self Check-In link copied!');
                }}
                className="btn-secondary text-xs py-2 px-3 inline-flex items-center gap-1.5"
                title="Copy member self check-in QR / URL"
              >
                <QrCode size={14} className="text-brand-600" />
                <span>Self Check-In Link</span>
                <Copy size={12} className="text-gray-400" />
              </button>
            )}
            {activeTab === 'headcount' ? (
              <>
                <button
                  type="button"
                  onClick={handleResetHeadcount}
                  className="btn-secondary text-xs py-2 px-3 inline-flex items-center gap-1.5"
                  title="Reset counters"
                >
                  <RotateCcw size={14} /> Reset
                </button>
                <button
                  type="button"
                  onClick={handleSaveHeadcount}
                  disabled={savingHeadcount}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-white text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 shadow-sm transition-colors disabled:opacity-60"
                >
                  {savingHeadcount ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                  Save Headcount Tally
                </button>
              </>
            ) : activeTab === 'general' ? (
              <button onClick={handleSaveGeneral} disabled={saving || newCount === 0} className="btn-primary">
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                Save Attendance {newCount > 0 ? `(${newCount} new)` : ''}
              </button>
            ) : (
              <button onClick={() => setShowCheckInModal(true)} className="btn-primary">
                <Plus size={16} /> Check In Child
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto border-b border-gray-200 gap-1">
        <button
          onClick={() => handleTabChange('headcount')}
          className={`flex items-center gap-2 px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 whitespace-nowrap transition-all ${
            activeTab === 'headcount'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/50'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <Calculator size={16} className={activeTab === 'headcount' ? 'text-emerald-600' : 'text-gray-400'} />
          <span>Usher Headcount ({totalInPerson > 0 ? totalInPerson : event?.actual_attendance || 0})</span>
        </button>
        <button
          onClick={() => handleTabChange('general')}
          className={`flex items-center gap-2 px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 whitespace-nowrap transition-all ${
            activeTab === 'general'
              ? 'border-brand-600 text-brand-600 bg-brand-50/40'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <Users size={16} className={activeTab === 'general' ? 'text-brand-600' : 'text-gray-400'} />
          <span>Member Roster ({checked.size})</span>
        </button>
        <button
          onClick={() => handleTabChange('children')}
          className={`flex items-center gap-2 px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 whitespace-nowrap transition-all ${
            activeTab === 'children'
              ? 'border-purple-600 text-purple-700 bg-purple-50/50'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <ShieldCheck size={16} className={activeTab === 'children' ? 'text-purple-600' : 'text-gray-400'} />
          <span>Child Safety & Security Tags ({checkedInChildren.length})</span>
        </button>
      </div>

      {/* ── TAB 1: RAPID USHER HEADCOUNT TALLY ── */}
      {activeTab === 'headcount' && (
        <div className="space-y-6">
          {/* Compact Status Bar */}
          <div className="px-4 py-3 rounded-xl bg-emerald-50/80 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
            <span className="flex items-center gap-2 font-medium">
              <Calculator size={15} className="text-emerald-700" />
              Enter congregation headcounts per demographic group below or tap the quick increment buttons.
            </span>
            {event?.attendance_breakdown?.counted_at && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-white px-2.5 py-1 rounded-full border border-emerald-200">
                <CheckCircle2 size={12} /> Recorded {format(parseISO(event.attendance_breakdown.counted_at), 'MMM d, h:mm a')}
                {event.attendance_breakdown.counted_by ? ` · ${event.attendance_breakdown.counted_by}` : ''}
              </span>
            )}
          </div>

          {/* Demographic Category Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {[
              {
                key: 'men',
                label: 'Adult Men',
                icon: Users,
                borderClass: 'border-t-blue-500',
                iconClass: 'text-blue-600',
                titleClass: 'text-blue-900',
                badgeClass: 'bg-blue-100 text-blue-800',
                stepBtnClass: 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200',
                steps: [1, 5, 10, 50],
              },
              {
                key: 'women',
                label: 'Adult Women',
                icon: Users,
                borderClass: 'border-t-pink-500',
                iconClass: 'text-pink-600',
                titleClass: 'text-pink-900',
                badgeClass: 'bg-pink-100 text-pink-800',
                stepBtnClass: 'bg-pink-50 text-pink-700 hover:bg-pink-100 border-pink-200',
                steps: [1, 5, 10, 50],
              },
              {
                key: 'children',
                label: 'Children & Teens',
                icon: Baby,
                borderClass: 'border-t-purple-500',
                iconClass: 'text-purple-600',
                titleClass: 'text-purple-900',
                badgeClass: 'bg-purple-100 text-purple-800',
                stepBtnClass: 'bg-purple-50 text-purple-700 hover:bg-purple-100 border-purple-200',
                steps: [1, 5, 10, 50],
              },
              {
                key: 'visitors',
                label: 'First-Time Visitors',
                icon: Sparkles,
                borderClass: 'border-t-amber-500',
                iconClass: 'text-amber-600',
                titleClass: 'text-amber-900',
                badgeClass: 'bg-amber-100 text-amber-800',
                stepBtnClass: 'bg-amber-50 text-amber-700 hover:bg-amber-100 border-amber-200',
                steps: [1, 5, 10, 25],
              },
            ].map((cat) => {
              const Icon = cat.icon;
              const val = Number(headcountForm[cat.key] || 0);
              const pct = totalInPerson > 0 ? Math.round((val / totalInPerson) * 100) : 0;
              return (
                <div key={cat.key} className={`card p-4 border-t-4 ${cat.borderClass} space-y-3`}>
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${cat.titleClass}`}>
                      <Icon size={15} className={cat.iconClass} /> {cat.label}
                    </span>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${cat.badgeClass}`}>
                      {pct}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleStepCount(cat.key, -1)}
                      className="w-10 h-12 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 flex items-center justify-center flex-shrink-0 transition-colors"
                      title="Decrease by 1"
                    >
                      <Minus size={16} />
                    </button>
                    <input
                      type="number"
                      min="0"
                      className="input h-12 text-center font-display font-black text-2xl text-gray-900"
                      value={headcountForm[cat.key] || ''}
                      placeholder="0"
                      onChange={e => handleDirectCountChange(cat.key, e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => handleStepCount(cat.key, 1)}
                      className={`w-10 h-12 rounded-lg border flex items-center justify-center flex-shrink-0 transition-colors ${cat.stepBtnClass}`}
                      title="Add 1"
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {cat.steps.map((step) => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => handleStepCount(cat.key, step)}
                        className={`py-1.5 text-xs font-bold rounded-lg border transition-colors ${cat.stepBtnClass}`}
                      >
                        +{step}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live Summary Board */}
          <div className="card p-5 bg-gradient-to-br from-gray-900 to-slate-900 text-white rounded-2xl shadow-xl space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-gray-800">
              <div className="text-center sm:text-left sm:pr-4">
                <p className="text-xs uppercase font-bold tracking-wider text-emerald-400 flex items-center justify-center sm:justify-start gap-1.5">
                  <Users size={14} /> Total In-Person Congregation
                </p>
                <p className="text-4xl font-extrabold font-display text-white mt-1 tracking-tight">
                  {totalInPerson.toLocaleString()}
                </p>
                <p className="text-[11px] text-gray-400 mt-0.5">Men + Women + Children + Visitors</p>
              </div>

              <div className="text-center sm:text-left sm:px-4 pt-3 sm:pt-0">
                <p className="text-xs uppercase font-bold tracking-wider text-cyan-400 flex items-center justify-center sm:justify-start gap-1.5">
                  <Globe size={14} /> Online Live Stream
                </p>
                <div className="flex items-center justify-center sm:justify-start gap-2 mt-1">
                  <input
                    type="number"
                    min="0"
                    className="w-28 h-10 px-2 text-center bg-gray-800/90 border border-gray-700 rounded-lg text-xl font-bold font-display text-cyan-200"
                    value={headcountForm.online || ''}
                    placeholder="0"
                    onChange={e => handleDirectCountChange('online', e.target.value)}
                  />
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => handleStepCount('online', 10)}
                      className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-cyan-300"
                    >
                      +10
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStepCount('online', 50)}
                      className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-cyan-300"
                    >
                      +50
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-gray-400 mt-0.5">YouTube, Facebook & Zoom Viewers</p>
              </div>

              <div className="text-center sm:text-left sm:pl-4 pt-3 sm:pt-0">
                <p className="text-xs uppercase font-bold tracking-wider text-purple-400 flex items-center justify-center sm:justify-start gap-1.5">
                  <BarChart3 size={14} /> Overall Attendance Total
                </p>
                <p className="text-4xl font-extrabold font-display text-purple-200 mt-1 tracking-tight">
                  {totalOverall.toLocaleString()}
                </p>
                <p className="text-[11px] text-gray-400 mt-0.5">In-Person + Online Stream</p>
              </div>
            </div>

            {/* Proportion Bar */}
            {totalInPerson > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-gray-800">
                <div className="h-2.5 w-full bg-gray-800 rounded-full overflow-hidden flex">
                  <div style={{ width: `${((headcountForm.men || 0) / totalInPerson) * 100}%` }} className="bg-blue-500 h-full" title="Men" />
                  <div style={{ width: `${((headcountForm.women || 0) / totalInPerson) * 100}%` }} className="bg-pink-500 h-full" title="Women" />
                  <div style={{ width: `${((headcountForm.children || 0) / totalInPerson) * 100}%` }} className="bg-purple-500 h-full" title="Children" />
                  <div style={{ width: `${((headcountForm.visitors || 0) / totalInPerson) * 100}%` }} className="bg-amber-500 h-full" title="Visitors" />
                </div>
                <div className="flex flex-wrap items-center justify-between text-[11px] text-gray-400">
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500 inline-block" /> Men ({headcountForm.men || 0})</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-pink-500 inline-block" /> Women ({headcountForm.women || 0})</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-purple-500 inline-block" /> Children ({headcountForm.children || 0})</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Visitors ({headcountForm.visitors || 0})</span>
                </div>
              </div>
            )}
          </div>

          {/* Section & Audit Details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Audit & Timing Card */}
            <div className="card p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                <Clock size={14} className="text-gray-400" /> Count Accountability & Timing
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label text-[11px]">Counted By (Usher / Lead)</label>
                  <input
                    className="input text-xs"
                    placeholder="e.g. Bro Emmanuel (Head Usher)"
                    value={headcountForm.countedBy}
                    onChange={e => setHeadcountForm(prev => ({ ...prev, countedBy: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="label text-[11px]">Counting Moment</label>
                  <select
                    className="input text-xs"
                    value={headcountForm.countingTiming}
                    onChange={e => setHeadcountForm(prev => ({ ...prev, countingTiming: e.target.value }))}
                  >
                    <option value="during_worship">During Praise & Worship</option>
                    <option value="during_offering">During 2nd Offering / Tithes</option>
                    <option value="during_sermon">During Sermon</option>
                    <option value="post_service">Post-Service Reconciliation</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="label text-[11px]">Service Notes / Observations</label>
                <textarea
                  rows={2}
                  className="input text-xs"
                  placeholder="e.g. Heavy rainfall in the morning, youth anniversary special service"
                  value={headcountForm.notes}
                  onChange={e => setHeadcountForm(prev => ({ ...prev, notes: e.target.value }))}
                />
              </div>
            </div>

            {/* Optional Multi-Section Breakdown */}
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                  <Building2 size={14} className="text-gray-400" /> Hall / Section Breakdown (Optional)
                </h4>
                <button
                  type="button"
                  onClick={() => setShowSections(!showSections)}
                  className="text-xs font-semibold text-brand-600 hover:text-brand-700"
                >
                  {showSections ? 'Hide Sections' : 'Show Sections'}
                </button>
              </div>

              {showSections ? (
                <div className="space-y-2">
                  <p className="text-[11px] text-gray-500">Log counts by specific auditorium or overflow halls:</p>
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {headcountForm.sections.map((sec, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2 bg-gray-50 p-2 rounded-lg text-xs">
                        <span className="font-medium text-gray-800 flex-1 truncate">{sec.name}</span>
                        <input
                          type="number"
                          min="0"
                          className="input h-8 w-24 text-center font-bold text-xs"
                          placeholder="0"
                          value={sec.count || ''}
                          onChange={e => handleSectionCountChange(idx, e.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-gray-50 border border-dashed border-gray-200 text-center text-xs text-gray-500 space-y-1">
                  <p>Have an overflow hall, gallery, or separate youth chapel?</p>
                  <button
                    type="button"
                    onClick={() => setShowSections(true)}
                    className="text-xs font-bold text-brand-600 hover:underline"
                  >
                    Enable Multi-Section Hall Counts
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Save Bar */}
          <div className="p-4 rounded-xl bg-white border border-gray-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-gray-600 flex items-center gap-2">
              <Info size={16} className="text-brand-500 flex-shrink-0" />
              <span>
                Saving updates this service's official attendance across all church executive reports, charts, and dashboards.
              </span>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <button
                type="button"
                onClick={handleResetHeadcount}
                className="btn-secondary text-xs"
              >
                <RotateCcw size={13} /> Reset
              </button>
              <button
                type="button"
                onClick={handleSaveHeadcount}
                disabled={savingHeadcount}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg text-white bg-emerald-600 hover:bg-emerald-700 text-xs font-bold shadow-md transition-colors disabled:opacity-60"
              >
                {savingHeadcount ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                Save Headcount Tally ({totalInPerson})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 1: GENERAL ATTENDANCE ── */}
      {activeTab === 'general' && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <div className="card py-3 px-4 text-center">
              <p className="text-2xl font-bold font-display text-brand-600">{checked.size}</p>
              <p className="text-xs text-gray-500 mt-0.5">Checked In</p>
            </div>
            <div className="card py-3 px-4 text-center">
              <p className="text-2xl font-bold font-display text-emerald-600">{existing.size}</p>
              <p className="text-xs text-gray-500 mt-0.5">Already Recorded</p>
            </div>
            <div className="card py-3 px-4 text-center">
              <p className="text-2xl font-bold font-display text-gray-700">{members.length}</p>
              <p className="text-xs text-gray-500 mt-0.5">Total Members</p>
            </div>
          </div>

          <div className="table-wrapper">
            <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center gap-3 bg-white">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  className="input pl-9 py-2 h-9 text-sm"
                  placeholder="Search members…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <div className="flex gap-2 ml-auto">
                <button onClick={selectAll} className="btn-secondary btn-sm">Select All ({filteredMembers.length})</button>
                <button onClick={clearAll} className="btn-secondary btn-sm">Clear New</button>
              </div>
            </div>

            <div className="divide-y divide-gray-50 max-h-[60vh] overflow-y-auto">
              {filteredMembers.map(m => {
                const isChecked = checked.has(m.id);
                const isExisting = existing.has(m.id);
                return (
                  <div
                    key={m.id}
                    onClick={() => !isExisting && toggle(m.id)}
                    className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                      isExisting ? 'bg-emerald-50/50 cursor-default' : 'hover:bg-brand-50/40 cursor-pointer'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded flex items-center justify-center flex-shrink-0 border-2 transition-colors ${
                      isExisting ? 'border-emerald-500 bg-emerald-500' : isChecked ? 'border-brand-600 bg-brand-600' : 'border-gray-300'
                    }`}>
                      {(isChecked || isExisting) && <Check size={12} className="text-white" strokeWidth={3} />}
                    </div>
                    <div className="w-9 h-9 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 text-xs font-bold flex-shrink-0">
                      {getInitials(m.first_name, m.last_name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-gray-900 text-sm">{m.first_name} {m.last_name}</p>
                      <p className="text-xs text-gray-400">{m.member_number} {m.branch_name ? `· ${m.branch_name}` : ''}</p>
                    </div>
                    {isExisting && <span className="text-xs text-emerald-600 font-medium flex items-center gap-1"><UserCheck size={12} /> Recorded</span>}
                  </div>
                );
              })}
              {filteredMembers.length === 0 && (
                <div className="text-center py-10 text-gray-400">No members match your search</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 2: CHILD SAFETY & SECURITY TAGS ── */}
      {activeTab === 'children' && (
        <div className="space-y-5">
          {/* Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="card p-4 flex items-center gap-4 bg-gradient-to-br from-emerald-50 to-teal-50 border-emerald-200">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shadow-xs">
                <Baby size={24} />
              </div>
              <div>
                <p className="text-2xl font-bold font-display text-emerald-950">{checkedInChildren.length}</p>
                <p className="text-xs font-medium text-emerald-700">Active Children in Class</p>
              </div>
            </div>

            <div className="card p-4 flex items-center gap-4 bg-gradient-to-br from-blue-50 to-indigo-50 border-blue-200">
              <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
                <ShieldCheck size={24} />
              </div>
              <div>
                <p className="text-2xl font-bold font-display text-blue-950">{checkedOutChildren.length}</p>
                <p className="text-xs font-medium text-blue-700">Verified Pickups Today</p>
              </div>
            </div>

            <div className="card p-4 flex items-center gap-4 bg-gradient-to-br from-purple-50 to-pink-50 border-purple-200">
              <div className="w-12 h-12 rounded-2xl bg-purple-100 text-purple-700 flex items-center justify-center shadow-xs">
                <KeyRound size={24} />
              </div>
              <div>
                <p className="text-2xl font-bold font-display text-purple-950">100%</p>
                <p className="text-xs font-medium text-purple-700">Security Code Protected</p>
              </div>
            </div>
          </div>

          {/* Classroom Filters & Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-gray-100">
            <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
              {['all', 'Nursery', 'Toddlers', 'Primary', 'Pre-Teens', 'Teens'].map(cls => (
                <button
                  key={cls}
                  onClick={() => setClassroomFilter(cls)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    classroomFilter === cls
                      ? 'bg-brand-600 text-white shadow-xs'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {cls === 'all' ? 'All Classrooms' : cls}
                </button>
              ))}
            </div>

            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                className="input pl-8 py-1.5 h-8 text-xs"
                placeholder="Search child, parent, code…"
                value={childSearch}
                onChange={e => setChildSearch(e.target.value)}
              />
            </div>
          </div>

          {/* Children List */}
          {loadingChildren ? (
            <div className="flex justify-center py-12"><Loader2 size={24} className="animate-spin text-brand-500" /></div>
          ) : filteredChildren.length === 0 ? (
            <div className="card text-center py-12">
              <Baby size={40} className="mx-auto text-gray-300 mb-3" />
              <p className="text-gray-600 font-medium">No children checked in for this classroom</p>
              <p className="text-gray-400 text-xs mt-1">Click "Check In Child" to record a new arrival and generate security claim tags</p>
              <button onClick={() => setShowCheckInModal(true)} className="btn-primary mt-4 inline-flex">
                <Plus size={15} /> Check In Child
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredChildren.map(c => {
                const isCheckedIn = c.status === 'checked_in';
                return (
                  <div
                    key={c.id}
                    className={`card p-4 transition-all border ${
                      isCheckedIn ? 'border-gray-200 hover:border-brand-300 bg-white shadow-xs' : 'border-gray-100 bg-gray-50/70 opacity-80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-gray-900 text-base">{c.child_name}</h4>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-200">
                            {c.classroom}
                          </span>
                          {!isCheckedIn && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-200 text-gray-600">
                              Checked Out
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-1 flex items-center gap-1.5">
                          <span>Parent: <strong>{c.parent_name}</strong></span>
                          <span>•</span>
                          <span className="flex items-center gap-1"><Phone size={11} />{c.parent_phone}</span>
                        </p>
                      </div>

                      <div className="text-right">
                        <div
                          onClick={() => { setActiveClaimTag(c); setShowTagModal(true); }}
                          className="cursor-pointer bg-slate-900 text-amber-400 font-mono font-black text-sm px-3 py-1 rounded-lg border border-slate-700 shadow-xs hover:bg-slate-800 transition-colors inline-block"
                          title="Click to view & reprint security claim tag"
                        >
                          {c.security_code}
                        </div>
                        <p className="text-[10px] text-gray-400 mt-0.5">Claim Code</p>
                      </div>
                    </div>

                    {c.allergies_medical && (
                      <div className="mt-3 p-2 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-800">
                        <AlertTriangle size={14} className="text-amber-600 flex-shrink-0" />
                        <span className="font-semibold">Medical / Allergy Alert:</span>
                        <span className="truncate">{c.allergies_medical}</span>
                      </div>
                    )}

                    <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
                      <span className="text-gray-400">
                        {c.checked_in_at ? format(parseISO(c.checked_in_at), 'h:mm a') : ''}
                        {c.pickup_person_name ? ` · Picked up by ${c.pickup_person_name}` : ''}
                      </span>

                      {isCheckedIn ? (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => { setPageTarget(c); setPageReason('Please attend to your child at the children wing.'); }}
                            className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold flex items-center gap-1 transition-colors"
                            title="Send instant WhatsApp and SMS to parent"
                          >
                            <Bell size={12} /> Page Parent
                          </button>
                          <button
                            onClick={() => { setCheckoutTarget(c); setSecurityCodeInput(''); }}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1 transition-colors shadow-xs"
                          >
                            <KeyRound size={12} /> Check Out
                          </button>
                        </div>
                      ) : (
                        <span className="text-emerald-700 font-medium flex items-center gap-1">
                          <Check size={13} /> Securely Released
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── MODAL 1: CHECK IN CHILD ── */}
      <Modal
        open={showCheckInModal}
        onClose={() => setShowCheckInModal(false)}
        title="Child Safety & Safeguarding Check-In"
        size="lg"
        footer={<>
          <button onClick={() => setShowCheckInModal(false)} className="btn-secondary">Cancel</button>
          {checkInMode === 'family' ? (
            <button
              onClick={handleBulkCheckInFamily}
              disabled={submittingChild || !selectedFamily || selectedChildIds.size === 0}
              className="btn-primary"
            >
              {submittingChild ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
              Check In Selected ({selectedChildIds.size})
            </button>
          ) : (
            <button onClick={handleCheckInSubmit} disabled={submittingChild} className="btn-primary">
              {submittingChild ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
              Generate Security Tag
            </button>
          )}
        </>}
      >
        <div className="space-y-4">
          {/* Mode Switcher */}
          <div className="flex items-center gap-2 p-1 bg-gray-100 rounded-xl">
            <button
              type="button"
              onClick={() => setCheckInMode('family')}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                checkInMode === 'family' ? 'bg-white text-brand-700 shadow-xs' : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              ⚡ Fast Family Phone Lookup
            </button>
            <button
              type="button"
              onClick={() => setCheckInMode('manual')}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                checkInMode === 'manual' ? 'bg-white text-brand-700 shadow-xs' : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              📝 Manual / First-Timer Entry
            </button>
          </div>

          {checkInMode === 'family' ? (
            <div className="space-y-4">
              {/* Parent Phone / Name Search */}
              <form onSubmit={handleSearchFamily} className="flex gap-2">
                <div className="relative flex-1">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    className="input pl-9 text-xs sm:text-sm"
                    placeholder="Enter parent phone number (e.g. 080...) or name…"
                    value={familyLookupQuery}
                    onChange={e => setFamilyLookupQuery(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  disabled={searchingFamily}
                  className="btn-primary text-xs whitespace-nowrap px-4"
                >
                  {searchingFamily ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                  Lookup Family
                </button>
              </form>

              {/* Family Results */}
              {familySearchResults.length > 1 && !selectedFamily && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Select Family:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {familySearchResults.map(fam => (
                      <div
                        key={fam.parent.id}
                        onClick={() => handleSelectFamily(fam)}
                        className="p-3 rounded-xl border border-gray-200 hover:border-brand-500 hover:bg-brand-50/30 cursor-pointer transition"
                      >
                        <p className="font-bold text-sm text-gray-900">{fam.parent.name}</p>
                        <p className="text-xs text-gray-500">{fam.parent.phone}</p>
                        <p className="text-[11px] text-brand-600 font-semibold mt-1">{fam.children.length} child(ren) registered</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Selected Family Details & Children Checkboxes */}
              {selectedFamily && (
                <div className="bg-emerald-50/50 border border-emerald-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-emerald-100">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">Family Account</p>
                      <h4 className="text-sm font-bold text-gray-900">{selectedFamily.parent.name}</h4>
                      <p className="text-xs text-gray-500">{selectedFamily.parent.phone}</p>
                    </div>
                    {familySearchResults.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSelectedFamily(null)}
                        className="text-xs text-brand-600 font-semibold hover:underline"
                      >
                        Change Family
                      </button>
                    )}
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-gray-700 mb-2">Select Children to Check In:</p>
                    {selectedFamily.children.length === 0 ? (
                      <div className="p-4 bg-white rounded-xl text-center text-xs text-gray-500">
                        No registered children found under this family. You can switch to manual entry above.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {selectedFamily.children.map(child => {
                          const isSelected = selectedChildIds.has(child.id);
                          const isAlreadyIn = child.isCheckedIn;

                          return (
                            <div
                              key={child.id}
                              onClick={() => !isAlreadyIn && toggleSelectChild(child.id)}
                              className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition ${
                                isAlreadyIn
                                  ? 'bg-gray-100/80 border-gray-200 cursor-not-allowed opacity-75'
                                  : isSelected
                                  ? 'bg-white border-brand-500 shadow-xs cursor-pointer ring-1 ring-brand-500'
                                  : 'bg-white border-gray-200 hover:border-gray-300 cursor-pointer'
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <div className={`w-5 h-5 rounded flex items-center justify-center flex-shrink-0 border-2 transition-colors ${
                                  isAlreadyIn ? 'border-gray-400 bg-gray-400 text-white' : isSelected ? 'border-brand-600 bg-brand-600 text-white' : 'border-gray-300'
                                }`}>
                                  {(isSelected || isAlreadyIn) && <Check size={12} strokeWidth={3} />}
                                </div>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-xs text-gray-900">{child.name}</span>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-200">
                                      {child.suggestedClassroom}
                                    </span>
                                    {child.age != null && (
                                      <span className="text-[10px] text-gray-500">
                                        ({child.age} yrs)
                                      </span>
                                    )}
                                  </div>
                                  {child.allergiesMedical && (
                                    <p className="text-[11px] font-semibold text-rose-600 flex items-center gap-1 mt-0.5">
                                      <AlertTriangle size={11} /> Allergies: {child.allergiesMedical}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div>
                                {isAlreadyIn ? (
                                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
                                    Checked In ({child.checkIn?.security_code})
                                  </span>
                                ) : (
                                  <span className="text-xs text-brand-600 font-semibold">
                                    {isSelected ? 'Ready' : 'Click to Select'}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleCheckInSubmit} className="space-y-4">
              <div>
                <label className="label">Child Full Name *</label>
                <input
                  required
                  className="input"
                  placeholder="e.g. Samuel Adebayo"
                  value={childForm.childName}
                  onChange={e => setChildForm(f => ({ ...f, childName: e.target.value }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Classroom / Ministry Room *</label>
                  <select
                    className="input"
                    value={childForm.classroom}
                    onChange={e => setChildForm(f => ({ ...f, classroom: e.target.value }))}
                  >
                    <option value="Nursery">Nursery / Crèche (0 - 2 yrs)</option>
                    <option value="Toddlers">Toddlers (2 - 4 yrs)</option>
                    <option value="Primary">Children's Church (5 - 8 yrs)</option>
                    <option value="Pre-Teens">Pre-Teens (9 - 12 yrs)</option>
                    <option value="Teens">Teens Church (13 - 17 yrs)</option>
                  </select>
                </div>
                <div>
                  <label className="label">Parent / Guardian Name *</label>
                  <input
                    required
                    className="input"
                    placeholder="e.g. David Adebayo"
                    value={childForm.parentName}
                    onChange={e => setChildForm(f => ({ ...f, parentName: e.target.value }))}
                  />
                </div>
              </div>

              <div>
                <label className="label">Parent Contact Phone *</label>
                <input
                  required
                  className="input"
                  placeholder="e.g. +2348012345678"
                  value={childForm.parentPhone}
                  onChange={e => setChildForm(f => ({ ...f, parentPhone: e.target.value }))}
                />
              </div>

              <div>
                <label className="label text-amber-700">Allergies / Special Medical Notes</label>
                <textarea
                  rows={2}
                  className="input border-amber-300 focus:ring-amber-500"
                  placeholder="e.g. Peanut allergy, Asthma inhaler with teacher, Vegetarian diet only"
                  value={childForm.allergiesMedical}
                  onChange={e => setChildForm(f => ({ ...f, allergiesMedical: e.target.value }))}
                />
              </div>

              <div>
                <label className="label">Special Instructions / General Notes</label>
                <input
                  className="input"
                  placeholder="e.g. Mother will pick up after choir practice"
                  value={childForm.notes}
                  onChange={e => setChildForm(f => ({ ...f, notes: e.target.value }))}
                />
              </div>
            </form>
          )}
        </div>
      </Modal>

      {/* ── MODAL 2: PRINTABLE SECURITY CLAIM TAG ── */}
      <Modal
        open={showTagModal}
        onClose={() => setShowTagModal(false)}
        title="Security Claim Tag (KidCheck Safeguard)"
        size="md"
        footer={<>
          <button onClick={() => setShowTagModal(false)} className="btn-secondary">Close</button>
          <button onClick={() => window.print()} className="btn-primary">
            <Printer size={15} /> Print Badge & Claim Receipt
          </button>
        </>}
      >
        {activeClaimTag && (
          <div className="space-y-4">
            {/* Tag Preview */}
            <div className="p-6 bg-slate-950 text-white rounded-2xl border-2 border-amber-400/50 shadow-xl text-center space-y-4 print:border-black print:text-black print:bg-white">
              <div className="flex items-center justify-between text-xs text-amber-400 font-semibold border-b border-white/10 pb-2">
                <span>CHILD SAFETY CLAIM RECEIPT</span>
                <span>{event?.title}</span>
              </div>

              <div>
                <p className="text-3xl font-black font-display tracking-tight text-white">{activeClaimTag.child_name}</p>
                <p className="text-sm text-brand-300 font-medium mt-1">Classroom: {activeClaimTag.classroom}</p>
              </div>

              <div className="p-4 bg-slate-900 rounded-xl border border-white/10">
                <p className="text-xs uppercase tracking-widest text-gray-400">Authorized Pickup Claim Code</p>
                <p className="text-5xl font-mono font-black text-amber-400 tracking-wider my-2">
                  {activeClaimTag.security_code}
                </p>
                <p className="text-[11px] text-gray-400">Must be presented upon child pickup</p>
              </div>

              <div className="text-xs text-left text-gray-400 space-y-1 pt-2 border-t border-white/10">
                <p>Parent: <strong className="text-white">{activeClaimTag.parent_name}</strong> ({activeClaimTag.parent_phone})</p>
                {activeClaimTag.allergies_medical && (
                  <p className="text-amber-400 font-medium">⚠️ Medical Alert: {activeClaimTag.allergies_medical}</p>
                )}
                <p>Checked In: {activeClaimTag.checked_in_at ? format(parseISO(activeClaimTag.checked_in_at), 'MMM d, yyyy · h:mm a') : 'Now'}</p>
              </div>
            </div>

            <p className="text-xs text-gray-500 text-center">
              Hand this claim receipt to the parent or send the code to their phone. Child will only be released when this exact security code is matched.
            </p>
          </div>
        )}
      </Modal>

      {/* ── MODAL 3: SECURE CHECKOUT VERIFICATION ── */}
      <Modal
        open={Boolean(checkoutTarget)}
        onClose={() => setCheckoutTarget(null)}
        title="Secure Child Pickup Verification"
        size="md"
        footer={<>
          <button onClick={() => setCheckoutTarget(null)} className="btn-secondary">Cancel</button>
          <button onClick={handleCheckoutSubmit} disabled={checkingOut} className="btn-primary bg-emerald-600 hover:bg-emerald-700">
            {checkingOut ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
            Verify Code & Check Out
          </button>
        </>}
      >
        {checkoutTarget && (
          <form onSubmit={handleCheckoutSubmit} className="space-y-4">
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2">
              <ShieldCheck size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
              <span>
                To ensure child safeguarding, verify the parent's claim receipt code before releasing <strong>{checkoutTarget.child_name}</strong>.
              </span>
            </div>

            <div>
              <label className="label">Enter Security Claim Code *</label>
              <input
                required
                autoFocus
                className="input uppercase font-mono font-bold text-center tracking-widest text-2xl h-14"
                placeholder="e.g. K724"
                maxLength={8}
                value={securityCodeInput}
                onChange={e => setSecurityCodeInput(e.target.value.toUpperCase())}
              />
              <p className="text-xs text-gray-400 mt-1 text-center">4-character code from parent claim tag</p>
            </div>

            <div>
              <label className="label">Pickup Person Name</label>
              <input
                className="input"
                placeholder={checkoutTarget.parent_name}
                value={pickupPersonName}
                onChange={e => setPickupPersonName(e.target.value)}
              />
              <p className="text-xs text-gray-400 mt-0.5">Defaults to parent name if unchanged</p>
            </div>
          </form>
        )}
      </Modal>

      {/* ── MODAL 4: PAGE PARENT ── */}
      <Modal
        open={Boolean(pageTarget)}
        onClose={() => setPageTarget(null)}
        title="Page Parent via WhatsApp & SMS"
        size="md"
        footer={<>
          <button onClick={() => setPageTarget(null)} className="btn-secondary">Cancel</button>
          <button onClick={handlePageParentSubmit} disabled={paging} className="btn-primary bg-amber-600 hover:bg-amber-700">
            {paging ? <Loader2 size={15} className="animate-spin" /> : <Bell size={15} />}
            Send Emergency Page
          </button>
        </>}
      >
        {pageTarget && (
          <form onSubmit={handlePageParentSubmit} className="space-y-4">
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900">
              Paging <strong>{pageTarget.parent_name}</strong> ({pageTarget.parent_phone}) regarding <strong>{pageTarget.child_name}</strong> in {pageTarget.classroom}.
            </div>

            <div>
              <label className="label">Reason / Message to Parent</label>
              <textarea
                required
                rows={3}
                className="input"
                value={pageReason}
                onChange={e => setPageReason(e.target.value)}
              />
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
